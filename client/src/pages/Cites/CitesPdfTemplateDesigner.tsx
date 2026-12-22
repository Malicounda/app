import { citesFetch } from '@/lib/citesFetch';
import {
  generateCitesOfficialPdf,
  type CitesPdfPermit,
  type CitesPdfVersion,
} from '@/lib/citesOfficialPdf';
import {
  CITES_PDF_SECTION_IDS,
  CITES_PDF_SECTION_META,
  DEFAULT_CITES_PDF_TEMPLATE_SENEGAL,
  PRESET_CITES_PDF_TEMPLATE_MOROCCO,
  normalizeCitesPdfTemplateConfig,
  type CitesPdfCase13Slot,
  type CitesPdfCustomLabels,
  type CitesPdfFieldAlignments,
  type CitesPdfPresetId,
  type CitesPdfSectionId,
  type CitesPdfTemplateConfig,
  type CitesPdfTextAlign,
} from '@shared/cites';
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  LayoutTemplate,
  Maximize2,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

interface CitesPdfTemplateDesignerProps {
  authoritySettings?: any | null;
  signatories?: any[];
  borderPosts?: any[];
  agentRoles?: any[];
  onRefresh: () => void;
}

const NEUTRAL_PREVIEW_FIELDS = {
  signatoryName: '',
  signatoryTitle: '',
  signatureImage: null as string | null,
  stampImage: null as string | null,
  borderPostName: '',
  endorsedByName: '',
  endorsementSignatureImage: null as string | null,
  endorsementStampImage: null as string | null,
};

const BASE_SAMPLE_PREVIEW_PERMIT: CitesPdfPermit = {
  permitNumber: 'SN-2026-REX-00001',
  requestNumber: 'DEM-CITES-2026-00001',
  verificationToken: 'DEMO-PREVIEW-SN-2026',
  status: 'ENDORSED',
  permitType: 'REEXPORT',
  otherPermitType: null,
  validUntil: '2026-12-22',
  importerName: "Nom de l'importateur",
  importerAddress: "Adresse de l'importateur",
  importerCountry: 'PAYS IMPORTATEUR',
  exporterName: "Nom de l'exportateur",
  exporterAddress: "Adresse de l'exportateur",
  exporterCountry: 'SÉNÉGAL',
  specialConditions: 'Conditions particulières CITES',
  purposeCode: 'Z',
  securityStampNumber: 'SN-TS-2026-00001',
  issuePlace: 'Dakar',
  issuedAt: '2026-06-22T10:30:00Z',
  signatoryName: null,
  signatoryTitle: null,
  documentHash: '7a9e4f12b8d0c563a91e4f082c7d6b1345e8a2c901f2b4e5a7c8d9e0f1a2b3c4',
  endorsedAt: '2026-06-28T14:15:00Z',
  endorsedByName: null,
  borderPostName: null,
  billOfLadingNumber: 'LTA-235-84920145',
  postEndorsementHash: '9c1d3e5f7a8b0c2d4e6f8a0b1c3d5e7f',
  items: [
    {
      blockLabel: 'A',
      scientificName: 'Gazella dorcas',
      commonName: 'Gazelle dorcas',
      description: 'Spécimen vivant',
      appendix: 'III',
      sourceCode: 'W',
      quantityAuthorized: 1,
      unit: 'spécimens',
      annualExportedTotal: 1,
      annualQuota: 19,
      originCountry: 'Sénégal',
      originPermitNumber: 'SN-2025-EXP-00112',
      originPermitDate: '2025-11-10',
      lastReexportCountry: '-',
      quantityEndorsed: 1,
    },
  ],
};

const ALIGNMENT_FIELDS: ReadonlyArray<{ key: keyof CitesPdfFieldAlignments; label: string }> = [
  { key: 'case2ValidUntil', label: 'Case 2 - Date de validité' },
  { key: 'case3Importer', label: 'Case 3 / 3a - Importateur' },
  { key: 'case4Exporter', label: 'Case 4 - Exportateur' },
  { key: 'case5Conditions', label: 'Case 5 - Conditions particulières' },
  { key: 'case5aPurpose', label: 'Case 5a - But de la transaction (ex: Z)' },
  { key: 'case5bStamp', label: 'Case 5b - Timbre de sécurité N°' },
  { key: 'case6Authority', label: 'Case 6 - Organe de gestion' },
  { key: 'case15Lta', label: 'Case 15 - LTA / Connaissement' },
];

const CASE13_SLOT_LABELS: Record<CitesPdfCase13Slot, string> = {
  authority: 'Autorité & Signataire',
  signature: 'Signature & Cachet',
  qr: 'QR Code',
};

/**
 * Convertit toute image (PNG, JPG, WEBP, SVG) en PNG compact compatible jsPDF client et Node.js serveur.
 * Si `alpha < 1`, applique une transparence uniforme (idéal pour un filigrane de fond).
 */
async function normalizeImageToPngDataUrl(
  file: File,
  maxDim: number,
  alpha = 1
): Promise<string> {
  if (file.size > 2_000_000) {
    throw new Error('Fichier image trop volumineux (max 2 Mo).');
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Lecture du fichier impossible.'));
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Format image non reconnu.'));
    el.src = rawUrl;
  });

  const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const w = Math.max(16, Math.round((img.width || maxDim) * ratio));
  const h = Math.max(16, Math.round((img.height || maxDim) * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexte graphique indisponible.');
  ctx.clearRect(0, 0, w, h);
  ctx.globalAlpha = Math.max(0.05, Math.min(1, alpha));
  ctx.drawImage(img, 0, 0, w, h);

  const out = canvas.toDataURL('image/png');
  if (out.length > 1_100_000) {
    return canvas.toDataURL('image/jpeg', 0.85);
  }
  return out;
}

export default function CitesPdfTemplateDesigner({
  authoritySettings,
  signatories = [],
  borderPosts = [],
  agentRoles = [],
  onRefresh,
}: CitesPdfTemplateDesignerProps) {
  const initialTemplate = useMemo(
    () => normalizeCitesPdfTemplateConfig(authoritySettings?.pdfTemplateConfig ?? null),
    [authoritySettings?.pdfTemplateConfig]
  );

  const [draft, setDraft] = useState<CitesPdfTemplateConfig>(initialTemplate);
  const [previewFields, setPreviewFields] = useState(NEUTRAL_PREVIEW_FIELDS);
  const [previewFieldsOpen, setPreviewFieldsOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<'style' | 'layout' | 'labels' | 'verso'>('style');
  const [previewVersion, setPreviewVersion] = useState<CitesPdfVersion>('latest');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [presetConfirmTarget, setPresetConfirmTarget] = useState<CitesPdfPresetId | null>(null);
  const lastBlobUrlRef = useRef<string | null>(null);

  const buildPreviewPermit = (): CitesPdfPermit => {
    const base: CitesPdfPermit = {
      ...BASE_SAMPLE_PREVIEW_PERMIT,
      issuePlace: authoritySettings?.defaultIssuePlace || 'Dakar',
      signatoryName: previewFields.signatoryName.trim() || null,
      signatoryTitle: previewFields.signatoryTitle.trim() || null,
      signatureImage: previewFields.signatureImage || null,
      stampImage: previewFields.stampImage || null,
      borderPostName: previewFields.borderPostName.trim() || null,
      endorsedByName: previewFields.endorsedByName.trim() || null,
      endorsementSignatureImage: previewFields.endorsementSignatureImage || null,
      endorsementStampImage: previewFields.endorsementStampImage || null,
    };
    if (previewVersion === 'signed') {
      return { ...base, status: 'ISSUED', endorsedAt: null };
    }
    if (previewVersion === 'endorsed') {
      return { ...base, status: 'DRAFT', permitNumber: null, endorsedAt: null, signatoryName: null };
    }
    return base;
  };

  const loadRealPlatformPreviewData = () => {
    const firstSig = signatories[0] || null;
    const defPost = borderPosts.find((bp: any) => bp.isDefault) || borderPosts[0] || null;
    const borderAgent =
      agentRoles.find((ag: any) => ag.citesRole === 'BORDER_OFFICER') || agentRoles[0] || null;
    setPreviewFields({
      signatoryName: firstSig?.fullName || '',
      signatoryTitle: firstSig?.title || '',
      signatureImage: firstSig?.signatureImageData || null,
      stampImage: firstSig?.stampImageData || null,
      borderPostName: defPost?.name || '',
      endorsedByName: borderAgent?.displayName || borderAgent?.fullName || '',
      endorsementSignatureImage: borderAgent?.signatureImageData || null,
      endorsementStampImage: borderAgent?.stampImageData || null,
    });
    toast.success('Données réelles enregistrées (signataire, poste et agent) chargées dans l’aperçu.');
  };

  useEffect(() => {
    setDraft(normalizeCitesPdfTemplateConfig(authoritySettings?.pdfTemplateConfig ?? null));
  }, [authoritySettings?.pdfTemplateConfig]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(initialTemplate),
    [draft, initialTemplate]
  );

  // Génération WYSIWYG en direct (débouncée) via le moteur officiel partagé
  useEffect(() => {
    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const samplePermit = buildPreviewPermit();
        const effectiveVersion: CitesPdfVersion =
          previewVersion === 'signed' ? 'signed' : 'latest';
        const blob = await generateCitesOfficialPdf(
          samplePermit,
          'blob',
          authoritySettings || null,
          effectiveVersion,
          draft
        );
        if (cancelled || !blob) return;
        const nextUrl = URL.createObjectURL(blob);
        if (lastBlobUrlRef.current) {
          URL.revokeObjectURL(lastBlobUrlRef.current);
        }
        lastBlobUrlRef.current = nextUrl;
        setPreviewUrl(nextUrl);
      } catch (err) {
        console.error('[CITES PDF Designer] preview error:', err);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draft, previewVersion, previewFields, authoritySettings]);

  useEffect(() => {
    return () => {
      if (lastBlobUrlRef.current) {
        URL.revokeObjectURL(lastBlobUrlRef.current);
        lastBlobUrlRef.current = null;
      }
    };
  }, []);

  const updateLabel = (key: keyof CitesPdfCustomLabels, value: string) => {
    setDraft((prev) => ({
      ...prev,
      labels: { ...prev.labels, [key]: value },
    }));
  };

  const updateFieldAlign = (key: keyof CitesPdfFieldAlignments, align: CitesPdfTextAlign) => {
    setDraft((prev) => ({
      ...prev,
      fieldAlignments: { ...prev.fieldAlignments, [key]: align },
    }));
  };

  const applyAllFieldAlignments = (align: CitesPdfTextAlign) => {
    setDraft((prev) => ({
      ...prev,
      fieldAlignments: {
        case2ValidUntil: align,
        case3Importer: align,
        case4Exporter: align,
        case5Conditions: align,
        case5aPurpose: align,
        case5bStamp: align,
        case6Authority: align,
        case15Lta: align,
      },
    }));
  };

  const applyPreset = (presetId: CitesPdfPresetId) => {
    const base =
      presetId === 'morocco_anef'
        ? PRESET_CITES_PDF_TEMPLATE_MOROCCO
        : DEFAULT_CITES_PDF_TEMPLATE_SENEGAL;
    setDraft((prev) => ({
      ...base,
      labels: { ...base.labels },
      fieldAlignments: { ...base.fieldAlignments },
      sectionOrder: [...base.sectionOrder],
      hiddenSections: [...base.hiddenSections],
      case13Order: [...base.case13Order],
      // Conserver les logos déjà importés si l'utilisateur en a chargé
      citesLogoData: prev.citesLogoData,
      authorityLogoData: prev.authorityLogoData,
      watermarkImageData: prev.watermarkImageData,
    }));
    toast.success(
      presetId === 'morocco_anef'
        ? 'Modèle inspiré Maroc (ANEF) chargé dans l’éditeur. Cliquez sur Enregistrer pour l’appliquer.'
        : 'Modèle Sénégal officiel chargé dans l’éditeur. Cliquez sur Enregistrer pour l’appliquer.'
    );
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    setDraft((prev) => {
      const next = [...prev.sectionOrder];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, sectionOrder: next };
    });
  };

  const toggleSectionVisibility = (sectionId: CitesPdfSectionId) => {
    setDraft((prev) => {
      const hidden = prev.hiddenSections.includes(sectionId)
        ? prev.hiddenSections.filter((s) => s !== sectionId)
        : [...prev.hiddenSections, sectionId];
      return { ...prev, hiddenSections: hidden };
    });
  };

  const moveCase13Slot = (index: number, delta: -1 | 1) => {
    setDraft((prev) => {
      const next = [...prev.case13Order];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, case13Order: next };
    });
  };

  const handleUploadPreviewImage = async (
    file: File | undefined,
    field: 'signatureImage' | 'stampImage'
  ) => {
    if (!file) return;
    try {
      const pngDataUrl = await normalizeImageToPngDataUrl(file, 360, 1);
      setPreviewFields((prev) => ({ ...prev, [field]: pngDataUrl }));
      toast.success(
        field === 'signatureImage'
          ? 'Signature Case 13 chargée dans l’aperçu.'
          : 'Cachet Case 13 chargé dans l’aperçu.'
      );
    } catch (err: any) {
      toast.error(err?.message || "Impossible d'importer cette image.");
    }
  };

  const handleUploadImage = async (
    file: File | undefined,
    field: 'citesLogoData' | 'authorityLogoData' | 'watermarkImageData',
    maxDim: number,
    alpha = 1
  ) => {
    if (!file) return;
    try {
      const pngDataUrl = await normalizeImageToPngDataUrl(file, maxDim, alpha);
      setDraft((prev) => ({ ...prev, [field]: pngDataUrl }));
      toast.success('Image chargée et optimisée pour le PDF client et serveur.');
    } catch (err: any) {
      toast.error(err?.message || "Impossible d'importer cette image.");
    }
  };

  const buildAuthorityPayload = () => ({
    republicName: authoritySettings?.republicName || 'RÉPUBLIQUE DU SÉNÉGAL',
    ministryName:
      authoritySettings?.ministryName || "Ministère de l'Environnement et de la Transition Écologique",
    authorityName:
      authoritySettings?.authorityName ||
      'Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)',
    shortAuthorityName:
      authoritySettings?.shortAuthorityName || 'DEFCCS - Organe de Gestion CITES Sénégal',
    address:
      authoritySettings?.address || 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal',
    phone: authoritySettings?.phone || '+221 33 831 01 01',
    website: authoritySettings?.website || 'https://syscodi.org',
    qrVerifyBaseUrl: authoritySettings?.qrVerifyBaseUrl || 'https://syscodi.org/verify/cites',
    applicantNotesMaxWords: Number(authoritySettings?.applicantNotesMaxWords || 100),
    countryCode: authoritySettings?.countryCode || 'SN',
    defaultIssuePlace: authoritySettings?.defaultIssuePlace || 'Dakar',
  });

  const handleSaveTemplate = async () => {
    setSaving(true);
    try {
      const res = await citesFetch('/api/cites/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildAuthorityPayload(),
          pdfTemplateConfig: draft,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.message || 'Erreur lors de la sauvegarde du modèle PDF.');
        return;
      }
      toast.success('Modèle de permis PDF enregistré et appliqué sur toute la plateforme (web, mobile et scan QR).');
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRestoreOriginal = async () => {
    setRestoreDialogOpen(false);
    setSaving(true);
    try {
      const res = await citesFetch('/api/cites/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildAuthorityPayload(),
          resetPdfTemplate: true,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.message || "Impossible de restaurer le modèle d'origine.");
        return;
      }
      setDraft(normalizeCitesPdfTemplateConfig(null));
      toast.success("Modèle Sénégal d'origine (avec étoile verte) restauré avec succès.");
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadSamplePdf = async () => {
    await generateCitesOfficialPdf(
      buildPreviewPermit(),
      'download',
      authoritySettings || null,
      previewVersion === 'signed' ? 'signed' : 'latest',
      draft
    );
  };

  return (
    <div className="space-y-4 max-w-full min-w-0">
      {/* Barre d'en-tête et actions principales */}
      <Card>
        <CardHeader className="pb-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 space-y-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-sm sm:text-base flex items-center gap-2">
                <LayoutTemplate className="w-4 h-4 text-teal-700 shrink-0" />
                Modélisation dynamique du Permis PDF (Recto &amp; Verso)
              </CardTitle>
              <Badge
                variant="outline"
                className={
                  draft.preset === 'morocco_anef'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900 text-[11px]'
                    : 'border-teal-300 bg-teal-50 text-teal-900 text-[11px]'
                }
              >
                {draft.preset === 'morocco_anef' ? 'Modèle inspiré Maroc (ANEF)' : 'Modèle Sénégal officiel'}
              </Badge>
              {authoritySettings?.hasCustomPdfTemplate && (
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900 text-[11px]">
                  Personnalisé actif
                </Badge>
              )}
              {isDirty && (
                <Badge className="bg-amber-600 text-white text-[11px]">Non enregistré</Badge>
              )}
            </div>
            <CardDescription className="text-xs">
              Personnalisez librement le bandeau tricolore et l&apos;étoile du Sénégal, les logos, les couleurs, l&apos;ordre et la position de chaque section ou case, ou basculez vers le modèle Maroc. La restauration du modèle d&apos;origine reste disponible à tout moment.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => setRestoreDialogOpen(true)}
              className="h-8 px-2.5 text-xs border-slate-300 text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              Restaurer l&apos;origine
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDownloadSamplePdf()}
              className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />
              PDF test
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSaveTemplate()}
              className="h-8 px-3 text-xs bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              {saving ? 'Enregistrement...' : 'Enregistrer le modèle'}
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Studio 2 colonnes : Panneau de réglages (gauche) + Aperçu PDF en direct (droite) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* COLONNE GAUCHE : Contrôles */}
        <div className="xl:col-span-6 space-y-3 min-w-0">
          {/* Navigation interne du studio */}
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5">
            {(
              [
                { id: 'style', label: 'Modèles, Bandeau & Logos', icon: Palette },
                { id: 'layout', label: 'Sections & Positions', icon: LayoutTemplate },
                { id: 'labels', label: 'Textes par Case (1-15)', icon: Type },
                { id: 'verso', label: 'Page 2 (Verso)', icon: FileText },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = editorTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setEditorTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* ONGLET 1 : MODÈLES PRÉDÉFINIS, BANDEAU, ÉTOILE & LOGOS */}
          {editorTab === 'style' && (
            <div className="space-y-3">
              {/* Sélecteur de modèle de base */}
              <Card>
                <CardHeader className="pb-2.5">
                  <CardTitle className="text-xs sm:text-sm flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-teal-700" />
                    Modèle de base officiel (switch instantané)
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (draft.preset !== 'senegal_default') setPresetConfirmTarget('senegal_default');
                    }}
                    className={`text-left rounded-xl border p-3 transition-all space-y-1.5 ${
                      draft.preset === 'senegal_default'
                        ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">Modèle Sénégal (Défaut)</span>
                      {draft.preset === 'senegal_default' && (
                        <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                      )}
                    </div>
                    <div className="h-2 w-full rounded overflow-hidden flex items-center relative">
                      <div className="flex-1 h-full bg-[#00853F]" />
                      <div className="flex-1 h-full bg-[#FDEF42] flex items-center justify-center">
                        <span className="text-[7px] leading-none text-[#00853F]">★</span>
                      </div>
                      <div className="flex-1 h-full bg-[#E31B23]" />
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug">
                      Modèle officiel DEFCCS Sénégal avec bandeau tricolore + étoile verte, badge électronique et bloc Case 13/14.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (draft.preset !== 'morocco_anef') setPresetConfirmTarget('morocco_anef');
                    }}
                    className={`text-left rounded-xl border p-3 transition-all space-y-1.5 ${
                      draft.preset === 'morocco_anef'
                        ? 'border-emerald-700 bg-emerald-50/70 ring-1 ring-emerald-700/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">Modèle Maroc (ANEF)</span>
                      {draft.preset === 'morocco_anef' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      )}
                    </div>
                    <div className="h-2 w-full rounded border border-slate-300 bg-white flex items-center justify-between px-1">
                      <span className="w-6 h-1 bg-slate-800 rounded-full" />
                      <span className="w-8 h-1 bg-emerald-700 rounded-full" />
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug">
                      Inspiré de la notification Maroc (6 cases Case 1, cadre 2, sous-colonnes 12/12a, barre Lieu/Date/Timbre Case 13).
                    </p>
                  </button>
                </CardContent>
              </Card>

              {/* Bandeau tricolore, Étoile du Sénégal et Couleurs */}
              <Card>
                <CardHeader className="pb-2.5">
                  <CardTitle className="text-xs sm:text-sm">Bandeau supérieur, Étoile du Sénégal &amp; Couleurs</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.showTopBanner}
                        onChange={(e) => setDraft((p) => ({ ...p, showTopBanner: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium text-slate-800">Afficher le bandeau tricolore</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.showSenegalStar}
                        disabled={!draft.showTopBanner}
                        onChange={(e) => setDraft((p) => ({ ...p, showSenegalStar: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium text-slate-800">Étoile verte du Sénégal au centre</span>
                    </label>
                  </div>

                  {draft.showTopBanner && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-xs">Hauteur du bandeau ({draft.bannerHeightMm.toFixed(1)} mm)</Label>
                        <input
                          type="range"
                          min={1.8}
                          max={6.5}
                          step={0.2}
                          value={draft.bannerHeightMm}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, bannerHeightMm: Number(e.target.value) || 3.4 }))
                          }
                          className="w-40 accent-teal-800 cursor-pointer"
                        />
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            { key: 'bannerColorLeft', label: 'Bande gauche' },
                            { key: 'bannerColorCenter', label: 'Bande centre' },
                            { key: 'bannerColorRight', label: 'Bande droite' },
                            { key: 'starColor', label: 'Étoile' },
                          ] as const
                        ).map((c) => (
                          <label key={c.key} className="space-y-1">
                            <span className="text-[11px] text-slate-600 block">{c.label}</span>
                            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded px-1.5 py-1">
                              <input
                                type="color"
                                value={draft[c.key]}
                                onChange={(e) =>
                                  setDraft((p) => ({ ...p, [c.key]: e.target.value.toUpperCase() }))
                                }
                                className="w-5 h-5 cursor-pointer border-0 bg-transparent p-0"
                              />
                              <span className="font-mono text-[10px] text-slate-700">{draft[c.key]}</span>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    {(
                      [
                        { key: 'accentColor', label: "Couleur d'accent" },
                        { key: 'borderColor', label: 'Couleur bordures' },
                        { key: 'tableHeaderBg', label: 'Fond en-tête tableau' },
                      ] as const
                    ).map((c) => (
                      <label key={c.key} className="space-y-1">
                        <span className="text-[11px] text-slate-600 block">{c.label}</span>
                        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded px-2 py-1">
                          <input
                            type="color"
                            value={draft[c.key]}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, [c.key]: e.target.value.toUpperCase() }))
                            }
                            className="w-5 h-5 cursor-pointer border-0 bg-transparent p-0"
                          />
                          <span className="font-mono text-[11px] text-slate-700">{draft[c.key]}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Logos (CITES & Organe Case 6) + Filigrane */}
              <Card>
                <CardHeader className="pb-2.5">
                  <CardTitle className="text-xs sm:text-sm flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-teal-700" />
                    Logos officiels &amp; Filigrane de sécurité
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {/* Logo CITES */}
                  <div className="rounded-lg border border-slate-200 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">Logo CITES (En-tête gauche)</span>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap">
                          <Upload className="w-3 h-3" />
                          <span>Importer</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadImage(e.target.files?.[0], 'citesLogoData', 420, 1);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {draft.citesLogoData && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setDraft((p) => ({ ...p, citesLogoData: null }))}
                            className="h-7 px-2 text-red-600 hover:bg-red-50 text-[11px]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {draft.citesLogoData && (
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <img
                          src={draft.citesLogoData}
                          alt="Logo CITES"
                          className="h-9 max-w-[90px] object-contain border rounded bg-white p-0.5"
                        />
                        <div className="flex items-center gap-2 flex-1 justify-end">
                          <span className="text-[11px] text-slate-600">Largeur ({draft.citesLogoWidthMm} mm)</span>
                          <input
                            type="range"
                            min={12}
                            max={34}
                            step={1}
                            value={draft.citesLogoWidthMm}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, citesLogoWidthMm: Number(e.target.value) || 20 }))
                            }
                            className="w-28 accent-teal-800"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Logo Organe (Case 6) */}
                  <div className="rounded-lg border border-slate-200 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">Logo / Emblème de l&apos;Organe (Case 6)</span>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap">
                          <Upload className="w-3 h-3" />
                          <span>Importer</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadImage(e.target.files?.[0], 'authorityLogoData', 420, 1);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {draft.authorityLogoData && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setDraft((p) => ({ ...p, authorityLogoData: null }))}
                            className="h-7 px-2 text-red-600 hover:bg-red-50 text-[11px]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {draft.authorityLogoData && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <img
                          src={draft.authorityLogoData}
                          alt="Logo Organe"
                          className="h-9 max-w-[90px] object-contain border rounded bg-white p-0.5"
                        />
                        <div className="flex items-center gap-1.5">
                          {(['left', 'center', 'right'] as const).map((al) => (
                            <button
                              key={al}
                              type="button"
                              onClick={() => setDraft((p) => ({ ...p, authorityLogoAlign: al }))}
                              className={`px-2 py-0.5 rounded text-[11px] border ${
                                draft.authorityLogoAlign === al
                                  ? 'bg-teal-800 text-white border-teal-800'
                                  : 'bg-white text-slate-700 border-slate-200'
                              }`}
                            >
                              {al === 'left' ? 'Gauche' : al === 'center' ? 'Centre' : 'Droite'}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-600">H. {draft.authorityLogoHeightMm} mm</span>
                          <input
                            type="range"
                            min={5}
                            max={15}
                            step={1}
                            value={draft.authorityLogoHeightMm}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, authorityLogoHeightMm: Number(e.target.value) || 9 }))
                            }
                            className="w-24 accent-teal-800"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Filigrane / Fond sécurité */}
                  <div className="rounded-lg border border-slate-200 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={draft.showWatermark}
                          onChange={(e) => setDraft((p) => ({ ...p, showWatermark: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span>Filigrane / Fond de sécurité</span>
                      </label>
                      {draft.showWatermark && (
                        <div className="flex items-center gap-1.5">
                          <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="w-3 h-3" />
                            <span>Image fond</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/svg+xml"
                              className="hidden"
                              onChange={(e) => {
                                void handleUploadImage(e.target.files?.[0], 'watermarkImageData', 520, 0.14);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {draft.watermarkImageData && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setDraft((p) => ({ ...p, watermarkImageData: null }))}
                              className="h-7 px-2 text-red-600 hover:bg-red-50 text-[11px]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    {draft.showWatermark && !draft.watermarkImageData && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="sm:col-span-2 space-y-1">
                          <Label className="text-[11px]">Texte du filigrane</Label>
                          <Input
                            value={draft.watermarkText}
                            onChange={(e) => setDraft((p) => ({ ...p, watermarkText: e.target.value }))}
                            className="h-8 text-xs"
                            placeholder="e-CITES SÉNÉGAL - DEFCCS"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">Angle ({draft.watermarkAngle}°)</Label>
                          <input
                            type="range"
                            min={-60}
                            max={60}
                            step={2}
                            value={draft.watermarkAngle}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, watermarkAngle: Number(e.target.value) || 0 }))
                            }
                            className="w-full accent-teal-800 mt-1.5"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* ONGLET 2 : STRUCTURE, ORDRE & DÉPLACEMENT DES SECTIONS / CASES */}
          {editorTab === 'layout' && (
            <div className="space-y-3">
              <Card>
                <CardHeader className="pb-2.5 flex flex-row items-center justify-between gap-2 space-y-0">
                  <div>
                    <CardTitle className="text-xs sm:text-sm">Ordre vertical des blocs du Recto</CardTitle>
                    <CardDescription className="text-[11px]">
                      Déplacez chaque bloc vers le haut ou le bas, ou masquez une section temporairement.
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        sectionOrder: [...CITES_PDF_SECTION_IDS],
                        hiddenSections: [],
                      }))
                    }
                    className="h-7 px-2 text-[11px] text-teal-800 whitespace-nowrap"
                  >
                    Ordre CITES
                  </Button>
                </CardHeader>
                <CardContent className="space-y-1.5">
                  {draft.sectionOrder.map((secId, idx) => {
                    const meta = CITES_PDF_SECTION_META[secId];
                    const isHidden = draft.hiddenSections.includes(secId);
                    return (
                      <div
                        key={secId}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                          isHidden ? 'border-slate-200 bg-slate-50 opacity-60' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {idx + 1}. {meta.label}
                          </p>
                          <p className="text-[10px] text-slate-500 truncate">{meta.description}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={idx === 0}
                            onClick={() => moveSection(idx, -1)}
                            className="h-7 w-7 p-0"
                            title="Monter"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={idx === draft.sectionOrder.length - 1}
                            onClick={() => moveSection(idx, 1)}
                            className="h-7 w-7 p-0"
                            title="Descendre"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={isHidden ? 'outline' : 'ghost'}
                            onClick={() => toggleSectionVisibility(secId)}
                            className="h-7 w-7 p-0 text-slate-600"
                            title={isHidden ? 'Afficher la section' : 'Masquer la section'}
                          >
                            {isHidden ? <EyeOff className="w-3.5 h-3.5 text-red-600" /> : <Eye className="w-3.5 h-3.5" />}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              {/* Permutations latérales + Positionnement Case 13 */}
              <Card>
                <CardHeader className="pb-2.5">
                  <CardTitle className="text-xs sm:text-sm flex items-center gap-1.5">
                    <ArrowLeftRight className="w-4 h-4 text-teal-700" />
                    Permutations gauche / droite &amp; Zones Case 13
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        { key: 'swapHeaderSides', label: 'Permuter En-tête CITES / Cases 1-2' },
                        { key: 'swapPartiesSides', label: 'Permuter Case 3 (Imp.) / Case 4 (Exp.)' },
                        { key: 'swapConditionsSides', label: 'Permuter Case 5 (Cond.) / Case 6 (Org.)' },
                        { key: 'swapBorderSides', label: 'Permuter Case 14 (Front.) / Case 15 (LTA)' },
                      ] as const
                    ).map((sw) => (
                      <label
                        key={sw.key}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={draft[sw.key]}
                          onChange={(e) => setDraft((p) => ({ ...p, [sw.key]: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="text-[11px] font-medium text-slate-800">{sw.label}</span>
                      </label>
                    ))}
                  </div>

                  {/* Positionnement interne Case 13 */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-800">
                      Position horizontale dans la Case 13 (de gauche à droite) :
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {draft.case13Order.map((slot, idx) => (
                        <div
                          key={slot}
                          className="rounded-lg border border-slate-200 bg-white p-2 text-center space-y-1.5"
                        >
                          <p className="text-[11px] font-semibold text-slate-800 leading-tight">
                            {CASE13_SLOT_LABELS[slot]}
                          </p>
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={idx === 0}
                              onClick={() => moveCase13Slot(idx, -1)}
                              className="h-6 w-6 p-0"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={idx === draft.case13Order.length - 1}
                              onClick={() => moveCase13Slot(idx, 1)}
                              className="h-6 w-6 p-0"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Options d'affichage complémentaires */}
                  <div className="flex flex-wrap gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.showStatusBanner}
                        onChange={(e) => setDraft((p) => ({ ...p, showStatusBanner: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span>Bandeau statut en en-tête</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.showOriginCheckboxes}
                        onChange={(e) => setDraft((p) => ({ ...p, showOriginCheckboxes: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span>6 cases Case 1 (Permis / Cert. d&apos;origine)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.showRectoFooter}
                        onChange={(e) => setDraft((p) => ({ ...p, showRectoFooter: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span>Pied de page Recto</span>
                    </label>
                  </div>
                </CardContent>
              </Card>

              {/* Alignement du contenu dans les champs (Gauche / Centre / Droite) */}
              <Card>
                <CardHeader className="pb-2.5 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                  <div>
                    <CardTitle className="text-xs sm:text-sm">Alignement du contenu dans les cases</CardTitle>
                    <CardDescription className="text-[11px]">
                      Alignez à gauche, au centre ou à droite les valeurs saisies dans chaque champ (ex: lettre du but en Case 5a).
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { val: 'left' as const, icon: AlignLeft, title: 'Tout aligner à gauche' },
                        { val: 'center' as const, icon: AlignCenter, title: 'Tout centrer' },
                        { val: 'right' as const, icon: AlignRight, title: 'Tout aligner à droite' },
                      ]
                    ).map((btn) => {
                      const Icon = btn.icon;
                      return (
                        <Button
                          key={btn.val}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => applyAllFieldAlignments(btn.val)}
                          className="h-7 px-2 text-[11px]"
                          title={btn.title}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </Button>
                      );
                    })}
                  </div>
                </CardHeader>
                <CardContent className="space-y-1.5">
                  {ALIGNMENT_FIELDS.map((af) => {
                    const current = draft.fieldAlignments[af.key];
                    return (
                      <div
                        key={af.key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                      >
                        <span className="text-xs font-medium text-slate-800 truncate">{af.label}</span>
                        <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 gap-0.5 shrink-0">
                          {(
                            [
                              { val: 'left' as const, icon: AlignLeft, label: 'Gauche' },
                              { val: 'center' as const, icon: AlignCenter, label: 'Centré' },
                              { val: 'right' as const, icon: AlignRight, label: 'Droite' },
                            ]
                          ).map((opt) => {
                            const Icon = opt.icon;
                            const active = current === opt.val;
                            return (
                              <button
                                key={opt.val}
                                type="button"
                                onClick={() => updateFieldAlign(af.key, opt.val)}
                                title={opt.label}
                                className={`inline-flex items-center justify-center rounded px-2 py-1 text-[11px] transition-colors ${
                                  active
                                    ? 'bg-teal-800 text-white shadow-xs'
                                    : 'text-slate-600 hover:bg-white'
                                }`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>
          )}

          {/* ONGLET 3 : ÉDITION DES LIBELLÉS PAR CASE (1 À 15) */}
          {editorTab === 'labels' && (
            <Card>
              <CardHeader className="pb-2.5">
                <CardTitle className="text-xs sm:text-sm">Libellés &amp; titres par Case du Recto (Cases 1 à 15)</CardTitle>
                <CardDescription className="text-[11px]">
                  Modifiez librement l&apos;intitulé de chaque case imprimée sur le permis PDF.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 max-h-[620px] overflow-y-auto pr-1 text-xs">
                {/* En-tête & Case 1-2 */}
                <div className="space-y-2 border-b pb-3">
                  <p className="font-semibold text-teal-900">En-tête &amp; Cases 1 / 2</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Sigle CITES (si pas de logo)</Label>
                      <Input value={draft.labels.citesWordmark} onChange={(e) => updateLabel('citesWordmark', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Titre Case 1</Label>
                      <Input value={draft.labels.case1Title} onChange={(e) => updateLabel('case1Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Titre Convention - Ligne 1</Label>
                      <Input value={draft.labels.headerTitleLine1} onChange={(e) => updateLabel('headerTitleLine1', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Titre Convention - Ligne 2</Label>
                      <Input value={draft.labels.headerTitleLine2} onChange={(e) => updateLabel('headerTitleLine2', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Titre Convention - Ligne 3</Label>
                      <Input value={draft.labels.headerTitleLine3} onChange={(e) => updateLabel('headerTitleLine3', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Libellé N° Permis</Label>
                      <Input value={draft.labels.permitNumberLabel} onChange={(e) => updateLabel('permitNumberLabel', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Libellé Case 2 (Validité)</Label>
                      <Input value={draft.labels.case2Title} onChange={(e) => updateLabel('case2Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                  </div>
                </div>

                {/* Cases 3, 3a, 4, 5, 5a, 5b, 6 */}
                <div className="space-y-2 border-b pb-3">
                  <p className="font-semibold text-teal-900">Cases 3 à 6 (Parties, Conditions &amp; Organe)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 3 (Importateur)</Label>
                      <Input value={draft.labels.case3Title} onChange={(e) => updateLabel('case3Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 3a (Pays import.)</Label>
                      <Input value={draft.labels.case3aTitle} onChange={(e) => updateLabel('case3aTitle', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 4 (Exportateur)</Label>
                      <Input value={draft.labels.case4Title} onChange={(e) => updateLabel('case4Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 5 (Conditions)</Label>
                      <Input value={draft.labels.case5Title} onChange={(e) => updateLabel('case5Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 5a (But)</Label>
                      <Input value={draft.labels.case5aTitle} onChange={(e) => updateLabel('case5aTitle', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 5b (Timbre sécurité)</Label>
                      <Input value={draft.labels.case5bTitle} onChange={(e) => updateLabel('case5bTitle', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Case 6 (Organe de gestion)</Label>
                      <Input value={draft.labels.case6Title} onChange={(e) => updateLabel('case6Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                  </div>
                </div>

                {/* Tableau Spécimens (Cases 7 à 12a) */}
                <div className="space-y-2 border-b pb-3">
                  <p className="font-semibold text-teal-900">Tableau Spécimens (Cases 7/8 à 12a)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Colonne 7/8</Label>
                      <Input value={draft.labels.colSpeciesTop} onChange={(e) => updateLabel('colSpeciesTop', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Colonne 9 (Description)</Label>
                      <Input value={draft.labels.colDescTop} onChange={(e) => updateLabel('colDescTop', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Colonne 10 (Annexe)</Label>
                      <Input value={draft.labels.colAppendixTop} onChange={(e) => updateLabel('colAppendixTop', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Colonne 11 (Quantité)</Label>
                      <Input value={draft.labels.colQtyTop} onChange={(e) => updateLabel('colQtyTop', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 12 (Pays origine)</Label>
                      <Input value={draft.labels.case12Title} onChange={(e) => updateLabel('case12Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 12a (Provenance)</Label>
                      <Input value={draft.labels.case12aTitle} onChange={(e) => updateLabel('case12aTitle', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Note astérisque (*)</Label>
                      <Input value={draft.labels.footnoteCase12} onChange={(e) => updateLabel('footnoteCase12', e.target.value)} className="h-8 text-xs" />
                    </div>
                  </div>
                </div>

                {/* Cases 13, 14, 15 & Pied */}
                <div className="space-y-2">
                  <p className="font-semibold text-teal-900">Cases 13, 14, 15 &amp; Pied de page</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Case 13 (Délivrance)</Label>
                      <Input value={draft.labels.case13Title} onChange={(e) => updateLabel('case13Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 13 - Signature/Cachet</Label>
                      <Input value={draft.labels.case13StampHeading} onChange={(e) => updateLabel('case13StampHeading', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 13 - Titre QR Code</Label>
                      <Input value={draft.labels.case13QrHeading} onChange={(e) => updateLabel('case13QrHeading', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Case 14 (Contrôle frontalier)</Label>
                      <Input value={draft.labels.case14Title} onChange={(e) => updateLabel('case14Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 14 - Libellé poste</Label>
                      <Input value={draft.labels.case14PostLabel} onChange={(e) => updateLabel('case14PostLabel', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Case 15 (LTA)</Label>
                      <Input value={draft.labels.case15Title} onChange={(e) => updateLabel('case15Title', e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-[11px]">Pied de page Recto</Label>
                      <Input value={draft.labels.rectoFooterPrefix} onChange={(e) => updateLabel('rectoFooterPrefix', e.target.value)} className="h-8 text-xs" />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ONGLET 4 : PAGE 2 (VERSO) */}
          {editorTab === 'verso' && (
            <Card>
              <CardHeader className="pb-2.5">
                <CardTitle className="text-xs sm:text-sm">Page 2 - Verso (Instructions officielles CITES)</CardTitle>
                <CardDescription className="text-[11px]">
                  Personnalisez le titre, les colonnes d&apos;instructions (laissez vide pour conserver les instructions CITES officielles par défaut) et la mention obligatoire de retour.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={draft.showVerso}
                    onChange={(e) => setDraft((p) => ({ ...p, showVerso: e.target.checked }))}
                    className="rounded border-slate-300"
                  />
                  <span>Inclure la Page 2 (Verso) dans le PDF généré</span>
                </label>

                {draft.showVerso && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Titre du Verso</Label>
                      <Input
                        value={draft.labels.versoTitle}
                        onChange={(e) => updateLabel('versoTitle', e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Sous-titre du Verso</Label>
                      <Input
                        value={draft.labels.versoSubtitle}
                        onChange={(e) => updateLabel('versoSubtitle', e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Colonne gauche personnalisée (optionnel)</Label>
                        <Textarea
                          rows={5}
                          value={draft.customVersoLeftText}
                          onChange={(e) => setDraft((p) => ({ ...p, customVersoLeftText: e.target.value }))}
                          placeholder="Laisser vide pour le texte officiel Rés. Conf. 12.3 (Rubriques 1 à 9)..."
                          className="text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Colonne droite personnalisée (optionnel)</Label>
                        <Textarea
                          rows={5}
                          value={draft.customVersoRightText}
                          onChange={(e) => setDraft((p) => ({ ...p, customVersoRightText: e.target.value }))}
                          placeholder="Laisser vide pour le texte officiel Rés. Conf. 12.3 (Rubriques 10 à 15)..."
                          className="text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Mention obligatoire bas de page (FR)</Label>
                      <Input
                        value={draft.labels.versoFooterFr}
                        onChange={(e) => updateLabel('versoFooterFr', e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Mention obligatoire bas de page (EN)</Label>
                      <Input
                        value={draft.labels.versoFooterEn}
                        onChange={(e) => updateLabel('versoFooterEn', e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* COLONNE DROITE : Aperçu PDF WYSIWYG en direct */}
        <div className="xl:col-span-6 xl:sticky xl:top-4 min-w-0">
          <Card className="overflow-hidden">
            <CardHeader className="pb-2.5 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 bg-slate-50 border-b">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-teal-700 shrink-0" />
                <CardTitle className="text-xs sm:text-sm truncate">Aperçu PDF en direct (A4)</CardTitle>
                {previewLoading && <RefreshCw className="w-3.5 h-3.5 text-teal-700 animate-spin shrink-0" />}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'latest', label: 'Imputé' },
                    { id: 'signed', label: 'Signé' },
                    { id: 'endorsed', label: 'Projet' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPreviewVersion(m.id)}
                    className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                      previewVersion === m.id
                        ? 'bg-teal-800 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setFullscreenOpen(true)}
                  className="h-7 px-2 text-[11px] whitespace-nowrap"
                  title="Ouvrir l'aperçu PDF en plein écran"
                >
                  <Maximize2 className="w-3.5 h-3.5 mr-1" />
                  Plein écran
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 bg-slate-200/70">
              {/* Bandeau discret : Données d'aperçu (Neutre par défaut / Données réelles / Modifiables) */}
              <div className="bg-white border-b border-slate-200 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600 font-medium">
                    Données simulées (Case 13 &amp; 14) :{' '}
                    <strong className="text-slate-900">
                      {previewFields.signatoryName ||
                      previewFields.signatureImage ||
                      previewFields.stampImage ||
                      previewFields.borderPostName ||
                      previewFields.endorsedByName
                        ? 'Personnalisées'
                        : 'Neutres'}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewFields(NEUTRAL_PREVIEW_FIELDS)}
                      className="h-6 px-2 text-[11px] whitespace-nowrap"
                    >
                      Neutre
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={loadRealPlatformPreviewData}
                      className="h-6 px-2 text-[11px] border-teal-300 text-teal-800 hover:bg-teal-50 whitespace-nowrap"
                    >
                      Données réelles
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setPreviewFieldsOpen((v) => !v)}
                      className="h-6 px-2 text-[11px] text-slate-700 whitespace-nowrap"
                    >
                      {previewFieldsOpen ? 'Masquer' : 'Modifier'}
                    </Button>
                  </div>
                </div>
                {previewFieldsOpen && (
                  <div className="space-y-2 pt-1.5 border-t border-slate-100">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {/* Champ téléversement Signature Case 13 (cohérent avec la case Signature & Cachet) */}
                      <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {previewFields.signatureImage ? (
                            <img
                              src={previewFields.signatureImage}
                              alt="Signature Case 13"
                              className="h-6 max-w-[64px] object-contain rounded border bg-white p-0.5 shrink-0"
                            />
                          ) : (
                            <span className="text-[11px] text-slate-600 truncate">Signature Case 13</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <label className="inline-flex items-center gap-1 h-6 px-2 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="w-3 h-3" />
                            <span>{previewFields.signatureImage ? 'Changer' : 'Téléverser'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                void handleUploadPreviewImage(e.target.files?.[0], 'signatureImage');
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {previewFields.signatureImage && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setPreviewFields((p) => ({ ...p, signatureImage: null }))}
                              className="h-6 w-6 p-0 text-red-600 hover:bg-red-50"
                              title="Retirer la signature"
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Champ téléversement Cachet Case 13 */}
                      <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {previewFields.stampImage ? (
                            <img
                              src={previewFields.stampImage}
                              alt="Cachet Case 13"
                              className="h-6 max-w-[64px] object-contain rounded border bg-white p-0.5 shrink-0"
                            />
                          ) : (
                            <span className="text-[11px] text-slate-600 truncate">Cachet Case 13</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <label className="inline-flex items-center gap-1 h-6 px-2 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="w-3 h-3" />
                            <span>{previewFields.stampImage ? 'Changer' : 'Téléverser'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                void handleUploadPreviewImage(e.target.files?.[0], 'stampImage');
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {previewFields.stampImage && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setPreviewFields((p) => ({ ...p, stampImage: null }))}
                              className="h-6 w-6 p-0 text-red-600 hover:bg-red-50"
                              title="Retirer le cachet"
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={previewFields.signatoryName}
                        onChange={(e) => setPreviewFields((p) => ({ ...p, signatoryName: e.target.value }))}
                        placeholder="Nom du signataire Case 13 (vide = neutre)"
                        className="h-7 text-xs"
                      />
                      <Input
                        value={previewFields.signatoryTitle}
                        onChange={(e) => setPreviewFields((p) => ({ ...p, signatoryTitle: e.target.value }))}
                        placeholder="Fonction signataire Case 13"
                        className="h-7 text-xs"
                      />
                      <Input
                        value={previewFields.borderPostName}
                        onChange={(e) => setPreviewFields((p) => ({ ...p, borderPostName: e.target.value }))}
                        placeholder="Poste frontalier Case 14 (vide = neutre)"
                        className="h-7 text-xs"
                      />
                      <Input
                        value={previewFields.endorsedByName}
                        onChange={(e) => setPreviewFields((p) => ({ ...p, endorsedByName: e.target.value }))}
                        placeholder="Grade Prénom NOM agent Case 14"
                        className="h-7 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
              {previewUrl ? (
                <iframe
                  title="Aperçu en direct du permis PDF CITES"
                  src={`${previewUrl}#view=FitH`}
                  className="w-full h-[580px] sm:h-[680px] border-0 bg-white"
                />
              ) : (
                <div className="h-[540px] flex items-center justify-center text-xs text-slate-500">
                  Génération de l&apos;aperçu PDF en cours...
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Modale Plein Écran de l'aperçu PDF */}
      <Dialog open={fullscreenOpen} onOpenChange={setFullscreenOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-6xl h-[92dvh] flex flex-col p-3 sm:p-4">
          <DialogHeader className="shrink-0 pb-2 border-b">
            <DialogTitle className="text-sm sm:text-base flex items-center justify-between gap-2 pr-6">
              <span>Aperçu plein écran - Permis CITES ({draft.preset === 'morocco_anef' ? 'Modèle Maroc' : 'Modèle Sénégal'})</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleDownloadSamplePdf()}
                className="h-7 text-xs whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                Télécharger
              </Button>
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-hidden rounded-lg border bg-slate-100">
            {previewUrl && (
              <iframe
                title="Aperçu plein écran PDF CITES"
                src={`${previewUrl}#view=FitH`}
                className="w-full h-full border-0"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI : Restauration du modèle d'origine Sénégal */}
      <AlertDialog open={restoreDialogOpen} onOpenChange={setRestoreDialogOpen}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Restaurer le modèle d&apos;origine ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le permis PDF officiel reviendra au <strong>modèle Sénégal DEFCCS par défaut</strong> (bandeau tricolore avec étoile verte, mise en page CITES standard et textes d&apos;origine) sur toute la plateforme.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmRestoreOriginal()}
              className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
            >
              Restaurer l&apos;origine
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation SCODI : Chargement d'un autre modèle de base */}
      <AlertDialog
        open={Boolean(presetConfirmTarget)}
        onOpenChange={(open) => !open && setPresetConfirmTarget(null)}
      >
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {presetConfirmTarget === 'morocco_anef'
                ? 'Charger le modèle inspiré Maroc (ANEF) ?'
                : 'Revenir au modèle Sénégal officiel ?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              La structure des cases, couleurs et libellés sera chargée dans l&apos;aperçu en direct (vos logos importés sont conservés). Rien n&apos;est publié tant que vous ne cliquez pas sur <strong>Enregistrer le modèle</strong>.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (presetConfirmTarget) applyPreset(presetConfirmTarget);
                setPresetConfirmTarget(null);
              }}
              className="bg-slate-900 hover:bg-slate-800 text-white whitespace-nowrap"
            >
              Charger ce modèle
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
