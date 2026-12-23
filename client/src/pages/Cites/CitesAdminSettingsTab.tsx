import { citesFetch } from '@/lib/citesFetch';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { compressImageFileToDataUrlWebp } from '@/lib/imageCompression';
import CitesPdfTemplateDesigner from './CitesPdfTemplateDesigner';
import CitesReferenceItemsManager from './CitesReferenceItemsManager';
import {
  CITES_AGENT_ROLES,
  CITES_FLUX_CATEGORIES,
  CITES_OTP_ANIMATION_STYLES,
  CITES_UNITS,
  DEFAULT_CITES_NUMBER_PATTERN,
  DEFAULT_NON_CITES_NUMBER_PATTERN,
  formatPermitNumberFromPattern,
  type CitesAgentRole,
  type CitesOtpAnimationStyle,
  type CitesReferenceItem,
} from '@shared/cites';
import CitesOtpVerificationView, {
  CitesOtpLoader,
  type CitesOtpViewState,
} from './CitesOtpVerificationView';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import InternationalPhoneInput from '@/components/ui/InternationalPhoneInput';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Building2, CheckCircle2, Edit, Eye, EyeOff, FileSpreadsheet, FileText, FileUp, Globe, Image as ImageIcon, Info, LayoutTemplate, Leaf, ListChecks, Lock, Pencil, PenTool, PlaneTakeoff, Plus, QrCode, RefreshCw, RotateCcw, Save, Search, Settings, ShieldAlert, Square, Trash2, Upload, Users, X } from 'lucide-react';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

interface CitesAdminSettingsTabProps {
  mode?: 'admin' | 'params';
  signatories: any[];
  borderPosts: any[];
  species: any[];
  products?: any[];
  agentRoles: any[];
  applicantTypes: any[];
  permitTypes: any[];
  purposeCodes: any[];
  referenceItems?: CitesReferenceItem[];
  pendingProfilePhotos?: any[];
  alertCategories: any[];
  authoritySettings?: any | null;
  onRefresh: () => void;
}

export default function CitesAdminSettingsTab({
  mode = 'admin',
  signatories,
  borderPosts,
  species,
  products = [],
  agentRoles,
  applicantTypes,
  permitTypes,
  purposeCodes,
  referenceItems = [],
  pendingProfilePhotos = [],
  alertCategories,
  authoritySettings,
  onRefresh,
}: CitesAdminSettingsTabProps) {
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'signatory' | 'post' | 'species' | 'product' | 'applicantType' | 'permitType' | 'purposeCode' | 'alertCategory'; id: number; label: string } | null>(null);
  const [adminSection, setAdminSection] = useState<'signatories' | 'team' | 'posts' | 'authority'>('signatories');
  const [paramSubTab, setParamSubTab] = useState<'species' | 'products' | 'applicant-types' | 'permit-types' | 'purpose-codes' | 'alert-categories' | 'reference-lists' | 'qr-link' | 'branding' | 'permit-pdf'>('species');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [productSaving, setProductSaving] = useState(false);
  const [productForm, setProductForm] = useState({
    fluxCategory: 'HORS_CITES' as 'HORS_CITES' | 'ARTS_DIVERS',
    label: '',
    scientificName: '',
    defaultUnit: 'kg',
    categoryGroup: '',
    notes: '',
    isActive: true,
  });
  const [productFluxFilter, setProductFluxFilter] = useState<'ALL' | 'HORS_CITES' | 'ARTS_DIVERS'>('ALL');
  const [qrEditUnlocked, setQrEditUnlocked] = useState(false);
  const [logoPreviewOpen, setLogoPreviewOpen] = useState(true);
  const [portalLogoDraft, setPortalLogoDraft] = useState<string | null>(null);
  const [portalLogoCleared, setPortalLogoCleared] = useState(false);
  const [portalLogoSizeDraft, setPortalLogoSizeDraft] = useState<number>(56);
  const [otpAnimStyleDraft, setOtpAnimStyleDraft] = useState<CitesOtpAnimationStyle>('petals');
  const [otpPreviewState, setOtpPreviewState] = useState<CitesOtpViewState>('checking');
  const [brandingSaving, setBrandingSaving] = useState(false);
  const [purposeModalOpen, setPurposeModalOpen] = useState(false);
  const [editingPurposeId, setEditingPurposeId] = useState<number | null>(null);
  const [purposeForm, setPurposeForm] = useState({ code: '', label: '', enLabel: '', sortOrder: '10', isActive: true });
  const [purposeSaving, setPurposeSaving] = useState(false);
  const [reviewingPhotoUserId, setReviewingPhotoUserId] = useState<number | null>(null);
  const [permitTypeModalOpen, setPermitTypeModalOpen] = useState(false);
  const [editingPermitTypeId, setEditingPermitTypeId] = useState<number | null>(null);
  const [permitTypeForm, setPermitTypeForm] = useState({
    label: '',
    enLabel: '',
    code: '',
    prefix: '',
    maxMonths: '6',
    sortOrder: '10',
    isActive: true,
  });
  const [permitTypeSaving, setPermitTypeSaving] = useState(false);

  const [alertCatModalOpen, setAlertCatModalOpen] = useState(false);
  const [editingAlertCatId, setEditingAlertCatId] = useState<number | null>(null);
  const [alertCatForm, setAlertCatForm] = useState({
    label: '',
    code: '',
    severity: 'HIGH',
    description: '',
    sortOrder: '10',
    isActive: true,
  });
  const [alertCatSaving, setAlertCatSaving] = useState(false);
  const [roleEdits, setRoleEdits] = useState<Record<number, { citesRole: CitesAgentRole; borderPostId: string }>>({});
  const [savingRoleUserId, setSavingRoleUserId] = useState<number | null>(null);
  const [agentStampModal, setAgentStampModal] = useState<any | null>(null);
  const [agentStampForm, setAgentStampForm] = useState({
    grade: '',
    signatureImageData: '',
    stampImageData: '',
    clearSignature: false,
    clearStamp: false,
  });
  const [savingAgentStamp, setSavingAgentStamp] = useState(false);

  const dynamicAgentRoleOptions = useMemo(() => {
    const refRoles = referenceItems
      .filter((it) => it.category === 'AGENT_ROLE' && it.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (refRoles.length > 0) {
      return refRoles
        .filter((it) => Object.prototype.hasOwnProperty.call(CITES_AGENT_ROLES, it.code))
        .map((it) => ({
          code: it.code as CitesAgentRole,
          label: it.label,
        }));
    }
    return (Object.keys(CITES_AGENT_ROLES) as CitesAgentRole[]).map((code) => ({
      code,
      label: CITES_AGENT_ROLES[code].label,
    }));
  }, [referenceItems]);

  const defaultBorderPostLabel = useMemo(() => {
    const defPost = borderPosts.find((bp: any) => bp.isDefault) || borderPosts[0];
    return defPost ? `- Poste par défaut (${defPost.code}) -` : '- Poste par défaut -';
  }, [borderPosts]);
  const [editingSigId, setEditingSigId] = useState<number | null>(null);
  const [sigEditUnlocked, setSigEditUnlocked] = useState(false);
  const [authorityEditUnlocked, setAuthorityEditUnlocked] = useState(false);
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [editingSpeciesId, setEditingSpeciesId] = useState<number | null>(null);
  const [speciesModalOpen, setSpeciesModalOpen] = useState(false);
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingTypeId, setEditingTypeId] = useState<number | null>(null);
  const [typeForm, setTypeForm] = useState({
    label: '',
    code: '',
    organizationFieldMode: 'DISABLED' as 'DISABLED' | 'OPTIONAL' | 'REQUIRED',
    organizationLabel: '',
    extraFieldMode: 'NONE' as 'NONE' | 'OPTIONAL' | 'REQUIRED',
    extraFieldLabel: '',
    sortOrder: '10',
  });
  const [togglingTypeId, setTogglingTypeId] = useState<number | null>(null);
  const [typeSaving, setTypeSaving] = useState(false);
  const [syncingSpeciesPlus, setSyncingSpeciesPlus] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ page: number; totalPages: number; totalSynced: number; totalAvailable: number } | null>(null);
  const syncAbortRef = useRef(false);
  const [testingToken, setTestingToken] = useState(false);
  const [showApiToken, setShowApiToken] = useState(false);
  const [speciesPlusQuery, setSpeciesPlusQuery] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  // Filtres dynamiques multi-colonnes du catalogue espèces
  const [spFilterText, setSpFilterText] = useState('');
  const [spFilterKingdom, setSpFilterKingdom] = useState('ALL');
  const [spFilterAppendix, setSpFilterAppendix] = useState('ALL');
  const [spFilterQuota, setSpFilterQuota] = useState('ALL');

  const emptySpeciesRow = () => ({
    scientificName: '',
    commonNameFr: '',
    commonNameEn: '',
    kingdom: 'FAUNA',
    taxonomicGroup: '',
    appendix: 'II',
    senegalQuotaAnnual: '',
  });
  const [spRows, setSpRows] = useState<Array<ReturnType<typeof emptySpeciesRow>>>([emptySpeciesRow()]);

  // Pré-indexation unique + recherche différée + virtualisation native (60 fps sur 9 000+ espèces)
  const deferredSpFilterText = useDeferredValue(spFilterText);

  const indexedSpecies = useMemo(
    () =>
      species.map((sp) => ({
        sp,
        haystack: [
          sp.scientificName,
          sp.commonNameFr,
          sp.commonNameEn,
          sp.taxonomicGroup,
          `annexe ${sp.appendix}`,
          sp.kingdom === 'FLORA' ? 'flore' : 'faune',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      })),
    [species],
  );

  const filteredSpecies = useMemo(() => {
    const q = deferredSpFilterText.trim().toLowerCase();
    const out: any[] = [];
    for (let i = 0; i < indexedSpecies.length; i++) {
      const { sp, haystack } = indexedSpecies[i];
      if (spFilterKingdom !== 'ALL' && sp.kingdom !== spFilterKingdom) continue;
      if (spFilterAppendix !== 'ALL' && sp.appendix !== spFilterAppendix) continue;
      if (spFilterQuota === 'WITH' && (sp.senegalQuotaAnnual == null || sp.senegalQuotaAnnual === '')) continue;
      if (spFilterQuota === 'WITHOUT' && sp.senegalQuotaAnnual != null && sp.senegalQuotaAnnual !== '') continue;
      if (q && !haystack.includes(q)) continue;
      out.push(sp);
    }
    return out;
  }, [indexedSpecies, deferredSpFilterText, spFilterKingdom, spFilterAppendix, spFilterQuota]);

  const speciesWindow = useVirtualTableWindow(filteredSpecies, {
    rowHeight: 44,
    viewportHeight: 460,
    overscan: 10,
    threshold: 80,
    resetKey: `${deferredSpFilterText}|${spFilterKingdom}|${spFilterAppendix}|${spFilterQuota}`,
  });

  const hasSpeciesFilters =
    Boolean(spFilterText.trim()) || spFilterKingdom !== 'ALL' || spFilterAppendix !== 'ALL' || spFilterQuota !== 'ALL';

  // Formulaire Organe CITES (Case 6 + API Species+)
  const [cfgForm, setCfgForm] = useState({
    republicName: 'RÉPUBLIQUE DU SÉNÉGAL',
    ministryName: "Ministère de l'Environnement et de la Transition Écologique",
    authorityName: 'Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)',
    shortAuthorityName: 'DEFCCS - Organe de Gestion CITES Sénégal',
    address: 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal',
    phone: '+221 33 831 01 01',
    website: 'https://syscodi.org',
    qrVerifyBaseUrl: 'https://syscodi.org/verify/cites',
    applicantNotesMaxWords: '100',
    countryCode: 'SN',
    defaultIssuePlace: 'Dakar',
    speciesPlusApiToken: '',
  });
  const [cfgSaving, setCfgSaving] = useState(false);
  const [numPatternUnlocked, setNumPatternUnlocked] = useState(false);
  const [numPatternSaving, setNumPatternSaving] = useState(false);
  const [citesPatternDraft, setCitesPatternDraft] = useState(DEFAULT_CITES_NUMBER_PATTERN);
  const [nonCitesPatternDraft, setNonCitesPatternDraft] = useState(DEFAULT_NON_CITES_NUMBER_PATTERN);

  useEffect(() => {
    if (!authoritySettings) return;
    setCfgForm((prev) => ({
      ...prev,
      republicName: authoritySettings.republicName || prev.republicName,
      ministryName: authoritySettings.ministryName || prev.ministryName,
      authorityName: authoritySettings.authorityName || prev.authorityName,
      shortAuthorityName: authoritySettings.shortAuthorityName || prev.shortAuthorityName,
      address: authoritySettings.address || prev.address,
      phone: authoritySettings.phone || prev.phone,
      website: authoritySettings.website || prev.website,
      qrVerifyBaseUrl: authoritySettings.qrVerifyBaseUrl || prev.qrVerifyBaseUrl,
      applicantNotesMaxWords: String(authoritySettings.applicantNotesMaxWords ?? 100),
      countryCode: authoritySettings.countryCode || prev.countryCode,
      defaultIssuePlace: authoritySettings.defaultIssuePlace || prev.defaultIssuePlace,
    }));
    setCitesPatternDraft(authoritySettings.citesNumberPattern || DEFAULT_CITES_NUMBER_PATTERN);
    setNonCitesPatternDraft(authoritySettings.nonCitesNumberPattern || DEFAULT_NON_CITES_NUMBER_PATTERN);
    setPortalLogoDraft(authoritySettings.portalLogoData || null);
    setPortalLogoCleared(false);
    setPortalLogoSizeDraft(Math.max(36, Math.min(120, Number(authoritySettings.portalLogoSize || 56))));
    setOtpAnimStyleDraft((authoritySettings.otpAnimationStyle as CitesOtpAnimationStyle) || 'petals');
  }, [authoritySettings]);

  const handleSaveNumberPatterns = async (e: React.FormEvent) => {
    e.preventDefault();
    const citesClean = citesPatternDraft.trim();
    const nonCitesClean = nonCitesPatternDraft.trim();
    if (citesClean.length < 3 || nonCitesClean.length < 3) {
      toast.error('Chaque modèle de numérotation doit comporter au moins 3 caractères.');
      return;
    }
    setNumPatternSaving(true);
    try {
      const res = await citesFetch('/api/cites/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          citesNumberPattern: citesClean,
          nonCitesNumberPattern: nonCitesClean,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de sauvegarder la normalisation des numéros.');
        return;
      }
      toast.success('Modèles de numérotation CITES et Hors CITES enregistrés.');
      setNumPatternUnlocked(false);
      onRefresh();
    } finally {
      setNumPatternSaving(false);
    }
  };

  const handleSaveAgentRole = async (agent: any) => {
    const draft = roleEdits[agent.userId] || {
      citesRole: (agent.citesRole || 'INSTRUCTOR') as CitesAgentRole,
      borderPostId: agent.borderPostId ? String(agent.borderPostId) : '',
    };
    setSavingRoleUserId(agent.userId);
    try {
      const res = await citesFetch(`/api/cites/agent-roles/${agent.userId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          citesRole: draft.citesRole,
          borderPostId: draft.citesRole === 'BORDER_OFFICER' && draft.borderPostId ? Number(draft.borderPostId) : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Enregistrement impossible.');
        return;
      }
      toast.success(
        json?.emailSent
          ? `Fonction CITES enregistrée et e-mail de notification envoyé à ${agent.displayName || agent.fullName}.`
          : `Fonction CITES enregistrée pour ${agent.displayName || agent.fullName}.`
      );
      onRefresh();
    } finally {
      setSavingRoleUserId(null);
    }
  };

  const normalizeAgentImagePng = (file: File, onReady: (pngDataUrl: string) => void) => {
    if (file.size > 1_500_000) {
      toast.error('Image trop volumineuse (max 1,5 Mo).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const img = new Image();
      img.onload = () => {
        const maxDim = 420;
        const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(16, Math.round((img.width || maxDim) * ratio));
        canvas.height = Math.max(16, Math.round((img.height || maxDim) * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        onReady(canvas.toDataURL('image/png'));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const openAgentStampModal = (ag: any) => {
    setAgentStampModal(ag);
    setAgentStampForm({
      grade: ag.grade || '',
      signatureImageData: ag.signatureImageData || '',
      stampImageData: ag.stampImageData || '',
      clearSignature: false,
      clearStamp: false,
    });
  };

  const handleSaveAgentStamp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentStampModal) return;
    const draft = roleEdits[agentStampModal.userId] || {
      citesRole: (agentStampModal.citesRole ||
        (agentStampModal.systemRole === 'sub-agent'
          ? 'BORDER_OFFICER'
          : agentStampModal.systemRole === 'admin'
            ? 'ADMIN_CITES'
            : 'INSTRUCTOR')) as CitesAgentRole,
      borderPostId: agentStampModal.borderPostId ? String(agentStampModal.borderPostId) : '',
    };
    setSavingAgentStamp(true);
    try {
      const res = await citesFetch(`/api/cites/agent-roles/${agentStampModal.userId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          citesRole: draft.citesRole,
          borderPostId: draft.citesRole === 'BORDER_OFFICER' && draft.borderPostId ? Number(draft.borderPostId) : null,
          grade: agentStampForm.grade.trim() || null,
          signatureImageData: agentStampForm.clearSignature ? null : agentStampForm.signatureImageData || undefined,
          stampImageData: agentStampForm.clearStamp ? null : agentStampForm.stampImageData || undefined,
          clearSignature: agentStampForm.clearSignature,
          clearStamp: agentStampForm.clearStamp,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.message || "Impossible d'enregistrer les éléments de l'agent.");
        return;
      }
      toast.success('Grade, signature et cachet enregistrés pour cet agent.');
      setAgentStampModal(null);
      onRefresh();
    } finally {
      setSavingAgentStamp(false);
    }
  };

  // Formulaire Signataire
  const [sigForm, setSigForm] = useState({
    fullName: '',
    title: 'Directeur des Eaux, Forêts, Chasses et de la Conservation des Sols',
    citesNotificationRef: '',
    signatureImageData: '',
    stampImageData: '',
  });
  const [sigSaving, setSigSaving] = useState(false);

  // Formulaire Poste frontalier
  const [postForm, setPostForm] = useState({
    code: '',
    name: '',
    postType: 'AEROPORT',
    region: '',
    address: '',
  });
  const [postSaving, setPostSaving] = useState(false);

  // État sauvegarde Espèce CITES (modale tableur)
  const [spSaving, setSpSaving] = useState(false);

  // Normalisation PNG compacte (max 420px) compatible jsPDF client et Node.js serveur (scan QR)
  const readImageFile = (file: File, cb: (dataUrl: string) => void) => {
    normalizeAgentImagePng(file, cb);
  };

  const handleAddSignatory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigSaving(true);
    try {
      const url = editingSigId ? `/api/cites/signatories/${editingSigId}` : '/api/cites/signatories';
      const method = editingSigId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: sigForm.fullName,
          title: sigForm.title,
          citesNotificationRef: sigForm.citesNotificationRef || null,
          signatureImageData: sigForm.signatureImageData || null,
          stampImageData: sigForm.stampImageData || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingSigId ? 'Signataire mis à jour.' : 'Signataire habilité ajouté.');
      setEditingSigId(null);
      setSigEditUnlocked(false);
      setSigForm({
        fullName: '',
        title: 'Directeur des Eaux, Forêts, Chasses et de la Conservation des Sols',
        citesNotificationRef: '',
        signatureImageData: '',
        stampImageData: '',
      });
      onRefresh();
    } finally {
      setSigSaving(false);
    }
  };

  const handleAddPost = async (e: React.FormEvent) => {
    e.preventDefault();
    setPostSaving(true);
    try {
      const url = editingPostId ? `/api/cites/border-posts/${editingPostId}` : '/api/cites/border-posts';
      const method = editingPostId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(postForm),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingPostId ? 'Poste frontalier mis à jour.' : 'Poste frontalier ajouté.');
      setEditingPostId(null);
      setPostForm({ code: '', name: '', postType: 'AEROPORT', region: '', address: '' });
      setPostModalOpen(false);
      onRefresh();
    } finally {
      setPostSaving(false);
    }
  };

  const handleQuickOrgModeChange = async (t: any, mode: 'DISABLED' | 'OPTIONAL' | 'REQUIRED') => {
    setTogglingTypeId(t.id);
    try {
      const res = await citesFetch(`/api/cites/applicant-types/${t.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: t.label,
          requiresOrganization: mode !== 'DISABLED',
          organizationFieldMode: mode,
          organizationLabel: t.organizationLabel || null,
          extraFieldMode: t.extraFieldMode || 'NONE',
          extraFieldLabel: t.extraFieldLabel || null,
          sortOrder: Number(t.sortOrder ?? 10),
          isActive: t.isActive !== false,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        toast.error(json?.message || 'Mise à jour impossible.');
        return;
      }
      toast.success(
        mode === 'DISABLED'
          ? `Organisation désactivée (grisée) pour « ${t.label} ».`
          : mode === 'OPTIONAL'
            ? `Organisation optionnelle pour « ${t.label} ».`
            : `Organisation obligatoire pour « ${t.label} ».`
      );
      onRefresh();
    } finally {
      setTogglingTypeId(null);
    }
  };

  const handleSaveApplicantType = async (e: React.FormEvent) => {
    e.preventDefault();
    setTypeSaving(true);
    try {
      const url = editingTypeId ? `/api/cites/applicant-types/${editingTypeId}` : '/api/cites/applicant-types';
      const method = editingTypeId ? 'PUT' : 'POST';
      const extraLabelClean = typeForm.extraFieldLabel.trim();
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: typeForm.code.trim() || undefined,
          label: typeForm.label.trim(),
          requiresOrganization: typeForm.organizationFieldMode !== 'DISABLED',
          organizationFieldMode: typeForm.organizationFieldMode,
          organizationLabel: typeForm.organizationLabel.trim() || null,
          extraFieldMode: extraLabelClean ? typeForm.extraFieldMode : 'NONE',
          extraFieldLabel: extraLabelClean || null,
          sortOrder: Number(typeForm.sortOrder || 10),
          isActive: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingTypeId ? 'Type de demandeur mis à jour.' : 'Type de demandeur ajouté.');
      setEditingTypeId(null);
      setTypeForm({
        label: '',
        code: '',
        organizationFieldMode: 'DISABLED',
        organizationLabel: '',
        extraFieldMode: 'NONE',
        extraFieldLabel: '',
        sortOrder: '10',
      });
      setTypeModalOpen(false);
      onRefresh();
    } finally {
      setTypeSaving(false);
    }
  };

  const handleSaveSpeciesModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpSaving(true);
    try {
      if (editingSpeciesId) {
        const row = spRows[0];
        if (!row?.scientificName.trim() || !row?.commonNameFr.trim()) {
          toast.error('Nom scientifique et nom commun requis.');
          return;
        }
        const res = await citesFetch(`/api/cites/species/${editingSpeciesId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...row,
            senegalQuotaAnnual: row.senegalQuotaAnnual ? Number(row.senegalQuotaAnnual) : null,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          toast.error(json?.message || 'Erreur lors de la mise à jour.');
          return;
        }
        toast.success('Espèce mise à jour.');
      } else {
        const validItems = spRows
          .filter((r) => r.scientificName.trim() && r.commonNameFr.trim())
          .map((r) => ({
            scientificName: r.scientificName.trim(),
            commonNameFr: r.commonNameFr.trim(),
            commonNameEn: r.commonNameEn.trim() || null,
            kingdom: r.kingdom,
            taxonomicGroup: r.taxonomicGroup.trim() || null,
            appendix: r.appendix,
            senegalQuotaAnnual: r.senegalQuotaAnnual ? Number(r.senegalQuotaAnnual) : null,
          }));
        if (validItems.length === 0) {
          toast.error('Remplissez au moins une ligne complète (Nom scientifique et Nom commun FR).');
          return;
        }
        const res = await citesFetch('/api/cites/species/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: validItems }),
        });
        const json = await res.json();
        if (!res.ok) {
          toast.error(json?.message || "Erreur lors de l'enregistrement.");
          return;
        }
        toast.success(json?.message || `${validItems.length} espèce(s) ajoutée(s) au catalogue CITES.`);
      }
      setEditingSpeciesId(null);
      setSpRows([emptySpeciesRow()]);
      setSpeciesModalOpen(false);
      onRefresh();
    } finally {
      setSpSaving(false);
    }
  };

  const handleCsvSpeciesUpload = async (file: File) => {
    setImportingCsv(true);
    try {
      const text = await file.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        toast.error('Le fichier CSV doit contenir une ligne d’en-tête et au moins une espèce.');
        return;
      }
      const sep = lines[0].includes(';') ? ';' : ',';
      const items: any[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
        const [scientificName, commonNameFr, appendixRaw, kingdomRaw, taxonomicGroup, quotaRaw] = cols;
        if (!scientificName || !commonNameFr) continue;
        const appUpper = String(appendixRaw || 'II').toUpperCase();
        const appendix = appUpper === 'I' || appUpper === 'III' ? appUpper : 'II';
        const kUpper = String(kingdomRaw || 'FAUNA').toUpperCase();
        const kingdom = kUpper.includes('FLOR') || kUpper.includes('PLANT') ? 'FLORA' : 'FAUNA';
        const quotaNum = quotaRaw && Number.isFinite(Number(quotaRaw)) ? Number(quotaRaw) : null;
        items.push({
          scientificName,
          commonNameFr,
          appendix,
          kingdom,
          taxonomicGroup: taxonomicGroup || null,
          senegalQuotaAnnual: quotaNum,
        });
      }
      if (items.length === 0) {
        toast.error('Aucune ligne valide détectée (format attendu : scientificName;commonNameFr;appendix;kingdom;group;quota).');
        return;
      }
      const res = await citesFetch('/api/cites/species/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || "Échec de l'import CSV.");
        return;
      }
      toast.success(json?.message || `${items.length} espèce(s) importée(s).`);
      onRefresh();
    } finally {
      setImportingCsv(false);
    }
  };

  const handleSyncSpeciesPlus = async (syncAllPages: boolean = true) => {
    setSyncingSpeciesPlus(true);
    syncAbortRef.current = false;
    let currentPage = 1;
    let totalSynced = 0;
    let totalPages = 1;
    let totalAvailable = 0;
    try {
      while (!syncAbortRef.current) {
        const res = await citesFetch('/api/cites/species/sync-speciesplus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: speciesPlusQuery.trim() || undefined,
            page: currentPage,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          toast.error(json?.message || 'Synchronisation Species+ impossible.');
          break;
        }
        totalSynced += Number(json?.synced || 0);
        totalPages = Number(json?.totalPages || currentPage);
        totalAvailable = Number(json?.totalAvailable || 0);
        setSyncProgress({ page: currentPage, totalPages, totalSynced, totalAvailable });

        if (!syncAllPages || !json?.hasMore || currentPage >= totalPages) {
          toast.success(
            syncAbortRef.current
              ? `Synchronisation interrompue : ${totalSynced.toLocaleString('fr-FR')} espèce(s) importée(s).`
              : `Synchronisation Species+ terminée : ${totalSynced.toLocaleString('fr-FR')} espèce(s) CITES importée(s) / mise(s) à jour.`
          );
          break;
        }
        currentPage += 1;
        // Rafraîchissement léger toutes les 5 pages pour voir le catalogue grossir en direct
        if (currentPage % 5 === 0) onRefresh();
      }
      onRefresh();
    } finally {
      setSyncingSpeciesPlus(false);
    }
  };

  const handleTestSpeciesPlusToken = async () => {
    setTestingToken(true);
    try {
      const res = await citesFetch('/api/cites/species/sync-speciesplus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testOnly: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Échec du test de la clé Species+.');
        return;
      }
      toast.success(json?.message || 'Clé API Species+ valide !');
    } finally {
      setTestingToken(false);
    }
  };

  const handleLogoFileChange = async (file?: File | null) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|svg\+xml)$/i.test(file.type)) {
      toast.error('Format accepté : PNG, SVG, JPG ou WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image trop volumineuse (max 5 Mo).');
      return;
    }
    if (file.type === 'image/svg+xml') {
      if (file.size > 1.4 * 1024 * 1024) {
        toast.error('Fichier SVG trop volumineux (max 1,4 Mo).');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setPortalLogoDraft(reader.result);
          setPortalLogoCleared(false);
        }
      };
      reader.readAsDataURL(file);
      return;
    }
    try {
      const { dataUrl } = await compressImageFileToDataUrlWebp(file, {
        maxDimension: 512,
        quality: 0.85,
      });
      setPortalLogoDraft(dataUrl);
      setPortalLogoCleared(false);
    } catch {
      toast.error("Impossible d'optimiser ce logo en WebP.");
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrandingSaving(true);
    try {
      const nextSize = Math.max(36, Math.min(120, Number(portalLogoSizeDraft) || 56));
      const res = await citesFetch('/api/cites/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portalLogoSize: nextSize,
          portalLogoData: portalLogoCleared ? '' : portalLogoDraft || '',
          clearPortalLogo: portalLogoCleared,
          otpAnimationStyle: otpAnimStyleDraft,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.message || 'Sauvegarde du logo impossible.');
        return;
      }
      const saved = json?.settings;
      const savedLogo = saved ? saved.portalLogoData || null : portalLogoCleared ? null : portalLogoDraft || null;
      const savedSize = saved ? Math.max(36, Math.min(120, Number(saved.portalLogoSize || nextSize))) : nextSize;
      const savedAnim = (saved?.otpAnimationStyle as CitesOtpAnimationStyle) || otpAnimStyleDraft;
      setPortalLogoDraft(savedLogo);
      setPortalLogoCleared(false);
      setPortalLogoSizeDraft(savedSize);
      setOtpAnimStyleDraft(savedAnim);
      try {
        localStorage.setItem(
          'cites_portal_branding_cache_v1',
          JSON.stringify({
            portalLogoData: savedLogo,
            portalLogoSize: savedSize,
            otpAnimationStyle: savedAnim,
          })
        );
      } catch {}
      toast.success('Apparence et animation du portail e-CITES enregistrées.');
      onRefresh();
    } finally {
      setBrandingSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfgSaving(true);
    try {
      const res = await citesFetch('/api/cites/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...cfgForm,
          applicantNotesMaxWords: Math.max(10, Math.min(2000, Number(cfgForm.applicantNotesMaxWords) || 100)),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Sauvegarde impossible.');
        return;
      }
      toast.success('Paramètres officiels de l’Organe CITES (Case 6) enregistrés.');
      setCfgForm((p) => ({ ...p, speciesPlusApiToken: '' }));
      setAuthorityEditUnlocked(false);
      setQrEditUnlocked(false);
      onRefresh();
    } finally {
      setCfgSaving(false);
    }
  };

  const handleSavePermitType = async (e: React.FormEvent) => {
    e.preventDefault();
    setPermitTypeSaving(true);
    try {
      const url = editingPermitTypeId ? `/api/cites/permit-types/${editingPermitTypeId}` : '/api/cites/permit-types';
      const method = editingPermitTypeId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: permitTypeForm.code.trim() || undefined,
          label: permitTypeForm.label.trim(),
          enLabel: permitTypeForm.enLabel.trim() || null,
          prefix: permitTypeForm.prefix.trim().toUpperCase(),
          maxMonths: Number(permitTypeForm.maxMonths || 6),
          sortOrder: Number(permitTypeForm.sortOrder || 10),
          isActive: permitTypeForm.isActive,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingPermitTypeId ? 'Type de permis mis à jour.' : 'Type de permis ajouté.');
      setEditingPermitTypeId(null);
      setPermitTypeModalOpen(false);
      onRefresh();
    } finally {
      setPermitTypeSaving(false);
    }
  };

  const handleSaveAlertCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlertCatSaving(true);
    try {
      const url = editingAlertCatId ? `/api/cites/alert-categories/${editingAlertCatId}` : '/api/cites/alert-categories';
      const method = editingAlertCatId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: alertCatForm.code.trim() || undefined,
          label: alertCatForm.label.trim(),
          severity: alertCatForm.severity,
          description: alertCatForm.description.trim() || null,
          sortOrder: Number(alertCatForm.sortOrder || 10),
          isActive: alertCatForm.isActive,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingAlertCatId ? 'Rubrique d’alerte mise à jour.' : 'Rubrique d’alerte ajoutée.');
      setEditingAlertCatId(null);
      setAlertCatModalOpen(false);
      onRefresh();
    } finally {
      setAlertCatSaving(false);
    }
  };

  const handleSavePurposeCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurposeSaving(true);
    try {
      const url = editingPurposeId ? `/api/cites/purpose-codes/${editingPurposeId}` : '/api/cites/purpose-codes';
      const method = editingPurposeId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: purposeForm.code.trim().toUpperCase(),
          label: purposeForm.label.trim(),
          enLabel: purposeForm.enLabel.trim() || null,
          sortOrder: Number(purposeForm.sortOrder || 10),
          isActive: purposeForm.isActive,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde.');
        return;
      }
      toast.success(editingPurposeId ? 'But de transaction mis à jour.' : 'But de transaction ajouté.');
      setEditingPurposeId(null);
      setPurposeModalOpen(false);
      onRefresh();
    } finally {
      setPurposeSaving(false);
    }
  };

  const handleReviewPhoto = async (userId: number, action: 'APPROVE' | 'REJECT') => {
    setReviewingPhotoUserId(userId);
    try {
      const res = await citesFetch(`/api/cites/profile-photos/${userId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        toast.error(json?.message || 'Action impossible.');
        return;
      }
      toast.success(action === 'APPROVE' ? 'Photo approuvée.' : 'Photo refusée.');
      onRefresh();
    } finally {
      setReviewingPhotoUserId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const urlMap = {
      signatory: `/api/cites/signatories/${deleteTarget.id}`,
      post: `/api/cites/border-posts/${deleteTarget.id}`,
      species: `/api/cites/species/${deleteTarget.id}`,
      product: `/api/cites/products/${deleteTarget.id}`,
      applicantType: `/api/cites/applicant-types/${deleteTarget.id}`,
      permitType: `/api/cites/permit-types/${deleteTarget.id}`,
      purposeCode: `/api/cites/purpose-codes/${deleteTarget.id}`,
      alertCategory: `/api/cites/alert-categories/${deleteTarget.id}`,
    };
    const res = await citesFetch(urlMap[deleteTarget.kind], { method: 'DELETE' });
    if (res.ok) {
      toast.success('Élément supprimé.');
      onRefresh();
    } else {
      const errJson = await res.json().catch(() => null);
      toast.error(errJson?.message || 'Impossible de supprimer cet élément.');
    }
    setDeleteTarget(null);
  };

  const activeTabsValue = mode === 'params' ? paramSubTab : adminSection;

  return (
    <div className="space-y-4">
      <Tabs
        value={activeTabsValue}
        onValueChange={(val) => {
          if (mode === 'params') {
            setParamSubTab(val as typeof paramSubTab);
          } else if (['signatories', 'team', 'posts', 'authority'].includes(val)) {
            setAdminSection(val as 'signatories' | 'team' | 'posts' | 'authority');
          }
        }}
        className="w-full"
      >
        {mode !== 'params' && (
          <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1">
            <TabsTrigger value="signatories" className="text-xs sm:text-sm whitespace-nowrap">
              <PenTool className="w-3.5 h-3.5 mr-1.5" />
              Signataires DEFCCS ({signatories.length})
            </TabsTrigger>
            <TabsTrigger value="team" className="text-xs sm:text-sm whitespace-nowrap">
              <Users className="w-3.5 h-3.5 mr-1.5" />
              Équipe et Rôles ({agentRoles.length})
            </TabsTrigger>
            <TabsTrigger value="posts" className="text-xs sm:text-sm whitespace-nowrap">
              <PlaneTakeoff className="w-3.5 h-3.5 mr-1.5" />
              Postes frontaliers ({borderPosts.length})
            </TabsTrigger>
            <TabsTrigger value="authority" className="text-xs sm:text-sm whitespace-nowrap">
              <Building2 className="w-3.5 h-3.5 mr-1.5" />
              Organe CITES (Case 6)
            </TabsTrigger>
          </TabsList>
        )}

        {mode === 'params' && (
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5">
            {[
              { id: 'species' as const, label: `Catalogue espèces (${species.length})`, icon: Leaf },
              { id: 'products' as const, label: `Produits Hors CITES (${products.length})`, icon: ListChecks },
              { id: 'applicant-types' as const, label: `Types demandeurs (${applicantTypes.length})`, icon: ListChecks },
              { id: 'permit-types' as const, label: `Types permis (${permitTypes.length})`, icon: FileText },
              { id: 'purpose-codes' as const, label: `Buts Case 5a (${purposeCodes.length})`, icon: ListChecks },
              { id: 'alert-categories' as const, label: `Rubriques alertes (${alertCategories.length})`, icon: ShieldAlert },
              { id: 'reference-lists' as const, label: `Listes et Pays (${referenceItems.length})`, icon: ListChecks },
              { id: 'qr-link' as const, label: 'Lien QR Code', icon: QrCode },
              { id: 'branding' as const, label: 'Logo et Apparence', icon: ImageIcon },
              { id: 'permit-pdf' as const, label: 'Permis', icon: LayoutTemplate },
            ].map((sub) => {
              const SubIcon = sub.icon;
              const isSubActive = paramSubTab === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setParamSubTab(sub.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    isSubActive
                      ? 'bg-teal-800 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <SubIcon className="w-3.5 h-3.5 shrink-0" />
                  {sub.label}
                </button>
              );
            })}
          </div>
        )}

        {/* SIGNATAIRES HABILITÉS */}
        <TabsContent value="signatories" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">
                  {editingSigId ? 'Modifier le signataire officiel DEFCCS' : 'Enregistrer un signataire officiel DEFCCS'}
                </CardTitle>
                <CardDescription>
                  Personnes habilitées dont les spécimens de signatures et cachets sont notifiés au Secrétariat CITES (Genève).
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={sigEditUnlocked ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  if (sigEditUnlocked) {
                    setSigEditUnlocked(false);
                    setEditingSigId(null);
                  } else {
                    setSigEditUnlocked(true);
                  }
                }}
                title={sigEditUnlocked ? 'Verrouiller le formulaire' : 'Activer la modification / ajout'}
                className={
                  sigEditUnlocked
                    ? 'bg-teal-800 hover:bg-teal-900 text-white shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                    : 'text-slate-600 hover:text-slate-900 shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                }
              >
                {sigEditUnlocked ? <Lock className="w-3.5 h-3.5 mr-1" /> : <Pencil className="w-3.5 h-3.5 mr-1" />}
                {sigEditUnlocked ? 'Verrouiller' : 'Modifier'}
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddSignatory} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Nom et Prénom *</Label>
                  <Input
                    required
                    disabled={!sigEditUnlocked}
                    value={sigForm.fullName}
                    onChange={(e) => setSigForm((p) => ({ ...p, fullName: e.target.value }))}
                    placeholder="Ex: Colonel ..."
                  />
                </div>
                <div className="space-y-1">
                  <Label>Fonction officielle *</Label>
                  <Input
                    required
                    disabled={!sigEditUnlocked}
                    value={sigForm.title}
                    onChange={(e) => setSigForm((p) => ({ ...p, title: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Référence notification Secrétariat CITES</Label>
                  <Input
                    disabled={!sigEditUnlocked}
                    value={sigForm.citesNotificationRef}
                    onChange={(e) => setSigForm((p) => ({ ...p, citesNotificationRef: e.target.value }))}
                    placeholder="Ex: Notif. DEFCCS/2026-01"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Spécimen Signature (PNG)</Label>
                    <label
                      className={`flex items-center justify-center gap-1.5 h-9 px-2 rounded-md border border-dashed text-xs ${
                        sigEditUnlocked
                          ? 'border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer'
                          : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-70'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{sigForm.signatureImageData ? 'Signature OK' : 'Charger'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={!sigEditUnlocked}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) readImageFile(f, (d) => setSigForm((p) => ({ ...p, signatureImageData: d })));
                        }}
                      />
                    </label>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Cachet officiel (PNG)</Label>
                    <label
                      className={`flex items-center justify-center gap-1.5 h-9 px-2 rounded-md border border-dashed text-xs ${
                        sigEditUnlocked
                          ? 'border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer'
                          : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-70'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{sigForm.stampImageData ? 'Cachet OK' : 'Charger'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={!sigEditUnlocked}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) readImageFile(f, (d) => setSigForm((p) => ({ ...p, stampImageData: d })));
                        }}
                      />
                    </label>
                  </div>
                </div>
                {sigEditUnlocked && (
                  <div className="md:col-span-2 flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditingSigId(null);
                        setSigEditUnlocked(false);
                        setSigForm({
                          fullName: '',
                          title: 'Directeur des Eaux, Forêts, Chasses et de la Conservation des Sols',
                          citesNotificationRef: '',
                          signatureImageData: '',
                          stampImageData: '',
                        });
                      }}
                    >
                      Annuler
                    </Button>
                    <Button type="submit" disabled={sigSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                      {editingSigId ? <Save className="w-4 h-4 mr-1.5" /> : <Plus className="w-4 h-4 mr-1.5" />}
                      {editingSigId ? 'Mettre à jour' : 'Ajouter le signataire'}
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {signatories.map((s) => (
              <Card key={s.id}>
                <CardContent className="p-4 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className="font-bold text-slate-900 truncate">{s.fullName}</p>
                    <p className="text-xs text-slate-600">{s.title}</p>
                    {s.citesNotificationRef && (
                      <Badge variant="outline" className="text-[11px]">
                        Réf. CITES : {s.citesNotificationRef}
                      </Badge>
                    )}
                    <div className="flex items-center gap-2 pt-2">
                      {s.signatureImageData && (
                        <img src={s.signatureImageData} alt="Signature" className="h-10 object-contain border rounded p-1 bg-white" />
                      )}
                      {s.stampImageData && (
                        <img src={s.stampImageData} alt="Cachet" className="h-10 object-contain border rounded p-1 bg-white" />
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingSigId(s.id);
                        setSigEditUnlocked(true);
                        setSigForm({
                          fullName: s.fullName || '',
                          title: s.title || '',
                          citesNotificationRef: s.citesNotificationRef || '',
                          signatureImageData: s.signatureImageData || '',
                          stampImageData: s.stampImageData || '',
                        });
                      }}
                      className="text-slate-600 hover:bg-slate-100"
                    >
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTarget({ kind: 'signatory', id: s.id, label: s.fullName })}
                      className="text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* NORMALISATION DYNAMIQUE DES NUMÉROS (CITES vs HORS CITES / DIVERS) */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">
                  Normalisation des numéros de permis et autorisations
                </CardTitle>
                <CardDescription>
                  Définissez séparément la règle de numérotation officielle CITES et celle des autorisations Hors CITES / Arts et Divers.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={numPatternUnlocked ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  if (numPatternUnlocked) {
                    setNumPatternUnlocked(false);
                    setCitesPatternDraft(authoritySettings?.citesNumberPattern || DEFAULT_CITES_NUMBER_PATTERN);
                    setNonCitesPatternDraft(authoritySettings?.nonCitesNumberPattern || DEFAULT_NON_CITES_NUMBER_PATTERN);
                  } else {
                    setNumPatternUnlocked(true);
                  }
                }}
                className={
                  numPatternUnlocked
                    ? 'bg-teal-800 hover:bg-teal-900 text-white shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                    : 'text-slate-600 hover:text-slate-900 shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                }
              >
                {numPatternUnlocked ? <Lock className="w-3.5 h-3.5 mr-1" /> : <Pencil className="w-3.5 h-3.5 mr-1" />}
                {numPatternUnlocked ? 'Verrouiller' : 'Modifier'}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 flex items-start gap-2.5 text-xs text-teal-950">
                <Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold">
                    Recommandation CITES (Rés. Conf. 12.3 Rév. CoP19)
                  </p>
                  <p className="text-teal-900/90">
                    La Convention recommande un identifiant unique combinant le code ISO du pays sur 2 lettres, l&apos;année d&apos;émission, la nature du permis et un numéro séquentiel annuel unique sans doublon (exemple : <code className="font-mono font-semibold bg-white/80 px-1 rounded">{formatPermitNumberFromPattern(DEFAULT_CITES_NUMBER_PATTERN, { countryCode: cfgForm.countryCode || 'SN', year: new Date().getFullYear(), typePrefix: 'EXP', fluxCategory: 'CITES', seq: 1 })}</code>). Ce format reste réservé exclusivement aux permis CITES officiels.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveNumberPatterns} className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Champ 1 : CITES */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Label htmlFor="cites-number-pattern" className="text-xs sm:text-sm font-semibold text-slate-900">
                        Modèle CITES officiel
                      </Label>
                      <Badge variant="outline" className="bg-teal-100 text-teal-900 border-teal-300 text-[10px] whitespace-nowrap">
                        Flux CITES uniquement
                      </Badge>
                    </div>
                    <Input
                      id="cites-number-pattern"
                      disabled={!numPatternUnlocked}
                      maxLength={64}
                      value={citesPatternDraft}
                      onChange={(e) => setCitesPatternDraft(e.target.value)}
                      placeholder={DEFAULT_CITES_NUMBER_PATTERN}
                      className="font-mono text-xs sm:text-sm bg-white"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <span>Aperçu :</span>
                      {['EXP', 'IMP', 'REX'].map((tp) => (
                        <code key={tp} className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-teal-900 font-semibold">
                          {formatPermitNumberFromPattern(citesPatternDraft, {
                            countryCode: cfgForm.countryCode || 'SN',
                            year: new Date().getFullYear(),
                            typePrefix: tp,
                            fluxCategory: 'CITES',
                            seq: 1,
                          })}
                        </code>
                      ))}
                    </div>
                  </div>

                  {/* Champ 2 : Hors CITES & Arts / Divers */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Label htmlFor="non-cites-number-pattern" className="text-xs sm:text-sm font-semibold text-slate-900">
                        Modèle Hors CITES et Arts / Divers
                      </Label>
                      <Badge variant="outline" className="bg-sky-100 text-sky-900 border-sky-300 text-[10px] whitespace-nowrap">
                        Exclu rapport Genève
                      </Badge>
                    </div>
                    <Input
                      id="non-cites-number-pattern"
                      disabled={!numPatternUnlocked}
                      maxLength={64}
                      value={nonCitesPatternDraft}
                      onChange={(e) => setNonCitesPatternDraft(e.target.value)}
                      placeholder={DEFAULT_NON_CITES_NUMBER_PATTERN}
                      className="font-mono text-xs sm:text-sm bg-white"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <span>Aperçu :</span>
                      {(['HORS_CITES', 'ARTS_DIVERS'] as const).map((cat) => (
                        <code key={cat} className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-sky-900 font-semibold">
                          {formatPermitNumberFromPattern(nonCitesPatternDraft, {
                            countryCode: cfgForm.countryCode || 'SN',
                            year: new Date().getFullYear(),
                            typePrefix: 'IMP',
                            fluxCategory: cat,
                            seq: 1,
                          })}
                        </code>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                  <span className="font-medium text-slate-700">Jetons disponibles :</span>
                  {[
                    { token: '{CC}', desc: 'Pays ISO' },
                    { token: '{YYYY}', desc: 'Année' },
                    { token: '{YY}', desc: 'Année (2 ch.)' },
                    { token: '{TYPE}', desc: 'EXP / IMP / REX' },
                    { token: '{CAT}', desc: 'HC / ART' },
                    { token: '{SEQ:5}', desc: 'Séquence 5 ch.' },
                  ].map((item) => (
                    <span key={item.token} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5">
                      <code className="font-mono font-semibold text-slate-900">{item.token}</code>
                      <span className="text-slate-500">{item.desc}</span>
                    </span>
                  ))}
                </div>

                {numPatternUnlocked && (
                  <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCitesPatternDraft(DEFAULT_CITES_NUMBER_PATTERN);
                        setNonCitesPatternDraft(DEFAULT_NON_CITES_NUMBER_PATTERN);
                      }}
                      className="whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                      Par défaut
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setNumPatternUnlocked(false);
                        setCitesPatternDraft(authoritySettings?.citesNumberPattern || DEFAULT_CITES_NUMBER_PATTERN);
                        setNonCitesPatternDraft(authoritySettings?.nonCitesNumberPattern || DEFAULT_NON_CITES_NUMBER_PATTERN);
                      }}
                      className="whitespace-nowrap"
                    >
                      Annuler
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={numPatternSaving}
                      className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5 mr-1.5" />
                      {numPatternSaving ? 'Enregistrement...' : 'Enregistrer'}
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ÉQUIPE & RÔLES INTERNES CITES (SÉPARATION DES TÂCHES AUDITABLE) */}
        <TabsContent value="team" className="space-y-4 mt-4">
          {pendingProfilePhotos.length > 0 && (
            <Card className="border-amber-200 bg-amber-50/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-amber-900">
                  Photos de profil en attente de validation ({pendingProfilePhotos.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {pendingProfilePhotos.map((ph: any) => (
                  <div
                    key={ph.userId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200/80 bg-white p-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={ph.pendingPhotoData}
                        alt={ph.fullName}
                        className="w-10 h-10 rounded-full object-cover border shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-medium text-slate-900 truncate">{ph.fullName}</div>
                        <div className="text-[11px] text-slate-500 truncate">{ph.email || ph.username}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={reviewingPhotoUserId === ph.userId}
                        onClick={() => void handleReviewPhoto(ph.userId, 'APPROVE')}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white h-7 px-2.5 text-xs whitespace-nowrap"
                      >
                        Valider
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={reviewingPhotoUserId === ph.userId}
                        onClick={() => void handleReviewPhoto(ph.userId, 'REJECT')}
                        className="text-red-600 border-red-200 hover:bg-red-50 h-7 px-2.5 text-xs whitespace-nowrap"
                      >
                        Refuser
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm sm:text-base">
                Fonctions internes CITES des agents habilités (Séparation des tâches)
              </CardTitle>
              <CardDescription>
                Liste des agents affectés au domaine <strong>CITES</strong> dans <em>SuperAdmin &gt; Affectations</em>. Attribuez à chacun sa fonction précise (Instructeur, Autorité Scientifique, Signataire Case 13 ou Contrôleur frontalier AIBD Case 14).
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700 border-y">
                    <tr>
                      <th className="px-3 py-2 text-left">Agent DEFCCS (Grade, Prénom et Nom)</th>
                      <th className="px-3 py-2 text-left">Rôle SCODI</th>
                      <th className="px-3 py-2 text-left">Fonction CITES</th>
                      <th className="px-3 py-2 text-left">Poste frontalier (si Case 14)</th>
                      <th className="px-3 py-2 text-center">Signature et Cachet</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {agentRoles.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          Aucun agent n&apos;est encore affecté au domaine CITES. Ajoutez d&apos;abord des agents dans <strong>SuperAdmin &gt; Affectations</strong>.
                        </td>
                      </tr>
                    ) : (
                      agentRoles.map((ag: any) => {
                        const draft = roleEdits[ag.userId] || {
                          citesRole: (ag.citesRole || (ag.systemRole === 'sub-agent' ? 'BORDER_OFFICER' : ag.systemRole === 'admin' ? 'ADMIN_CITES' : 'INSTRUCTOR')) as CitesAgentRole,
                          borderPostId: ag.borderPostId ? String(ag.borderPostId) : '',
                        };
                        const hasAssets = Boolean(ag.signatureImageData || ag.stampImageData);
                        return (
                          <tr key={ag.userId}>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {ag.grade && (
                                  <Badge variant="outline" className="text-[10px] border-teal-300 bg-teal-50 text-teal-900 font-semibold">
                                    {ag.grade}
                                  </Badge>
                                )}
                                <span className="font-semibold text-slate-900">{ag.fullName}</span>
                              </div>
                              <div className="text-[11px] text-slate-500">@{ag.username}{ag.region ? ` • ${ag.region}` : ''}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant="outline" className="text-[11px]">{ag.systemRole}</Badge>
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                value={draft.citesRole}
                                onChange={(e) =>
                                  setRoleEdits((prev) => ({
                                    ...prev,
                                    [ag.userId]: { ...draft, citesRole: e.target.value as CitesAgentRole },
                                  }))
                                }
                                className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                              >
                                {dynamicAgentRoleOptions.map((opt) => (
                                  <option key={opt.code} value={opt.code}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2.5">
                              {draft.citesRole === 'BORDER_OFFICER' ? (
                                <select
                                  value={draft.borderPostId}
                                  onChange={(e) =>
                                    setRoleEdits((prev) => ({
                                      ...prev,
                                      [ag.userId]: { ...draft, borderPostId: e.target.value },
                                    }))
                                  }
                                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                                >
                                  <option value="">{defaultBorderPostLabel}</option>
                                  {borderPosts.map((bp: any) => (
                                    <option key={bp.id} value={bp.id}>
                                      [{bp.code}] {bp.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-xs text-slate-400">Non applicable</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openAgentStampModal(ag)}
                                className={`h-8 px-2.5 text-xs whitespace-nowrap ${
                                  hasAssets
                                    ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100'
                                    : 'text-slate-700'
                                }`}
                              >
                                <PenTool className="w-3.5 h-3.5 mr-1 shrink-0" />
                                {hasAssets ? 'Configuré' : 'Grade / Sig.'}
                              </Button>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <Button
                                size="sm"
                                disabled={savingRoleUserId === ag.userId}
                                onClick={() => handleSaveAgentRole(ag)}
                                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap"
                              >
                                <Save className="w-3.5 h-3.5 mr-1" />
                                Enregistrer
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={Boolean(agentStampModal)} onOpenChange={(o) => !o && setAgentStampModal(null)}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="text-sm sm:text-base">
                  Grade, Signature et Cachet - {agentStampModal?.fullName}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Renseignez le grade officiel et téléversez la signature / le cachet de l&apos;agent (utilisés notamment lors de l&apos;imputation frontalière en Case 14).
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveAgentStamp} className="space-y-4">
                <div className="space-y-1">
                  <Label className="text-xs">Grade officiel (ex: Colonel, Commandant, Capitaine, Lieutenant, Agent)</Label>
                  <Input
                    value={agentStampForm.grade}
                    onChange={(e) => setAgentStampForm((p) => ({ ...p, grade: e.target.value }))}
                    placeholder="Ex: Lt., Capitaine, Commandant, Colonel..."
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                    <Label className="text-xs font-semibold">Signature (PNG/JPG)</Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Importer</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              normalizeAgentImagePng(f, (dataUrl) =>
                                setAgentStampForm((p) => ({
                                  ...p,
                                  signatureImageData: dataUrl,
                                  clearSignature: false,
                                }))
                              );
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {agentStampForm.signatureImageData && !agentStampForm.clearSignature && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setAgentStampForm((p) => ({ ...p, signatureImageData: '', clearSignature: true }))
                          }
                          className="h-8 px-2 text-red-600 hover:bg-red-50 text-xs"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                    {agentStampForm.signatureImageData && !agentStampForm.clearSignature ? (
                      <img
                        src={agentStampForm.signatureImageData}
                        alt="Signature agent"
                        className="h-14 w-full object-contain border rounded bg-white p-1"
                      />
                    ) : (
                      <p className="text-[11px] text-slate-400">Aucune signature téléversée.</p>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                    <Label className="text-xs font-semibold">Cachet officiel (PNG/JPG)</Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Importer</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              normalizeAgentImagePng(f, (dataUrl) =>
                                setAgentStampForm((p) => ({
                                  ...p,
                                  stampImageData: dataUrl,
                                  clearStamp: false,
                                }))
                              );
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {agentStampForm.stampImageData && !agentStampForm.clearStamp && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setAgentStampForm((p) => ({ ...p, stampImageData: '', clearStamp: true }))}
                          className="h-8 px-2 text-red-600 hover:bg-red-50 text-xs"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                    {agentStampForm.stampImageData && !agentStampForm.clearStamp ? (
                      <img
                        src={agentStampForm.stampImageData}
                        alt="Cachet agent"
                        className="h-14 w-full object-contain border rounded bg-white p-1"
                      />
                    ) : (
                      <p className="text-[11px] text-slate-400">Aucun cachet téléversé.</p>
                    )}
                  </div>
                </div>

                <DialogFooter className="gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setAgentStampModal(null)}
                    className="whitespace-nowrap"
                  >
                    Annuler
                  </Button>
                  <Button
                    type="submit"
                    disabled={savingAgentStamp}
                    className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                  >
                    <Save className="w-4 h-4 mr-1.5" />
                    {savingAgentStamp ? 'Enregistrement...' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* POSTES FRONTALIERS (BOUTON + AJOUTER -> MODALE) */}
        <TabsContent value="posts" className="space-y-3 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="text-sm sm:text-base">Postes frontaliers de visa (Case 14)</CardTitle>
                <CardDescription>
                  Points de contrôle DEFCCS habilités à viser et imputer les permis CITES (AIBD, Port de Dakar, postes terrestres).
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingPostId(null);
                  setPostForm({ code: '', name: '', postType: 'AEROPORT', region: '', address: '' });
                  setPostModalOpen(true);
                }}
                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Ajouter
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto border-t bg-white">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left">Code</th>
                      <th className="px-3 py-2 text-left">Poste DEFCCS</th>
                      <th className="px-3 py-2 text-left">Type</th>
                      <th className="px-3 py-2 text-left">Région</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {borderPosts.map((bp) => (
                      <tr key={bp.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2 font-mono font-bold">
                          {bp.code} {bp.isDefault && <Badge className="ml-1 bg-teal-700 text-[10px]">Défaut</Badge>}
                        </td>
                        <td className="px-3 py-2 font-medium">{bp.name}</td>
                        <td className="px-3 py-2">{bp.postType}</td>
                        <td className="px-3 py-2">{bp.region || '-'}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingPostId(bp.id);
                              setPostForm({
                                code: bp.code || '',
                                name: bp.name || '',
                                postType: bp.postType || 'AEROPORT',
                                region: bp.region || '',
                                address: bp.address || '',
                              });
                              setPostModalOpen(true);
                            }}
                            className="text-slate-600 hover:bg-slate-100"
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget({ kind: 'post', id: bp.id, label: bp.name })}
                            className="text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={postModalOpen} onOpenChange={setPostModalOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  {editingPostId ? 'Modifier le poste frontalier' : 'Ajouter un poste frontalier de visa (Case 14)'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Ce poste sera immédiatement disponible dans le module Visa AIBD (Case 14) et pour l&apos;affectation des agents.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleAddPost} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Code *</Label>
                    <Input
                      required
                      value={postForm.code}
                      onChange={(e) => setPostForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      placeholder="Ex: AIBD_FRET"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Type</Label>
                    <select
                      value={postForm.postType}
                      onChange={(e) => setPostForm((p) => ({ ...p, postType: e.target.value }))}
                      className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="AEROPORT">Aéroport</option>
                      <option value="PORT">Port maritime</option>
                      <option value="TERRESTRE">Poste terrestre</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Nom officiel du poste *</Label>
                  <Input
                    required
                    value={postForm.name}
                    onChange={(e) => setPostForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Ex: Poste DEFCCS Fret Aérien"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Région</Label>
                  <Input value={postForm.region} onChange={(e) => setPostForm((p) => ({ ...p, region: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label>Adresse / Localisation (optionnel)</Label>
                  <Input value={postForm.address} onChange={(e) => setPostForm((p) => ({ ...p, address: e.target.value }))} />
                </div>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setPostModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={postSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                    {editingPostId ? <Save className="w-4 h-4 mr-1.5" /> : <Plus className="w-4 h-4 mr-1.5" />}
                    {editingPostId ? 'Mettre à jour' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* CATALOGUE ESPÈCES CITES (FILTRES MULTI-COLONNES + SAISIE MODALE FAÇON EXCEL) */}
        <TabsContent value="species" className="space-y-3 mt-4">
          <Card>
            <CardHeader className="pb-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm sm:text-base">
                    Catalogue dynamique des espèces CITES (Faune et Flore)
                  </CardTitle>
                  <CardDescription>
                    Alimente dynamiquement le formulaire de demande. Filtrez par colonne ou cliquez sur « Ajouter » pour saisir en grille Excel.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={speciesPlusQuery}
                    onChange={(e) => setSpeciesPlusQuery(e.target.value)}
                    placeholder="Filtre Species+ (ex: Panthera)..."
                    className="h-8 w-44 text-xs bg-white"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={syncingSpeciesPlus}
                    onClick={() => void handleSyncSpeciesPlus(true)}
                    className="h-8 text-xs border-teal-300 text-teal-900 hover:bg-teal-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncingSpeciesPlus ? 'animate-spin' : ''}`} />
                    {syncingSpeciesPlus ? 'Sync en cours...' : 'Sync Species+ (complet)'}
                  </Button>
                  {syncingSpeciesPlus && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        syncAbortRef.current = true;
                      }}
                      className="h-8 text-xs border-red-300 text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                    >
                      <Square className="w-3 h-3 mr-1 fill-current" />
                      Arrêter
                    </Button>
                  )}
                  <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0">
                    <FileUp className="w-3.5 h-3.5 text-teal-700" />
                    <span>{importingCsv ? 'Import...' : 'Importer CSV'}</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      disabled={importingCsv}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleCsvSpeciesUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setEditingSpeciesId(null);
                      setSpRows([emptySpeciesRow(), emptySpeciesRow(), emptySpeciesRow()]);
                      setSpeciesModalOpen(true);
                    }}
                    className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1.5" />
                    Ajouter
                  </Button>
                </div>
              </div>

              {/* Barre de recherche & filtres multi-colonnes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-1">
                <div className="relative lg:col-span-2">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={spFilterText}
                    onChange={(e) => setSpFilterText(e.target.value)}
                    placeholder="Rechercher par nom scientifique, commun ou groupe..."
                    className="pl-9 h-9 text-xs sm:text-sm"
                  />
                </div>
                <select
                  value={spFilterKingdom}
                  onChange={(e) => setSpFilterKingdom(e.target.value)}
                  className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs sm:text-sm"
                >
                  <option value="ALL">Tous règnes (Faune et Flore)</option>
                  <option value="FAUNA">Faune uniquement</option>
                  <option value="FLORA">Flore uniquement</option>
                </select>
                <select
                  value={spFilterAppendix}
                  onChange={(e) => setSpFilterAppendix(e.target.value)}
                  className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs sm:text-sm"
                >
                  <option value="ALL">Toutes les Annexes</option>
                  <option value="I">Annexe I</option>
                  <option value="II">Annexe II</option>
                  <option value="III">Annexe III</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <select
                    value={spFilterQuota}
                    onChange={(e) => setSpFilterQuota(e.target.value)}
                    className="h-9 flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2 text-xs sm:text-sm"
                  >
                    <option value="ALL">Tous quotas SN</option>
                    <option value="WITH">Avec quota défini</option>
                    <option value="WITHOUT">Sans quota</option>
                  </select>
                  {hasSpeciesFilters && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      title="Réinitialiser les filtres"
                      onClick={() => {
                        setSpFilterText('');
                        setSpFilterKingdom('ALL');
                        setSpFilterAppendix('ALL');
                        setSpFilterQuota('ALL');
                      }}
                      className="h-9 px-2 text-slate-500 hover:text-slate-900 shrink-0"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Affichage : <strong className="text-slate-900">{filteredSpecies.length}</strong> / {species.length} espèce(s)
                </span>
                {syncProgress && (
                  <div className="flex items-center gap-2 text-teal-900">
                    <span>
                      Page <strong>{syncProgress.page}</strong>/{syncProgress.totalPages} •{' '}
                      <strong>{syncProgress.totalSynced.toLocaleString('fr-FR')}</strong> synchro.
                      {syncProgress.totalAvailable > 0 && ` / ${syncProgress.totalAvailable.toLocaleString('fr-FR')} taxons`}
                    </span>
                    <div className="w-28 h-1.5 rounded-full bg-teal-100 overflow-hidden">
                      <div
                        className="h-full bg-teal-700 transition-all"
                        style={{
                          width: `${Math.min(100, Math.round((syncProgress.page / Math.max(1, syncProgress.totalPages)) * 100))}%`,
                        }}
                      />
                    </div>
                    {!syncingSpeciesPlus && (
                      <button
                        type="button"
                        onClick={() => setSyncProgress(null)}
                        className="text-slate-400 hover:text-slate-700"
                        title="Fermer le résumé"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div
                ref={speciesWindow.scrollRef}
                onScroll={speciesWindow.onScroll}
                className="overflow-x-auto border-t bg-white max-h-[max(220px,calc(100dvh-395px))] overflow-y-auto overscroll-y-contain"
              >
                <table className="w-full min-w-[760px] table-fixed text-xs sm:text-sm">
                  <colgroup>
                    <col className="w-[24%]" />
                    <col className="w-[28%]" />
                    <col className="w-[15%]" />
                    <col className="w-[9%]" />
                    <col className="w-[9%]" />
                    <col className="w-[7%]" />
                    <col className="w-[8%]" />
                  </colgroup>
                  <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 text-left truncate">Nom scientifique</th>
                      <th className="px-3 py-2 text-left truncate">Nom commun</th>
                      <th className="px-3 py-2 text-left truncate">Groupe</th>
                      <th className="px-3 py-2 text-center truncate">Règne</th>
                      <th className="px-3 py-2 text-center truncate">Annexe</th>
                      <th className="px-3 py-2 text-right truncate">Quota SN</th>
                      <th className="px-3 py-2 text-right truncate">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredSpecies.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          Aucune espèce ne correspond aux filtres sélectionnés.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {speciesWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={7} style={{ height: speciesWindow.topSpacerHeight, padding: 0, border: 0 }} />
                          </tr>
                        )}
                        {speciesWindow.visibleItems.map((sp) => (
                          <tr key={sp.id} className="h-[44px] hover:bg-slate-50/80">
                            <td className="px-3 py-1.5 italic font-semibold text-slate-900 truncate" title={sp.scientificName}>
                              {sp.scientificName}
                            </td>
                            <td className="px-3 py-1.5 truncate" title={sp.commonNameFr || ''}>
                              {sp.commonNameFr}
                            </td>
                            <td className="px-3 py-1.5 text-slate-600 truncate" title={sp.taxonomicGroup || ''}>
                              {sp.taxonomicGroup || '-'}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              <Badge variant="outline">{sp.kingdom === 'FLORA' ? 'Flore' : 'Faune'}</Badge>
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              <Badge className={sp.appendix === 'I' ? 'bg-red-700' : sp.appendix === 'II' ? 'bg-amber-600' : 'bg-slate-600'}>
                                Ann. {sp.appendix}
                              </Badge>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{sp.senegalQuotaAnnual ?? '-'}</td>
                            <td className="px-3 py-1.5 text-right whitespace-nowrap">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingSpeciesId(sp.id);
                                  setSpRows([
                                    {
                                      scientificName: sp.scientificName || '',
                                      commonNameFr: sp.commonNameFr || '',
                                      commonNameEn: sp.commonNameEn || '',
                                      kingdom: sp.kingdom || 'FAUNA',
                                      taxonomicGroup: sp.taxonomicGroup || '',
                                      appendix: sp.appendix || 'II',
                                      senegalQuotaAnnual: sp.senegalQuotaAnnual != null ? String(sp.senegalQuotaAnnual) : '',
                                    },
                                  ]);
                                  setSpeciesModalOpen(true);
                                }}
                                className="h-8 w-8 p-0 text-slate-600 hover:bg-slate-100"
                              >
                                <Edit className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget({ kind: 'species', id: sp.id, label: sp.scientificName })}
                                className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                        {speciesWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td colSpan={7} style={{ height: speciesWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* MODALE DE SAISIE ESPÈCES FAÇON EXCEL (MULTI-LIGNES OU ÉDITION) */}
          <Dialog open={speciesModalOpen} onOpenChange={setSpeciesModalOpen}>
            <DialogContent className="w-[calc(100vw-1.5rem)] max-w-5xl max-h-[90dvh] flex flex-col overflow-hidden p-4 sm:p-6">
              <DialogHeader className="shrink-0">
                <DialogTitle className="flex items-center gap-2 text-base">
                  <FileSpreadsheet className="w-4 h-4 text-teal-700 shrink-0" />
                  {editingSpeciesId ? 'Modifier une espèce CITES' : 'Saisie rapide d’espèces CITES (mode tableur Excel)'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {editingSpeciesId
                    ? "Modifiez les caractéristiques de l'espèce dans le catalogue CITES."
                    : 'Saisissez une ou plusieurs espèces ligne par ligne comme dans Excel, puis enregistrez en une seule opération.'}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveSpeciesModal} className="flex flex-col min-h-0 flex-1 gap-3">
                <div className="overflow-auto rounded-lg border flex-1 min-h-0">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10">
                      <tr>
                        <th className="px-2 py-2 border-b text-center w-8">#</th>
                        <th className="px-2 py-2 border-b text-left min-w-[170px]">Nom scientifique *</th>
                        <th className="px-2 py-2 border-b text-left min-w-[160px]">Nom commun (FR) *</th>
                        <th className="px-2 py-2 border-b text-left w-28">Règne</th>
                        <th className="px-2 py-2 border-b text-left w-28">Annexe</th>
                        <th className="px-2 py-2 border-b text-left min-w-[130px]">Groupe taxo.</th>
                        <th className="px-2 py-2 border-b text-left w-28">Quota SN</th>
                        {!editingSpeciesId && <th className="px-2 py-2 border-b w-10" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y bg-white">
                      {spRows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/50">
                          <td className="px-2 py-1.5 text-center text-slate-400 font-mono">{rIdx + 1}</td>
                          <td className="px-1.5 py-1.5">
                            <Input
                              value={row.scientificName}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, scientificName: e.target.value } : x))
                                )
                              }
                              placeholder="Ex: Psittacus erithacus"
                              className="h-8 text-xs italic"
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <Input
                              value={row.commonNameFr}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, commonNameFr: e.target.value } : x))
                                )
                              }
                              placeholder="Ex: Perroquet gris"
                              className="h-8 text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={row.kingdom}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, kingdom: e.target.value } : x))
                                )
                              }
                              className="w-full h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                            >
                              <option value="FAUNA">Faune</option>
                              <option value="FLORA">Flore</option>
                            </select>
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={row.appendix}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, appendix: e.target.value } : x))
                                )
                              }
                              className="w-full h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                            >
                              <option value="I">Annexe I</option>
                              <option value="II">Annexe II</option>
                              <option value="III">Annexe III</option>
                            </select>
                          </td>
                          <td className="px-1.5 py-1.5">
                            <Input
                              value={row.taxonomicGroup}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, taxonomicGroup: e.target.value } : x))
                                )
                              }
                              placeholder="Aves, Fabaceae..."
                              className="h-8 text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <Input
                              type="number"
                              min="0"
                              value={row.senegalQuotaAnnual}
                              onChange={(e) =>
                                setSpRows((prev) =>
                                  prev.map((x, i) => (i === rIdx ? { ...x, senegalQuotaAnnual: e.target.value } : x))
                                )
                              }
                              placeholder="Optionnel"
                              className="h-8 text-xs"
                            />
                          </td>
                          {!editingSpeciesId && (
                            <td className="px-1 py-1.5 text-center">
                              {spRows.length > 1 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setSpRows((prev) => prev.filter((_, i) => i !== rIdx))}
                                  className="h-7 w-7 p-0 text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-2 pt-2 border-t sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    {!editingSpeciesId && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSpRows((prev) => [...prev, emptySpeciesRow()])}
                          className="h-8 text-xs whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" />
                          + 1 ligne
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setSpRows((prev) => [
                              ...prev,
                              emptySpeciesRow(),
                              emptySpeciesRow(),
                              emptySpeciesRow(),
                              emptySpeciesRow(),
                              emptySpeciesRow(),
                            ])
                          }
                          className="h-8 text-xs whitespace-nowrap"
                        >
                          + 5 lignes
                        </Button>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setSpeciesModalOpen(false)}
                      className="whitespace-nowrap"
                    >
                      Annuler
                    </Button>
                    <Button
                      type="submit"
                      disabled={spSaving}
                      className="bg-black hover:bg-slate-800 text-white whitespace-nowrap"
                    >
                      <Save className="w-4 h-4 mr-1.5" />
                      {spSaving
                        ? 'Enregistrement...'
                        : editingSpeciesId
                          ? 'Mettre à jour'
                          : 'Enregistrer'}
                    </Button>
                  </div>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>
        {/* TYPES DYNAMIQUES DE DEMANDEURS (LISTE DÉROULANTE D'INSCRIPTION) */}
        <TabsContent value="applicant-types" className="space-y-3 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="text-sm sm:text-base">Types de demandeurs (inscription e-CITES)</CardTitle>
                <CardDescription>
                  Gérez dynamiquement la liste déroulante affichée lors de la création d&apos;un compte demandeur sur le portail (Individuel, Aucun, Société, ONG, etc.).
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingTypeId(null);
                  setTypeForm({
                    label: '',
                    code: '',
                    organizationFieldMode: 'DISABLED',
                    organizationLabel: '',
                    extraFieldMode: 'NONE',
                    extraFieldLabel: '',
                    sortOrder: String(applicantTypes.length + 1),
                  });
                  setTypeModalOpen(true);
                }}
                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Ajouter
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto border-t bg-white">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left w-14">Ordre</th>
                      <th className="px-3 py-2 text-left">Libellé affiché</th>
                      <th className="px-3 py-2 text-center">Champ Organisation (clic direct)</th>
                      <th className="px-3 py-2 text-left">Info supplémentaire</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {applicantTypes.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Aucun type de demandeur configuré.
                        </td>
                      </tr>
                    ) : (
                      applicantTypes.map((t: any) => {
                        const currentOrgMode: 'DISABLED' | 'OPTIONAL' | 'REQUIRED' =
                          t.organizationFieldMode || (t.requiresOrganization ? 'REQUIRED' : 'DISABLED');
                        const busy = togglingTypeId === t.id;
                        return (
                          <tr key={t.id} className="hover:bg-slate-50/80">
                            <td className="px-3 py-2 tabular-nums text-slate-500">{t.sortOrder}</td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{t.label}</div>
                              <div className="font-mono text-[10px] text-slate-400">{t.code}</div>
                            </td>
                            <td className="px-3 py-2 text-center">
                              <div
                                role="radiogroup"
                                aria-label={`Champ organisation pour ${t.label}`}
                                className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 gap-0.5"
                              >
                                {(
                                  [
                                    { value: 'DISABLED', label: 'Grisé' },
                                    { value: 'OPTIONAL', label: 'Opt.' },
                                    { value: 'REQUIRED', label: 'Oblig.' },
                                  ] as const
                                ).map((opt) => {
                                  const active = currentOrgMode === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      role="radio"
                                      aria-checked={active}
                                      disabled={busy}
                                      onClick={() => {
                                        if (!active) void handleQuickOrgModeChange(t, opt.value);
                                      }}
                                      className={`px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                                        active
                                          ? opt.value === 'REQUIRED'
                                            ? 'bg-teal-700 text-white shadow-sm'
                                            : opt.value === 'OPTIONAL'
                                              ? 'bg-blue-600 text-white shadow-sm'
                                              : 'bg-slate-700 text-white shadow-sm'
                                          : 'text-slate-600 hover:bg-white'
                                      } disabled:opacity-50`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-xs text-slate-600">
                              {t.extraFieldMode && t.extraFieldMode !== 'NONE' && t.extraFieldLabel ? (
                                <span>
                                  {t.extraFieldLabel}{' '}
                                  <Badge variant="outline" className="ml-1 text-[10px] px-1 py-0">
                                    {t.extraFieldMode === 'REQUIRED' ? 'Oblig.' : 'Opt.'}
                                  </Badge>
                                </span>
                              ) : (
                                <span className="text-slate-400">Aucune</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingTypeId(t.id);
                                  setTypeForm({
                                    label: t.label || '',
                                    code: t.code || '',
                                    organizationFieldMode: currentOrgMode,
                                    organizationLabel: t.organizationLabel || '',
                                    extraFieldMode: t.extraFieldMode || 'NONE',
                                    extraFieldLabel: t.extraFieldLabel || '',
                                    sortOrder: String(t.sortOrder ?? 10),
                                  });
                                  setTypeModalOpen(true);
                                }}
                                className="text-slate-600 hover:bg-slate-100"
                              >
                                <Edit className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget({ kind: 'applicantType', id: t.id, label: t.label })}
                                className="text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={typeModalOpen} onOpenChange={setTypeModalOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  {editingTypeId ? 'Modifier le type de demandeur' : 'Ajouter un type de demandeur'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Définissez dynamiquement quels champs sont grisés, optionnels ou obligatoires à l&apos;inscription.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveApplicantType} className="space-y-4">
                <div className="space-y-1">
                  <Label>Libellé affiché *</Label>
                  <Input
                    required
                    value={typeForm.label}
                    onChange={(e) => setTypeForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="Ex: ONG Environnementale, Coopérative..."
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Code (optionnel)</Label>
                    <Input
                      disabled={Boolean(editingTypeId)}
                      value={typeForm.code}
                      onChange={(e) => setTypeForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      placeholder="Auto-généré"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Ordre d&apos;affichage</Label>
                    <Input
                      type="number"
                      min="0"
                      value={typeForm.sortOrder}
                      onChange={(e) => setTypeForm((p) => ({ ...p, sortOrder: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <Label className="text-xs font-semibold text-slate-800">Champ Organisation / Société</Label>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {(
                      [
                        { value: 'DISABLED', label: 'Grisé (non applicable)' },
                        { value: 'OPTIONAL', label: 'Optionnel' },
                        { value: 'REQUIRED', label: 'Obligatoire' },
                      ] as const
                    ).map((opt) => (
                      <label key={opt.value} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="org-field-mode"
                          checked={typeForm.organizationFieldMode === opt.value}
                          onChange={() => setTypeForm((p) => ({ ...p, organizationFieldMode: opt.value }))}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                  {typeForm.organizationFieldMode !== 'DISABLED' && (
                    <Input
                      value={typeForm.organizationLabel}
                      onChange={(e) => setTypeForm((p) => ({ ...p, organizationLabel: e.target.value }))}
                      placeholder="Libellé personnalisé (défaut : Nom de l'organisation / Société)"
                      className="bg-white text-xs h-8"
                    />
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <Label className="text-xs font-semibold text-slate-800">Information supplémentaire (optionnel)</Label>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {(
                      [
                        { value: 'NONE', label: 'Aucune' },
                        { value: 'OPTIONAL', label: 'Optionnelle' },
                        { value: 'REQUIRED', label: 'Obligatoire' },
                      ] as const
                    ).map((opt) => (
                      <label key={opt.value} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="extra-field-mode"
                          checked={typeForm.extraFieldMode === opt.value}
                          onChange={() => setTypeForm((p) => ({ ...p, extraFieldMode: opt.value }))}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                  {typeForm.extraFieldMode !== 'NONE' && (
                    <Input
                      required
                      value={typeForm.extraFieldLabel}
                      onChange={(e) => setTypeForm((p) => ({ ...p, extraFieldLabel: e.target.value }))}
                      placeholder="Ex: N° NINEA / RCCM, N° permis de chasse..."
                      className="bg-white text-xs h-8"
                    />
                  )}
                </div>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setTypeModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={typeSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                    <Save className="w-4 h-4 mr-1.5" />
                    {editingTypeId ? 'Mettre à jour' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* ORGANE DE GESTION CITES (CASE 6) & API SPECIES+ */}
        <TabsContent value="authority" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">
                  Paramètres officiels de l&apos;Organe de gestion CITES (Case 6 et PDF)
                </CardTitle>
                <CardDescription>
                  Toutes ces informations sont stockées dynamiquement en base et imprimées automatiquement en Case 6 et Case 13 des permis officiels PDF.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={authorityEditUnlocked ? 'default' : 'outline'}
                size="sm"
                onClick={() => setAuthorityEditUnlocked((v) => !v)}
                title={authorityEditUnlocked ? 'Verrouiller les paramètres' : 'Activer la modification'}
                className={
                  authorityEditUnlocked
                    ? 'bg-teal-800 hover:bg-teal-900 text-white shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                    : 'text-slate-600 hover:text-slate-900 shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                }
              >
                {authorityEditUnlocked ? <Lock className="w-3.5 h-3.5 mr-1" /> : <Pencil className="w-3.5 h-3.5 mr-1" />}
                {authorityEditUnlocked ? 'Verrouiller' : 'Modifier'}
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveSettings} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>République / État *</Label>
                  <Input
                    required
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.republicName}
                    onChange={(e) => setCfgForm((p) => ({ ...p, republicName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Ministère de tutelle *</Label>
                  <Input
                    required
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.ministryName}
                    onChange={(e) => setCfgForm((p) => ({ ...p, ministryName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Nom complet de l&apos;Organe de gestion (Case 13) *</Label>
                  <Input
                    required
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.authorityName}
                    onChange={(e) => setCfgForm((p) => ({ ...p, authorityName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Libellé court (Case 6) *</Label>
                  <Input
                    required
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.shortAuthorityName}
                    onChange={(e) => setCfgForm((p) => ({ ...p, shortAuthorityName: e.target.value }))}
                  />
                </div>
                <div className="md:col-span-2 space-y-1">
                  <Label>Adresse officielle *</Label>
                  <Input
                    required
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.address}
                    onChange={(e) => setCfgForm((p) => ({ ...p, address: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Téléphone</Label>
                  <InternationalPhoneInput
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.phone}
                    onChange={(val) => setCfgForm((p) => ({ ...p, phone: val }))}
                    defaultCountry="Sénégal"
                    placeholder="33 831 01 01"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Site Web officiel</Label>
                  <Input
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.website}
                    onChange={(e) => setCfgForm((p) => ({ ...p, website: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>Code ISO pays</Label>
                    <Input
                      disabled={!authorityEditUnlocked}
                      value={cfgForm.countryCode}
                      onChange={(e) => setCfgForm((p) => ({ ...p, countryCode: e.target.value.toUpperCase() }))}
                      maxLength={4}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Lieu délivrance par défaut</Label>
                    <Input
                      disabled={!authorityEditUnlocked}
                      value={cfgForm.defaultIssuePlace}
                      onChange={(e) => setCfgForm((p) => ({ ...p, defaultIssuePlace: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Limite de mots - Informations complémentaires (demandeur)</Label>
                  <Input
                    type="number"
                    min={10}
                    max={2000}
                    disabled={!authorityEditUnlocked}
                    value={cfgForm.applicantNotesMaxWords}
                    onChange={(e) => setCfgForm((p) => ({ ...p, applicantNotesMaxWords: e.target.value }))}
                    placeholder="100"
                  />
                  <p className="text-[11px] text-slate-500">
                    Nombre maximal de mots autorisés dans le champ « Informations complémentaires » à l&apos;Étape 4 (10 à 2000 mots).
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5">
                      <span>Jeton API Species+ / CITES (optionnel)</span>
                      {authoritySettings?.hasSpeciesPlusToken && (
                        <Badge className="bg-emerald-700 text-[10px]">
                          Configuré {authoritySettings.speciesPlusTokenMasked ? `(${authoritySettings.speciesPlusTokenMasked})` : ''}
                        </Badge>
                      )}
                    </Label>
                    {/* Le bouton Tester la clé reste toujours actif même lorsque les champs sont verrouillés */}
                    {authoritySettings?.hasSpeciesPlusToken && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={testingToken}
                        onClick={handleTestSpeciesPlusToken}
                        className="h-7 px-2.5 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        {testingToken ? 'Test...' : 'Tester la clé'}
                      </Button>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      type={showApiToken ? 'text' : 'password'}
                      disabled={!authorityEditUnlocked}
                      value={cfgForm.speciesPlusApiToken}
                      onChange={(e) => setCfgForm((p) => ({ ...p, speciesPlusApiToken: e.target.value }))}
                      placeholder={
                        authoritySettings?.hasSpeciesPlusToken
                          ? 'Coller une nouvelle clé pour remplacer, ou laisser vide'
                          : 'Clé gratuite api.speciesplus.net'
                      }
                      className="pr-10"
                    />
                    <button
                      type="button"
                      disabled={!authorityEditUnlocked}
                      onClick={() => setShowApiToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 disabled:opacity-40 p-1"
                      title={showApiToken ? 'Masquer' : 'Afficher'}
                    >
                      {showApiToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {authoritySettings?.hasSpeciesPlusToken && (
                    <p className="text-[11px] text-slate-500">
                      Clé active enregistrée en sécurité (jamais réaffichée en clair) :{' '}
                      <code className="font-mono text-slate-700">{authoritySettings.speciesPlusTokenMasked}</code>.
                    </p>
                  )}
                </div>
                {authorityEditUnlocked && (
                  <div className="md:col-span-2 flex justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setAuthorityEditUnlocked(false);
                        setCfgForm((p) => ({ ...p, speciesPlusApiToken: '' }));
                      }}
                    >
                      Annuler
                    </Button>
                    <Button type="submit" disabled={cfgSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                      <Save className="w-4 h-4 mr-1.5" />
                      {cfgSaving ? 'Enregistrement...' : 'Enregistrer les paramètres'}
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TYPES DYNAMIQUES DE DEMANDES / PERMIS CITES */}
        <TabsContent value="permit-types" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">Types de demandes et permis CITES (Case 1)</CardTitle>
                <CardDescription>
                  Gérez dynamiquement les types proposés dans le formulaire, leur préfixe de numérotation (SN-AAAA-PRÉFIXE-NNNNN) et leur validité maximale (Case 2).
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingPermitTypeId(null);
                  setPermitTypeForm({
                    label: '',
                    enLabel: '',
                    code: '',
                    prefix: '',
                    maxMonths: '6',
                    sortOrder: String(permitTypes.length + 1),
                    isActive: true,
                  });
                  setPermitTypeModalOpen(true);
                }}
                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Ajouter
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto border-t bg-white">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left w-16">Ordre</th>
                      <th className="px-3 py-2 text-left">Code</th>
                      <th className="px-3 py-2 text-left">Libellé (FR / EN)</th>
                      <th className="px-3 py-2 text-center">Préfixe N°</th>
                      <th className="px-3 py-2 text-center">Validité max</th>
                      <th className="px-3 py-2 text-center">Statut</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {permitTypes.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          Aucun type de permis configuré.
                        </td>
                      </tr>
                    ) : (
                      permitTypes.map((pt: any) => (
                        <tr key={pt.id} className="hover:bg-slate-50/80">
                          <td className="px-3 py-2 tabular-nums text-slate-500">{pt.sortOrder}</td>
                          <td className="px-3 py-2 font-mono text-xs font-semibold">{pt.code}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{pt.label}</div>
                            {pt.enLabel && <div className="text-[11px] text-slate-500">{pt.enLabel}</div>}
                          </td>
                          <td className="px-3 py-2 text-center font-mono text-xs">{pt.prefix}</td>
                          <td className="px-3 py-2 text-center tabular-nums">{pt.maxMonths} mois</td>
                          <td className="px-3 py-2 text-center">
                            <Badge variant="outline" className={pt.isActive ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'text-slate-500'}>
                              {pt.isActive ? 'Actif' : 'Inactif'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingPermitTypeId(pt.id);
                                setPermitTypeForm({
                                  label: pt.label || '',
                                  enLabel: pt.enLabel || '',
                                  code: pt.code || '',
                                  prefix: pt.prefix || '',
                                  maxMonths: String(pt.maxMonths ?? 6),
                                  sortOrder: String(pt.sortOrder ?? 10),
                                  isActive: pt.isActive !== false,
                                });
                                setPermitTypeModalOpen(true);
                              }}
                              className="text-slate-600 hover:bg-slate-100"
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget({ kind: 'permitType', id: pt.id, label: pt.label })}
                              className="text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={permitTypeModalOpen} onOpenChange={setPermitTypeModalOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {editingPermitTypeId ? 'Modifier le type de permis' : 'Ajouter un type de permis CITES'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Disponible immédiatement dans le formulaire de demande et les filtres de recherche.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSavePermitType} className="space-y-3">
                <div className="space-y-1">
                  <Label>Libellé français *</Label>
                  <Input
                    required
                    value={permitTypeForm.label}
                    onChange={(e) => setPermitTypeForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="Ex: Certificat pré-Convention"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Libellé anglais (optionnel)</Label>
                  <Input
                    value={permitTypeForm.enLabel}
                    onChange={(e) => setPermitTypeForm((p) => ({ ...p, enLabel: e.target.value }))}
                    placeholder="Ex: Pre-Convention Certificate"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Code (optionnel)</Label>
                    <Input
                      disabled={Boolean(editingPermitTypeId)}
                      value={permitTypeForm.code}
                      onChange={(e) => setPermitTypeForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      placeholder="Auto-généré"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Préfixe N° (2-4 car.) *</Label>
                    <Input
                      required
                      minLength={2}
                      maxLength={4}
                      value={permitTypeForm.prefix}
                      onChange={(e) => setPermitTypeForm((p) => ({ ...p, prefix: e.target.value.toUpperCase() }))}
                      placeholder="Ex: PRC"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Validité max (mois) *</Label>
                    <Input
                      type="number"
                      min="1"
                      max="60"
                      required
                      value={permitTypeForm.maxMonths}
                      onChange={(e) => setPermitTypeForm((p) => ({ ...p, maxMonths: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Ordre</Label>
                    <Input
                      type="number"
                      min="0"
                      value={permitTypeForm.sortOrder}
                      onChange={(e) => setPermitTypeForm((p) => ({ ...p, sortOrder: e.target.value }))}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={permitTypeForm.isActive}
                    onChange={(e) => setPermitTypeForm((p) => ({ ...p, isActive: e.target.checked }))}
                    className="rounded border-slate-300"
                  />
                  <span>Actif (proposé dans les nouvelles demandes)</span>
                </label>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setPermitTypeModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={permitTypeSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                    <Save className="w-4 h-4 mr-1.5" />
                    {editingPermitTypeId ? 'Mettre à jour' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* RUBRIQUES DYNAMIQUES D'ALERTES FRAUDE & DOCUMENTS FALSIFIÉS */}
        <TabsContent value="alert-categories" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">Rubriques d&apos;alertes CITES (fraude, faux documents)</CardTitle>
                <CardDescription>
                  Définissez librement les motifs de signalement disponibles dans l&apos;onglet Alertes pour les agents et demandeurs.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingAlertCatId(null);
                  setAlertCatForm({
                    label: '',
                    code: '',
                    severity: 'HIGH',
                    description: '',
                    sortOrder: String(alertCategories.length + 1),
                    isActive: true,
                  });
                  setAlertCatModalOpen(true);
                }}
                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Ajouter
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto border-t bg-white">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left w-16">Ordre</th>
                      <th className="px-3 py-2 text-left">Code</th>
                      <th className="px-3 py-2 text-left">Rubrique et description</th>
                      <th className="px-3 py-2 text-center">Gravité défaut</th>
                      <th className="px-3 py-2 text-center">Statut</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {alertCategories.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          Aucune rubrique d&apos;alerte configurée.
                        </td>
                      </tr>
                    ) : (
                      alertCategories.map((ac: any) => (
                        <tr key={ac.id} className="hover:bg-slate-50/80">
                          <td className="px-3 py-2 tabular-nums text-slate-500">{ac.sortOrder}</td>
                          <td className="px-3 py-2 font-mono text-xs font-semibold">{ac.code}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{ac.label}</div>
                            {ac.description && <div className="text-[11px] text-slate-500">{ac.description}</div>}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <Badge variant="outline" className="text-[10px]">
                              {ac.severity === 'CRITICAL'
                                ? 'Critique'
                                : ac.severity === 'HIGH'
                                  ? 'Élevée'
                                  : ac.severity === 'MEDIUM'
                                    ? 'Moyenne'
                                    : 'Faible'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-center">
                            <Badge variant="outline" className={ac.isActive ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'text-slate-500'}>
                              {ac.isActive ? 'Actif' : 'Inactif'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingAlertCatId(ac.id);
                                setAlertCatForm({
                                  label: ac.label || '',
                                  code: ac.code || '',
                                  severity: ac.severity || 'HIGH',
                                  description: ac.description || '',
                                  sortOrder: String(ac.sortOrder ?? 10),
                                  isActive: ac.isActive !== false,
                                });
                                setAlertCatModalOpen(true);
                              }}
                              className="text-slate-600 hover:bg-slate-100"
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget({ kind: 'alertCategory', id: ac.id, label: ac.label })}
                              className="text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={alertCatModalOpen} onOpenChange={setAlertCatModalOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {editingAlertCatId ? "Modifier la rubrique d'alerte" : "Ajouter une rubrique d'alerte CITES"}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Ex : Document falsifié, produit frauduleux, usurpation de signataire, etc.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveAlertCategory} className="space-y-3">
                <div className="space-y-1">
                  <Label>Libellé *</Label>
                  <Input
                    required
                    value={alertCatForm.label}
                    onChange={(e) => setAlertCatForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="Ex: Faux cachet officiel"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Code (optionnel)</Label>
                    <Input
                      disabled={Boolean(editingAlertCatId)}
                      value={alertCatForm.code}
                      onChange={(e) => setAlertCatForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      placeholder="Auto-généré"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Gravité par défaut</Label>
                    <select
                      value={alertCatForm.severity}
                      onChange={(e) => setAlertCatForm((p) => ({ ...p, severity: e.target.value }))}
                      className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="LOW">Faible</option>
                      <option value="MEDIUM">Moyenne</option>
                      <option value="HIGH">Élevée</option>
                      <option value="CRITICAL">Critique</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Description (optionnel)</Label>
                  <Input
                    value={alertCatForm.description}
                    onChange={(e) => setAlertCatForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Précision utile pour les agents..."
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 items-end">
                  <div className="space-y-1">
                    <Label>Ordre</Label>
                    <Input
                      type="number"
                      min="0"
                      value={alertCatForm.sortOrder}
                      onChange={(e) => setAlertCatForm((p) => ({ ...p, sortOrder: e.target.value }))}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm cursor-pointer pb-2">
                    <input
                      type="checkbox"
                      checked={alertCatForm.isActive}
                      onChange={(e) => setAlertCatForm((p) => ({ ...p, isActive: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    <span>Active</span>
                  </label>
                </div>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setAlertCatModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={alertCatSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                    <Save className="w-4 h-4 mr-1.5" />
                    {editingAlertCatId ? 'Mettre à jour' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>
        {/* CODES DE BUT DE TRANSACTION DYNAMIQUES (CASE 5a) */}
        <TabsContent value="purpose-codes" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">Buts de la transaction CITES (Case 5a)</CardTitle>
                <CardDescription>
                  Gérez dynamiquement les codes officiels proposés dans la liste déroulante « Case 5a » du formulaire de demande.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingPurposeId(null);
                  setPurposeForm({ code: '', label: '', enLabel: '', sortOrder: String(purposeCodes.length + 1), isActive: true });
                  setPurposeModalOpen(true);
                }}
                className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Ajouter
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto border-t bg-white">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left w-14">Ordre</th>
                      <th className="px-3 py-2 text-left w-20">Code</th>
                      <th className="px-3 py-2 text-left">Libellé (FR / EN)</th>
                      <th className="px-3 py-2 text-center">Statut</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {purposeCodes.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Aucun but de transaction configuré.
                        </td>
                      </tr>
                    ) : (
                      purposeCodes.map((pc: any) => (
                        <tr key={pc.id} className="hover:bg-slate-50/80">
                          <td className="px-3 py-2 tabular-nums text-slate-500">{pc.sortOrder}</td>
                          <td className="px-3 py-2 font-mono text-xs font-bold text-teal-800">{pc.code}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{pc.label}</div>
                            {pc.enLabel && <div className="text-[11px] text-slate-500">{pc.enLabel}</div>}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <Badge variant="outline" className={pc.isActive ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'text-slate-500'}>
                              {pc.isActive ? 'Actif' : 'Inactif'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingPurposeId(pc.id);
                                setPurposeForm({
                                  code: pc.code || '',
                                  label: pc.label || '',
                                  enLabel: pc.enLabel || '',
                                  sortOrder: String(pc.sortOrder ?? 10),
                                  isActive: pc.isActive !== false,
                                });
                                setPurposeModalOpen(true);
                              }}
                              className="text-slate-600 hover:bg-slate-100"
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget({ kind: 'purposeCode', id: pc.id, label: `${pc.code} - ${pc.label}` })}
                              className="text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={purposeModalOpen} onOpenChange={setPurposeModalOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {editingPurposeId ? 'Modifier le but de transaction' : 'Ajouter un but de transaction (Case 5a)'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Ex : T - Commercial, H - Trophées de chasse, S - Buts scientifiques...
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSavePurposeCode} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Code *</Label>
                    <Input
                      required
                      disabled={Boolean(editingPurposeId)}
                      maxLength={16}
                      value={purposeForm.code}
                      onChange={(e) => setPurposeForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      placeholder="Ex: T"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Ordre</Label>
                    <Input
                      type="number"
                      min="0"
                      value={purposeForm.sortOrder}
                      onChange={(e) => setPurposeForm((p) => ({ ...p, sortOrder: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Libellé français *</Label>
                  <Input
                    required
                    value={purposeForm.label}
                    onChange={(e) => setPurposeForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="Ex: Recherche scientifique"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Libellé anglais (optionnel)</Label>
                  <Input
                    value={purposeForm.enLabel}
                    onChange={(e) => setPurposeForm((p) => ({ ...p, enLabel: e.target.value }))}
                    placeholder="Ex: Scientific"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={purposeForm.isActive}
                    onChange={(e) => setPurposeForm((p) => ({ ...p, isActive: e.target.checked }))}
                    className="rounded border-slate-300"
                  />
                  <span>Actif (proposé dans le formulaire)</span>
                </label>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setPurposeModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={purposeSaving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                    <Save className="w-4 h-4 mr-1.5" />
                    {editingPurposeId ? 'Mettre à jour' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="reference-lists" className="mt-4">
          <CitesReferenceItemsManager items={referenceItems} onRefresh={onRefresh} />
        </TabsContent>

        <TabsContent value="qr-link" className="mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-teal-700 shrink-0" />
                  Lien dynamique de vérification QR Code
                </CardTitle>
                <CardDescription>
                  URL cible encodée dans le QR Code des permis et certificats e-CITES. Si la direction change de domaine ou pointe vers un autre portail officiel, modifiez simplement ce lien.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={qrEditUnlocked ? 'default' : 'outline'}
                size="sm"
                onClick={() => setQrEditUnlocked((v) => !v)}
                className={
                  qrEditUnlocked
                    ? 'bg-teal-800 hover:bg-teal-900 text-white shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100 shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                }
              >
                {qrEditUnlocked ? <Lock className="w-3.5 h-3.5 mr-1" /> : <Pencil className="w-3.5 h-3.5 mr-1" />}
                {qrEditUnlocked ? 'Verrouiller' : 'Modifier'}
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveSettings} className="space-y-3">
                <div className="space-y-1.5 max-w-2xl">
                  <Label>URL de base de vérification QR Code *</Label>
                  <Input
                    required
                    disabled={!qrEditUnlocked}
                    value={cfgForm.qrVerifyBaseUrl}
                    onChange={(e) => setCfgForm((p) => ({ ...p, qrVerifyBaseUrl: e.target.value }))}
                    placeholder="https://syscodi.org/verify/cites"
                    className="bg-white"
                  />
                  <p className="text-[11px] text-slate-500">
                    Aperçu généré :{' '}
                    <code className="bg-slate-100 px-1.5 py-0.5 rounded text-teal-800">
                      {(cfgForm.qrVerifyBaseUrl || 'https://syscodi.org/verify/cites').replace(/\/+$/, '')}/&#123;jeton-unique&#125;
                    </code>
                  </p>
                  {cfgForm.qrVerifyBaseUrl &&
                    !/^https:\/\/([a-z0-9-]+\.)?syscodi\.org(\/|$)/i.test(cfgForm.qrVerifyBaseUrl.trim()) && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950 flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 flex-1">
                          <strong>Attention :</strong> ce lien pointe vers un domaine externe. Le scan du QR Code n&apos;affichera le PDF officiel que si ce domaine redirige <code>/verify/cites/*</code> vers <code>https://syscodi.org/verify/cites/*</code>.
                        </span>
                        {qrEditUnlocked && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setCfgForm((p) => ({ ...p, qrVerifyBaseUrl: 'https://syscodi.org/verify/cites' }))
                            }
                            className="h-7 px-2 text-[11px] bg-white border-amber-400 text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                          >
                            Utiliser syscodi.org
                          </Button>
                        )}
                      </div>
                    )}
                </div>
                <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-3 text-xs text-teal-950 space-y-1">
                  <p className="font-semibold">Informations affichées en temps réel au scan :</p>
                  <ul className="list-disc pl-5 space-y-0.5">
                    <li>Expéditeur (Case 4) et destinataire (Case 3 / 3a)</li>
                    <li>Espèce(s) concernée(s) - appellation déclarée tant que la DEFCCS n&apos;a pas qualifié, puis nom scientifique / commun / Annexe dès identification</li>
                    <li>Statut actuel actualisé automatiquement (Soumise, En instruction, Délivré et Signé, Visé en Case 14, Annulé ou Expiré)</li>
                  </ul>
                </div>
                {qrEditUnlocked && (
                  <div className="flex justify-end pt-1">
                    <Button
                      type="submit"
                      disabled={cfgSaving}
                      className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                    >
                      <Save className="w-4 h-4 mr-1.5" />
                      {cfgSaving ? 'Enregistrement...' : 'Enregistrer le lien QR'}
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="branding" className="mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-teal-700 shrink-0" />
                  Logo et Apparence du Portail e-CITES
                </CardTitle>
                <CardDescription>
                  Personnalisez le logo affiché sur l&apos;écran de connexion et la barre e-CITES. Par défaut, le logo adopte la taille exacte du globe (56 × 56 px) et reste réglable avec aperçu en direct.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant={logoPreviewOpen ? 'default' : 'outline'}
                size="sm"
                onClick={() => setLogoPreviewOpen((v) => !v)}
                className={
                  logoPreviewOpen
                    ? 'bg-teal-800 hover:bg-teal-900 text-white shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100 shrink-0 h-8 px-2.5 text-xs whitespace-nowrap'
                }
              >
                <Eye className="w-3.5 h-3.5 mr-1" />
                {logoPreviewOpen ? 'Masquer aperçu' : 'Mode aperçu'}
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveBranding} className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                    <div className="space-y-2">
                      <Label className="text-xs sm:text-sm font-semibold">Image du logo (PNG, SVG, JPG, WEBP)</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-950 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0">
                          <Upload className="w-3.5 h-3.5 shrink-0" />
                          <span>Choisir un logo</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={(e) => {
                              handleLogoFileChange(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {portalLogoDraft && !portalLogoCleared && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPortalLogoDraft(null);
                              setPortalLogoCleared(true);
                            }}
                            className="h-9 text-xs text-slate-700 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                            Globe par défaut
                          </Button>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Astuce : privilégiez un fichier PNG ou SVG à fond transparent pour un rendu net sur l&apos;en-tête vert DEFCCS.
                      </p>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-200">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-xs sm:text-sm font-semibold">
                          Taille d&apos;affichage ({portalLogoSizeDraft} × {portalLogoSizeDraft} px)
                        </Label>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setPortalLogoSizeDraft(56)}
                          className="h-7 px-2 text-[11px] text-teal-800 hover:bg-teal-50 whitespace-nowrap"
                        >
                          Taille globe (56 px)
                        </Button>
                      </div>
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          min={36}
                          max={120}
                          step={2}
                          value={portalLogoSizeDraft}
                          onChange={(e) => setPortalLogoSizeDraft(Number(e.target.value))}
                          className="flex-1 accent-teal-800 cursor-pointer"
                        />
                        <Input
                          type="number"
                          min={36}
                          max={120}
                          value={portalLogoSizeDraft}
                          onChange={(e) =>
                            setPortalLogoSizeDraft(Math.max(36, Math.min(120, Number(e.target.value) || 56)))
                          }
                          className="w-20 h-8 text-xs text-center tabular-nums bg-white"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Résolution de référence : 56 px (identique au globe par défaut). Réglable de 36 px à 120 px.
                      </p>
                    </div>
                  </div>

                  {logoPreviewOpen && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                        Aperçu en direct (Page d&apos;accueil e-CITES)
                      </p>
                      <div className="rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-gradient-to-br from-teal-950 via-teal-900 to-emerald-950">
                        <div className="h-1.5 w-full flex">
                          <div className="flex-1 bg-[#00853F]" />
                          <div className="flex-1 bg-[#FDEF42]" />
                          <div className="flex-1 bg-[#E31B23]" />
                        </div>
                        <div className="p-6 text-center text-white space-y-2">
                          <div
                            className="inline-flex items-center justify-center rounded-2xl bg-white/10 border border-white/20 shadow-lg overflow-hidden mx-auto transition-all"
                            style={{ width: `${portalLogoSizeDraft}px`, height: `${portalLogoSizeDraft}px` }}
                          >
                            {portalLogoDraft && !portalLogoCleared ? (
                              <img
                                src={portalLogoDraft}
                                alt="Aperçu logo"
                                className="w-full h-full object-contain p-1"
                              />
                            ) : (
                              <Globe
                                className="text-emerald-300"
                                style={{
                                  width: `${Math.round(portalLogoSizeDraft * 0.57)}px`,
                                  height: `${Math.round(portalLogoSizeDraft * 0.57)}px`,
                                }}
                              />
                            )}
                          </div>
                          <p className="text-[10px] uppercase tracking-widest text-teal-200 font-semibold">
                            République du Sénégal - DEFCCS
                          </p>
                          <p className="text-lg font-bold tracking-tight">Portail e-CITES Sénégal</p>
                        </div>
                        <div className="bg-teal-950/60 border-t border-white/10 px-4 py-2 flex items-center justify-between text-[11px] text-teal-200">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded bg-teal-700/90 px-1.5 py-0.5 text-[10px] text-white font-medium">
                              {portalLogoDraft && !portalLogoCleared ? (
                                <img src={portalLogoDraft} alt="" className="w-3 h-3 object-contain rounded-xs" />
                              ) : (
                                <Globe className="w-3 h-3" />
                              )}
                              e-CITES
                            </span>
                            <span>Aperçu badge barre supérieure</span>
                          </span>
                          <span className="tabular-nums">{portalLogoSizeDraft} × {portalLogoSizeDraft} px</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <Button
                    type="submit"
                    disabled={brandingSaving}
                    className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                  >
                    <Save className="w-4 h-4 mr-1.5" />
                    {brandingSaving ? 'Enregistrement...' : 'Enregistrer le logo'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Section dédiée : Modèles dynamiques d'animation OTP (Inscription & Mot de passe oublié) */}
          <Card className="mt-4">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm sm:text-base flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                Modèles d&apos;animation - Vérification par e-mail (OTP)
              </CardTitle>
              <CardDescription>
                Choisissez l&apos;animation affichée lors de la vérification du code à 6 chiffres (création de compte demandeur et récupération de mot de passe).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveBranding} className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  <div className="space-y-2.5">
                    {CITES_OTP_ANIMATION_STYLES.map((preset) => {
                      const selected = otpAnimStyleDraft === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setOtpAnimStyleDraft(preset.id);
                            setOtpPreviewState('checking');
                          }}
                          className={`w-full text-left rounded-xl border p-3 flex items-center gap-3 transition-all ${
                            selected
                              ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700/30'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="shrink-0">
                            <CitesOtpLoader style={preset.id} size="sm" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900">{preset.label}</p>
                            <p className="text-[11px] text-slate-500">{preset.description}</p>
                          </div>
                          <span
                            className={`w-4 h-4 rounded-full border-2 shrink-0 ${
                              selected ? 'border-teal-700 bg-teal-700' : 'border-slate-300 bg-white'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                        Aperçu en direct
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'input', label: 'Saisie' },
                            { id: 'checking', label: 'Vérification' },
                            { id: 'error', label: 'Erreur' },
                            { id: 'verified', label: 'Succès' },
                          ] as const
                        ).map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => setOtpPreviewState(st.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                              otpPreviewState === st.id
                                ? 'bg-teal-800 text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-3xl border-4 border-slate-900 bg-white p-4 shadow-lg max-w-[320px] mx-auto">
                      <div className="w-16 h-1.5 rounded-full bg-slate-200 mx-auto mb-3" />
                      <CitesOtpVerificationView
                        state={otpPreviewState}
                        maskedEmail="us***@defccs.sn"
                        animationStyle={otpAnimStyleDraft}
                        errorMessage="Ce code est incorrect."
                        resendCooldownSeconds={21}
                        onBack={() => setOtpPreviewState('input')}
                        onSubmitCode={() => setOtpPreviewState('checking')}
                        onResend={() => setOtpPreviewState('input')}
                        onVerifiedAction={() => setOtpPreviewState('input')}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <Button
                    type="submit"
                    disabled={brandingSaving}
                    className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
                  >
                    <Save className="w-4 h-4 mr-1.5" />
                    {brandingSaving ? 'Enregistrement...' : "Enregistrer l'animation"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="permit-pdf" className="mt-4">
          <CitesPdfTemplateDesigner
            authoritySettings={authoritySettings}
            signatories={signatories}
            borderPosts={borderPosts}
            agentRoles={agentRoles}
            onRefresh={onRefresh}
          />
        </TabsContent>

        {/* CATALOGUE PRODUITS NORMALISÉ (HORS CITES & ARTS / DIVERS) */}
        <TabsContent value="products" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-wrap flex-row items-start justify-between gap-3 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-sm sm:text-base">
                  Catalogue produits normalisé (Hors CITES et Arts / Divers)
                </CardTitle>
                <CardDescription>
                  Référentiel distinct des espèces CITES (alimente le guichet d&apos;importation et reste exclu du rapport annuel Genève).
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingProductId(null);
                  setProductForm({
                    fluxCategory: 'HORS_CITES',
                    label: '',
                    scientificName: '',
                    defaultUnit: 'kg',
                    categoryGroup: '',
                    notes: '',
                    isActive: true,
                  });
                  setProductModalOpen(true);
                }}
                className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Ajouter un produit
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `Tous (${products.length})` },
                    { id: 'HORS_CITES', label: `Hors CITES (${products.filter((p) => p.fluxCategory === 'HORS_CITES').length})` },
                    { id: 'ARTS_DIVERS', label: `Arts et Divers (${products.filter((p) => p.fluxCategory === 'ARTS_DIVERS').length})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setProductFluxFilter(f.id)}
                    className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors whitespace-nowrap ${
                      productFluxFilter === f.id
                        ? 'bg-teal-800 text-white border-teal-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs sm:text-sm table-fixed min-w-[680px]">
                  <colgroup>
                    <col className="w-[15%]" />
                    <col className="w-[28%]" />
                    <col className="w-[18%]" />
                    <col className="w-[15%]" />
                    <col className="w-[10%]" />
                    <col className="w-[14%]" />
                  </colgroup>
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left">Flux</th>
                      <th className="px-3 py-2 text-left">Libellé produit</th>
                      <th className="px-3 py-2 text-left">Nom scientifique</th>
                      <th className="px-3 py-2 text-left">Famille</th>
                      <th className="px-3 py-2 text-center">Unité</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {products
                      .filter((p) => productFluxFilter === 'ALL' || p.fluxCategory === productFluxFilter)
                      .map((prod) => {
                        const meta = CITES_FLUX_CATEGORIES[prod.fluxCategory as 'HORS_CITES' | 'ARTS_DIVERS'];
                        return (
                          <tr key={prod.id} className={`h-[44px] hover:bg-slate-50/70 ${prod.isActive === false ? 'opacity-60' : ''}`}>
                            <td className="px-3 py-2">
                              <Badge variant="outline" className={`${meta?.badgeClass || ''} text-[10px] whitespace-nowrap`}>
                                {meta?.shortLabel || prod.fluxCategory}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-900 truncate">{prod.label}</td>
                            <td className="px-3 py-2 italic text-slate-600 truncate">{prod.scientificName || '-'}</td>
                            <td className="px-3 py-2 text-slate-600 truncate">{prod.categoryGroup || '-'}</td>
                            <td className="px-3 py-2 text-center font-mono text-xs">{prod.defaultUnit}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingProductId(prod.id);
                                  setProductForm({
                                    fluxCategory: prod.fluxCategory,
                                    label: prod.label || '',
                                    scientificName: prod.scientificName || '',
                                    defaultUnit: prod.defaultUnit || 'kg',
                                    categoryGroup: prod.categoryGroup || '',
                                    notes: prod.notes || '',
                                    isActive: prod.isActive !== false,
                                  });
                                  setProductModalOpen(true);
                                }}
                                className="h-7 w-7 p-0 text-slate-600 hover:bg-slate-100"
                              >
                                <Edit className="w-3.5 h-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget({ kind: 'product', id: prod.id, label: prod.label })}
                                className="h-7 w-7 p-0 text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    {products.filter((p) => productFluxFilter === 'ALL' || p.fluxCategory === productFluxFilter).length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                          Aucun produit enregistré pour ce filtre.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Dialog open={productModalOpen} onOpenChange={(o) => !productSaving && setProductModalOpen(o)}>
            <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl">
              <DialogHeader>
                <DialogTitle className="text-base">
                  {editingProductId ? 'Modifier le produit' : 'Ajouter un produit Hors CITES / Arts et Divers'}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Normalise la saisie des importations hors Convention CITES et leur unité de mesure par défaut.
                </DialogDescription>
              </DialogHeader>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProductSaving(true);
                  try {
                    const url = editingProductId ? `/api/cites/products/${editingProductId}` : '/api/cites/products';
                    const method = editingProductId ? 'PUT' : 'POST';
                    const res = await citesFetch(url, {
                      method,
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        fluxCategory: productForm.fluxCategory,
                        label: productForm.label.trim(),
                        scientificName: productForm.scientificName.trim() || null,
                        defaultUnit: productForm.defaultUnit,
                        categoryGroup: productForm.categoryGroup.trim() || null,
                        notes: productForm.notes.trim() || null,
                        isActive: productForm.isActive,
                      }),
                    });
                    const json = await res.json().catch(() => null);
                    if (!res.ok) {
                      toast.error(json?.message || 'Erreur lors de la sauvegarde du produit.');
                      return;
                    }
                    toast.success(editingProductId ? 'Produit mis à jour.' : 'Produit ajouté au catalogue.');
                    setProductModalOpen(false);
                    onRefresh();
                  } finally {
                    setProductSaving(false);
                  }
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Catégorie de flux *</Label>
                    <select
                      value={productForm.fluxCategory}
                      onChange={(e) => setProductForm((p) => ({ ...p, fluxCategory: e.target.value as 'HORS_CITES' | 'ARTS_DIVERS' }))}
                      className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="HORS_CITES">Hors CITES (HC)</option>
                      <option value="ARTS_DIVERS">Arts et Divers (ART)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Unité par défaut *</Label>
                    <select
                      value={productForm.defaultUnit}
                      onChange={(e) => setProductForm((p) => ({ ...p, defaultUnit: e.target.value }))}
                      className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      {CITES_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Libellé normalisé *</Label>
                  <Input
                    required
                    value={productForm.label}
                    onChange={(e) => setProductForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="Ex: Concombre de mer séché"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Nom scientifique (optionnel)</Label>
                    <Input
                      value={productForm.scientificName}
                      onChange={(e) => setProductForm((p) => ({ ...p, scientificName: e.target.value }))}
                      placeholder="Ex: Holothuria spp."
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Famille / groupe</Label>
                    <Input
                      value={productForm.categoryGroup}
                      onChange={(e) => setProductForm((p) => ({ ...p, categoryGroup: e.target.value }))}
                      placeholder="Ex: Produits marins, PFNL"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={productForm.isActive}
                    onChange={(e) => setProductForm((p) => ({ ...p, isActive: e.target.checked }))}
                  />
                  Produit actif (proposé au guichet d&apos;importation)
                </label>
                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setProductModalOpen(false)} className="whitespace-nowrap">
                    Annuler
                  </Button>
                  <Button type="submit" disabled={productSaving} className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap">
                    <Save className="w-4 h-4 mr-1.5" />
                    {productSaving ? 'Enregistrement...' : 'Enregistrer'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>
      </Tabs>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous vraiment supprimer <strong>{deleteTarget?.label}</strong> ? Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap">
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
