import { citesFetch } from '@/lib/citesFetch';
import { generateCitesOfficialPdf } from '@/lib/citesOfficialPdf';
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from '@/lib/imageCompression';
import CitesSpecimenPhotosGallery from './CitesSpecimenPhotosGallery';
import CitesMobileScrollArea from './CitesMobileScrollArea';
import {
  CITES_FLUX_CATEGORIES,
  CITES_PERMIT_TYPES,
  CITES_STATUS_META,
  CITES_UNITS,
  type CitesFluxCategory,
  type CitesPermitStatus,
  type CitesPermitType,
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
import { DatePickerInput } from '@/components/ui/date-input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Camera, CheckCircle2, Download, FilePlus2, PlaneTakeoff, Plus, QrCode, Search, ShieldCheck, Trash2, Upload } from 'lucide-react';
import QrScanner from 'qr-scanner';
import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { hapticSaveLight, hapticScanError, hapticScanSuccess } from '@/lib/haptics';

interface BorderPostOption {
  id: number;
  code: string;
  name: string;
  postType: string;
  isDefault: boolean;
}

interface CitesBorderVisaTabProps {
  borderPosts: BorderPostOption[];
  products?: Array<{ id: number; fluxCategory: string; label: string; defaultUnit: string; scientificName?: string | null }>;
  assignedBorderPostId?: number | null;
  authoritySettings?: any | null;
  mobileLocked?: boolean;
  onEndorsed: () => void;
}

export default function CitesBorderVisaTab({
  borderPosts,
  products = [],
  assignedBorderPostId,
  authoritySettings,
  mobileLocked = false,
  onEndorsed,
}: CitesBorderVisaTabProps) {
  const defaultPost =
    (assignedBorderPostId ? borderPosts.find((p) => p.id === assignedBorderPostId) : undefined) ||
    borderPosts.find((p) => p.isDefault) ||
    borderPosts[0];
  const [searchCode, setSearchCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [permit, setPermit] = useState<any | null>(null);
  const [borderPostId, setBorderPostId] = useState<string>(defaultPost ? String(defaultPost.id) : '');
  const [billOfLading, setBillOfLading] = useState('');
  const [notes, setNotes] = useState('');
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const qrScannerRef = useRef<QrScanner | null>(null);

  // Formulaire d'enregistrement d'une importation étrangère (CITES / Hors CITES / Arts & Divers)
  type ImportLineDraft = {
    declaredLabel: string;
    description: string;
    appendix: '' | 'I' | 'II' | 'III';
    quantity: string;
    unit: string;
  };
  type ImportPhotoDraft = {
    docType: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    fileData: string;
  };
  const emptyImportLine = (): ImportLineDraft => ({
    declaredLabel: '',
    description: '',
    appendix: '',
    quantity: '',
    unit: 'kg',
  });
  const [importOpen, setImportOpen] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importFlux, setImportFlux] = useState<CitesFluxCategory>('CITES');
  const [importExtPermitNum, setImportExtPermitNum] = useState('');
  const [importExpCountry, setImportExpCountry] = useState('');
  const [importExpName, setImportExpName] = useState('');
  const [importImpName, setImportImpName] = useState('');
  const [importPostId, setImportPostId] = useState<string>(defaultPost ? String(defaultPost.id) : '');
  const [importBol, setImportBol] = useState('');
  const [importIssuedDate, setImportIssuedDate] = useState('');
  const [importValidUntil, setImportValidUntil] = useState('');
  const [importNotes, setImportNotes] = useState('');
  const [importLines, setImportLines] = useState<ImportLineDraft[]>([emptyImportLine()]);
  const [importAttachments, setImportAttachments] = useState<ImportPhotoDraft[]>([]);
  const [compressingPhoto, setCompressingPhoto] = useState(false);

  useEffect(() => {
    if (defaultPost && !importPostId) {
      setImportPostId(String(defaultPost.id));
    }
  }, [defaultPost, importPostId]);

  const resetImportForm = () => {
    setImportError(null);
    setImportFlux('CITES');
    setImportExtPermitNum('');
    setImportExpCountry('');
    setImportExpName('');
    setImportImpName('');
    setImportPostId(defaultPost ? String(defaultPost.id) : '');
    setImportBol('');
    setImportIssuedDate('');
    setImportValidUntil('');
    setImportNotes('');
    setImportLines([emptyImportLine()]);
    setImportAttachments([]);
  };

  const handleImportFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = 8 - importAttachments.length;
    if (remaining <= 0) {
      toast.error('Maximum 8 pièces justificatives par importation.');
      return;
    }
    const picked = Array.from(files).slice(0, remaining);
    setCompressingPhoto(true);
    try {
      const next: ImportPhotoDraft[] = [];
      for (const file of picked) {
        if (file.type === 'application/pdf') {
          if (file.size > 5 * 1024 * 1024) {
            toast.error(`PDF trop volumineux (max 5 Mo) : ${file.name}`);
            continue;
          }
          const dataUrl = await readFileAsDataUrl(file);
          if (!dataUrl) continue;
          next.push({
            docType: 'PHOTO_PERMIS_ETRANGER',
            fileName: file.name,
            mimeType: 'application/pdf',
            fileSize: file.size,
            fileData: dataUrl,
          });
        } else if (/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(file.type)) {
          const { dataUrl, file: optFile, mime } = await compressImageFileToDataUrlWebp(file, {
            maxDimension: 1280,
            quality: 0.8,
          });
          next.push({
            docType: 'PHOTO_PERMIS_ETRANGER',
            fileName: optFile.name || file.name,
            mimeType: mime || 'image/webp',
            fileSize: optFile.size || Math.round(dataUrl.length * 0.75),
            fileData: dataUrl,
          });
        } else {
          toast.error(`Format non pris en charge : ${file.name} (images ou PDF).`);
        }
      }
      if (next.length > 0) {
        setImportAttachments((prev) => [...prev, ...next]);
      }
    } catch {
      toast.error("Impossible de traiter l'une des pièces jointes.");
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleSubmitExternalImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    if (!importExtPermitNum.trim() || !importExpCountry.trim() || !importImpName.trim()) {
      setImportError("Renseignez le N° du permis étranger, le pays d'origine et l'importateur.");
      return;
    }
    const validLines = importLines
      .map((l) => ({
        declaredLabel: l.declaredLabel.trim(),
        description: l.description.trim(),
        appendix: importFlux === 'CITES' && l.appendix ? l.appendix : null,
        quantity: Number(l.quantity),
        unit: l.unit.trim() || 'kg',
      }))
      .filter((l) => l.declaredLabel.length >= 2 && Number.isFinite(l.quantity) && l.quantity > 0);
    if (validLines.length === 0) {
      setImportError('Ajoutez au moins une ligne avec libellé (min. 2 car.) et quantité positive.');
      return;
    }
    setImportSaving(true);
    try {
      const res = await citesFetch('/api/cites/imports/external', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fluxCategory: importFlux,
          externalPermitNumber: importExtPermitNum.trim(),
          exporterCountry: importExpCountry.trim(),
          exporterName: importExpName.trim() || undefined,
          importerName: importImpName.trim(),
          borderPostId: Number(importPostId || defaultPost?.id || 0),
          billOfLadingNumber: importBol.trim() || null,
          issuedDate: importIssuedDate || null,
          validUntil: importValidUntil || null,
          notes: importNotes.trim() || null,
          items: validLines,
          attachments: importAttachments,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = json?.message || "Impossible d'enregistrer cette importation.";
        setImportError(msg);
        toast.error(msg);
        return;
      }
      const created = json?.permit;
      if (created) {
        setPermit(created);
        setBillOfLading(created.billOfLadingNumber || '');
        setNotes(created.endorsementNotes || '');
      }
      toast.success(
        `Importation enregistrée sous la référence ${created?.permitNumber || created?.requestNumber || ''}.`
      );
      hapticSaveLight();
      setImportOpen(false);
      resetImportForm();
      onEndorsed();
    } catch {
      const msg = "Erreur réseau lors de l'enregistrement de l'importation.";
      setImportError(msg);
      toast.error(msg);
    } finally {
      setImportSaving(false);
    }
  };

  useEffect(() => {
    if (defaultPost && (!borderPostId || (assignedBorderPostId && Number(borderPostId) !== assignedBorderPostId))) {
      setBorderPostId(String(defaultPost.id));
    }
  }, [defaultPost, borderPostId, assignedBorderPostId]);

  const lookupByCode = async (rawCode: string) => {
    const clean = rawCode.trim();
    if (!clean) return;
    setSearching(true);
    setPermit(null);
    try {
      const res = await citesFetch(`/api/cites/permits/lookup/${encodeURIComponent(clean)}`);
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Aucun permis trouvé pour ce code.');
        hapticScanError();
        return;
      }
      const p = json.permit;
      setPermit(p);
      setBillOfLading(p.billOfLadingNumber || '');
      setNotes(p.endorsementNotes || '');
      const qMap: Record<number, string> = {};
      for (const it of p.items || []) {
        qMap[it.id] = String(it.quantityEndorsed ?? it.quantityAuthorized);
      }
      setQuantities(qMap);
    } catch {
      toast.error('Erreur réseau lors de la recherche du permis.');
      hapticScanError();
    } finally {
      setSearching(false);
    }
  };

  const handleLookup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await lookupByCode(searchCode);
  };

  useEffect(() => {
    if (!scannerOpen) {
      if (qrScannerRef.current) {
        qrScannerRef.current.stop();
        qrScannerRef.current.destroy();
        qrScannerRef.current = null;
      }
      return;
    }

    setScannerError(null);
    const timer = window.setTimeout(async () => {
      const videoEl = videoRef.current;
      if (!videoEl) return;
      try {
        const scanner = new QrScanner(
          videoEl,
          (result) => {
            const scanned = typeof result === 'string' ? result : result?.data;
            if (!scanned) return;
            scanner.stop();
            scanner.destroy();
            qrScannerRef.current = null;
            setScannerOpen(false);
            setSearchCode(scanned);
            hapticScanSuccess();
            toast.success('QR Code CITES détecté !');
            void lookupByCode(scanned);
          },
          {
            preferredCamera: 'environment',
            highlightScanRegion: true,
            highlightCodeOutline: true,
          }
        );
        qrScannerRef.current = scanner;
        await scanner.start();
      } catch (err: any) {
        hapticScanError();
        setScannerError(
          err?.message || "Impossible d'accéder à la caméra. Vérifiez les permissions du navigateur ou de la tablette."
        );
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      if (qrScannerRef.current) {
        qrScannerRef.current.stop();
        qrScannerRef.current.destroy();
        qrScannerRef.current = null;
      }
    };
  }, [scannerOpen]);

  const handleConfirmEndorse = async () => {
    if (!permit) return;
    setSubmitting(true);
    try {
      const itemsPayload = (permit.items || []).map((it: any) => ({
        itemId: it.id,
        quantityEndorsed: Number(quantities[it.id] ?? 0),
      }));
      const res = await citesFetch(`/api/cites/permits/${permit.id}/endorse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          borderPostId: Number(borderPostId),
          billOfLadingNumber: billOfLading.trim() || null,
          endorsementNotes: notes.trim() || null,
          items: itemsPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || "Impossible d'imputer ce permis.");
        hapticScanError();
        return;
      }
      setPermit(json.permit);
      setConfirmOpen(false);
      hapticSaveLight();
      toast.success('Permis CITES visé et imputé en Case 14 ! Le PDF et le QR Code sont mis à jour.');
      onEndorsed();
    } catch {
      toast.error("Erreur lors de l'imputation frontalière.");
    } finally {
      setSubmitting(false);
    }
  };

  const canEndorseNow = permit && permit.status === 'ISSUED';
  const statusMeta = permit ? CITES_STATUS_META[permit.status as CitesPermitStatus] : null;
  const activePostLabel =
    borderPosts.find((bp) => String(bp.id) === String(borderPostId))?.code || defaultPost?.code || 'DEFCCS';

  const permitBodyContent = permit ? (
    <Card className="border border-slate-200/90 md:border-2 rounded-2xl md:rounded-xl shadow-xs md:shadow-none overflow-hidden bg-white">
      <CardHeader className="p-3.5 sm:p-4 pb-3 border-b bg-slate-50/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <CardTitle className="text-sm sm:text-base font-bold text-slate-900 break-all sm:break-normal">
                {permit.permitNumber || permit.requestNumber}
              </CardTitle>
              {permit.fluxCategory && permit.fluxCategory !== 'CITES' && (
                <Badge
                  variant="outline"
                  className={`${CITES_FLUX_CATEGORIES[permit.fluxCategory as CitesFluxCategory]?.badgeClass || ''} rounded-full text-[11px] whitespace-nowrap`}
                >
                  {CITES_FLUX_CATEGORIES[permit.fluxCategory as CitesFluxCategory]?.shortLabel || permit.fluxCategory}
                </Badge>
              )}
              {permit.isExternalImport && (
                <Badge variant="outline" className="bg-slate-100 text-slate-800 border-slate-300 rounded-full text-[11px] whitespace-nowrap">
                  Import ext. {permit.externalPermitNumber || ''}
                </Badge>
              )}
              {statusMeta && (
                <Badge variant="outline" className={`${statusMeta.badgeClass} rounded-full text-[11px] whitespace-nowrap`}>
                  {statusMeta.label}
                </Badge>
              )}
              <Badge variant="secondary" className="text-[11px] whitespace-nowrap">
                {CITES_PERMIT_TYPES[permit.permitType as CitesPermitType]?.label || permit.permitType}
              </Badge>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600">
              Valable jusqu'au <strong>{permit.validUntil || '-'}</strong> -{' '}
              {permit.isExternalImport ? (
                <>
                  Permis étranger : <strong>{permit.externalPermitNumber || '-'}</strong> ({permit.exporterCountry || '-'})
                </>
              ) : (
                <>
                  Signataire : <strong>{permit.signatoryName || 'Non signé'}</strong>
                </>
              )}
            </p>
          </div>
          {!permit.isExternalImport && (permit.fluxCategory || 'CITES') === 'CITES' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => generateCitesOfficialPdf(permit, 'download', authoritySettings)}
              className="h-8 text-xs whitespace-nowrap shrink-0 bg-white border-slate-300"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />
              PDF Officiel
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-3.5 sm:p-5 space-y-4 sm:space-y-5">
        {/* Alerte intégrité / statut */}
        {permit.status === 'ISSUED' && permit.integrity?.issuedIntegrityValid && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-emerald-900">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong>Signature cryptographique DEFCCS valide.</strong> Prêt pour inspection physique et imputation en Case 14.
            </span>
          </div>
        )}

        {permit.status === 'ENDORSED' && (
          <div className="rounded-xl border border-teal-300 bg-teal-50 p-3 flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-teal-900">
            <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Ce permis a déjà été <strong>visé et imputé</strong> au poste <strong>{permit.borderPostName}</strong> le{' '}
              {permit.endorsedAt ? new Date(permit.endorsedAt).toLocaleString('fr-FR') : ''} par{' '}
              <strong>{permit.endorsedByName}</strong> (LTA : {permit.billOfLadingNumber || '-'}).
            </span>
          </div>
        )}

        {!['ISSUED', 'ENDORSED'].includes(permit.status) && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-amber-900">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Ce dossier n'est pas au statut « Délivré et Signé » et ne peut pas être visé à la frontière.
            </span>
          </div>
        )}

        {/* Parties */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3 text-xs sm:text-sm">
          <div className="rounded-xl border border-slate-200 p-3 min-w-0">
            <p className="font-bold text-slate-500 uppercase text-[10px] sm:text-[11px]">Exportateur (Case 4)</p>
            <p className="font-semibold text-slate-900 break-words">{permit.exporterName}</p>
            <p className="text-slate-600 break-words">
              {permit.exporterAddress} ({permit.exporterCountry})
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 min-w-0">
            <p className="font-bold text-slate-500 uppercase text-[10px] sm:text-[11px]">Importateur (Case 3 / 3a)</p>
            <p className="font-semibold text-slate-900 break-words">{permit.importerName}</p>
            <p className="text-slate-600 break-words">
              {permit.importerAddress} ({permit.importerCountry})
            </p>
          </div>
        </div>

        {/* Photos du spécimen pour comparaison physique à la frontière (AIBD+) */}
        <CitesSpecimenPhotosGallery
          permitId={permit.id}
          attachments={permit.attachments || []}
          title="Photos de contrôle du spécimen (comparaison physique)"
        />

        {/* Saisie Case 14 & Case 15 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label className="text-xs sm:text-sm">Poste frontalier DEFCCS (Case 14) *</Label>
            <select
              disabled={!canEndorseNow}
              value={borderPostId}
              onChange={(e) => setBorderPostId(e.target.value)}
              className="w-full h-10 sm:h-9 rounded-xl sm:rounded-md border border-slate-300 bg-white px-2.5 text-sm disabled:bg-slate-100"
            >
              {borderPosts.map((bp) => (
                <option key={bp.id} value={bp.id}>
                  [{bp.code}] {bp.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs sm:text-sm">Case 15 - N° LTA / Connaissement</Label>
            <Input
              disabled={!canEndorseNow}
              value={billOfLading}
              onChange={(e) => setBillOfLading(e.target.value)}
              placeholder="Ex: LTA-057-88912345"
              className="h-10 sm:h-9 rounded-xl sm:rounded-md"
            />
          </div>
        </div>

        {/* Quantités inspectées par bloc */}
        <div className="space-y-2">
          <Label className="text-xs sm:text-sm font-bold">Quantités réellement constatées et imputées (Case 14)</Label>

          {/* Cartes tactiles mobiles (zéro débordement horizontal sur téléphone) */}
          <div className="md:hidden space-y-2.5">
            {(permit.items || []).map((it: any) => (
              <div key={it.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="h-6 w-6 rounded-md bg-teal-100 text-teal-900 font-bold text-xs flex items-center justify-center shrink-0">
                      {it.blockLabel}
                    </span>
                    <div className="min-w-0">
                      <p className="italic font-semibold text-xs text-slate-900 break-words">
                        {it.scientificName || it.declaredLabel || '-'}
                      </p>
                      <p className="text-[11px] text-slate-500 break-words">
                        {it.commonName || '-'} - {it.description}
                      </p>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px] whitespace-nowrap shrink-0 bg-white">
                    {it.appendix ? `Ann. ${it.appendix}` : 'À qualifier'} / {it.sourceCode || '-'}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                  <div className="text-xs">
                    <span className="text-[10px] uppercase text-slate-400 block">Autorisé</span>
                    <span className="font-semibold text-slate-800 tabular-nums">
                      {it.quantityAuthorized} {it.unit}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.001"
                      min="0"
                      max={it.quantityAuthorized}
                      disabled={!canEndorseNow}
                      value={quantities[it.id] ?? ''}
                      onChange={(e) => setQuantities((p) => ({ ...p, [it.id]: e.target.value }))}
                      className="w-24 h-10 rounded-xl bg-white text-right font-bold text-sm"
                    />
                    <span className="text-xs text-slate-600 font-medium shrink-0">{it.unit}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Tableau complet tablette & ordinateur */}
          <div className="hidden md:block overflow-x-auto rounded-lg border">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left">Bloc</th>
                  <th className="px-3 py-2 text-left">Espèce et Description</th>
                  <th className="px-3 py-2 text-center">Ann. / Src</th>
                  <th className="px-3 py-2 text-right">Quantité autorisée</th>
                  <th className="px-3 py-2 text-right w-44">Quantité imputée (Case 14)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(permit.items || []).map((it: any) => (
                  <tr key={it.id}>
                    <td className="px-3 py-2 font-bold">{it.blockLabel}</td>
                    <td className="px-3 py-2">
                      <div className="italic font-semibold">{it.scientificName || it.declaredLabel || '-'}</div>
                      <div className="text-xs text-slate-500">
                        {it.commonName || '-'} - {it.description}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Badge variant="outline">
                        {it.appendix ? `Ann. ${it.appendix}` : 'À qualifier'} / {it.sourceCode || '-'}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {it.quantityAuthorized} {it.unit}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Input
                          type="number"
                          step="0.001"
                          min="0"
                          max={it.quantityAuthorized}
                          disabled={!canEndorseNow}
                          value={quantities[it.id] ?? ''}
                          onChange={(e) => setQuantities((p) => ({ ...p, [it.id]: e.target.value }))}
                          className="w-24 h-8 text-right font-bold"
                        />
                        <span className="text-xs text-slate-500 shrink-0">{it.unit}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-1">
          <Label className="text-xs sm:text-sm">Observations d'inspection (optionnel)</Label>
          <Textarea
            rows={2}
            disabled={!canEndorseNow}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ex: Contrôle physique conforme des bagues / scellés au fret AIBD."
            className="rounded-xl sm:rounded-md"
          />
        </div>

        {canEndorseNow && (
          <div className="flex justify-end pt-2 border-t">
            <Button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="w-full sm:w-auto h-11 sm:h-9 rounded-xl sm:rounded-md bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4 mr-1.5 shrink-0" />
              Viser et Imputer (Case 14)
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  ) : mobileLocked ? (
    <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center space-y-3 shadow-xs">
      <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-800 border border-teal-200/80 mx-auto flex items-center justify-center">
        <QrCode className="w-6 h-6" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-bold text-slate-900">Prêt pour le contrôle frontalier</p>
        <p className="text-xs text-slate-500 max-w-xs mx-auto">
          Scannez le QR Code en Case 13 d&apos;un permis CITES ou saisissez son numéro pour vérifier son authenticité et valider le passage.
        </p>
      </div>
      <Button
        type="button"
        onClick={() => setScannerOpen(true)}
        className="h-10 px-5 rounded-xl bg-teal-800 hover:bg-teal-900 text-white text-xs font-semibold whitespace-nowrap"
      >
        <Camera className="w-4 h-4 mr-1.5" />
        Ouvrir le scanner QR
      </Button>
    </div>
  ) : null;

  return (
    <div
      className={
        mobileLocked
          ? 'w-full max-w-4xl mx-auto flex-1 min-h-0 flex flex-col gap-2.5 md:block md:space-y-4 min-w-0'
          : 'w-full max-w-4xl mx-auto space-y-4 min-w-0'
      }
    >
      {/* En-tête mobile bancaire fixe (ne défile pas) */}
      <div className="md:hidden shrink-0 rounded-2xl bg-gradient-to-br from-teal-800 via-teal-900 to-slate-900 text-white p-3.5 shadow-md space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-teal-200 font-semibold">
              Contrôle Frontalier DEFCCS
            </p>
            <p className="text-sm font-bold truncate flex items-center gap-1.5">
              <PlaneTakeoff className="w-4 h-4 text-emerald-300 shrink-0" />
              Guichet Visa (Cases 14 et 15)
            </p>
          </div>
          <Badge className="bg-white/15 text-white border-white/20 text-[10px] whitespace-nowrap shrink-0">
            {activePostLabel}
          </Badge>
        </div>

        <form onSubmit={handleLookup} className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchCode}
                onChange={(e) => setSearchCode(e.target.value)}
                placeholder="N° permis (SN-2026-...) ou jeton QR"
                className="pl-9 h-10 rounded-xl bg-white text-slate-900 border-0 text-sm"
              />
            </div>
            <Button
              type="submit"
              disabled={searching || !searchCode.trim()}
              className="h-10 px-3.5 rounded-xl bg-white hover:bg-teal-50 text-teal-950 font-semibold text-xs whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4 mr-1.5 shrink-0" />
              {searching ? '...' : 'Charger'}
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={() => {
                setImportError(null);
                setImportOpen(true);
              }}
              className="flex-1 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 font-semibold text-xs whitespace-nowrap"
            >
              <FilePlus2 className="w-3.5 h-3.5 mr-1.5 shrink-0" />
              Importer (ext.)
            </Button>
            {permit && (
              <Button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="flex-1 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-xs whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                Scanner QR
              </Button>
            )}
          </div>
        </form>
      </div>

      {/* En-tête desktop classique */}
      <Card className="hidden md:block border-teal-200 bg-gradient-to-r from-teal-50/80 to-white">
        <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="min-w-0">
            <CardTitle className="text-base flex items-center gap-2 text-teal-950">
              <PlaneTakeoff className="w-5 h-5 text-teal-700 shrink-0" />
              Guichet Contrôle Frontalier DEFCCS - Visa et Imputation (Cases 14 et 15)
            </CardTitle>
            <CardDescription className="mt-1">
              Scannez le QR Code du permis (ou saisissez le numéro ex: <code>SN-2026-EXP-00001</code>) pour contrôler la cargaison à l'AIBD ou au poste frontalier et imputer les quantités réelles.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setImportError(null);
              setImportOpen(true);
            }}
            className="border-teal-300 bg-white text-teal-900 hover:bg-teal-50 whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="w-4 h-4 mr-1.5 text-teal-700" />
            Enregistrer une importation
          </Button>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLookup} className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchCode}
                onChange={(e) => setSearchCode(e.target.value)}
                placeholder="Coller le lien QR, le jeton ou le N° de permis (SN-2026-...)"
                className="pl-9 bg-white"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setScannerOpen(true)}
              className="border-teal-300 text-teal-900 bg-white hover:bg-teal-50 whitespace-nowrap shrink-0"
            >
              <Camera className="w-4 h-4 mr-1.5 text-teal-700" />
              Scanner QR
            </Button>
            <Button
              type="submit"
              disabled={searching || !searchCode.trim()}
              className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4 mr-1.5" />
              {searching ? 'Recherche...' : 'Charger le permis'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Seule la fiche du permis contrôlé défile sur mobile (avec effet natif de fin de défilement) */}
      {mobileLocked ? (
        <CitesMobileScrollArea
          className="md:hidden"
          itemCount={permit ? 1 : 0}
          endLabel="Fin du contrôle Case 14"
          contentClassName="pb-6 pt-0.5"
        >
          {permitBodyContent}
        </CitesMobileScrollArea>
      ) : (
        <div className="md:hidden">{permitBodyContent}</div>
      )}
      <div className="hidden md:block">{permitBodyContent}</div>

      <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain p-4 rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Camera className="w-4 h-4 text-teal-700 shrink-0" />
              Scanner le QR Code du Permis CITES
            </DialogTitle>
            <DialogDescription className="text-xs">
              Placez le QR Code situé en Case 13 du permis CITES devant la caméra de votre tablette ou téléphone.
            </DialogDescription>
          </DialogHeader>
          <div className="relative w-full aspect-[4/3] bg-black rounded-xl overflow-hidden flex items-center justify-center">
            <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
            {scannerError && (
              <div className="absolute inset-0 bg-slate-900/90 text-white p-4 flex flex-col items-center justify-center text-center gap-2 text-xs">
                <AlertTriangle className="w-7 h-7 text-amber-400" />
                <p>{scannerError}</p>
              </div>
            )}
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={() => setScannerOpen(false)} className="whitespace-nowrap">
              Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          if (!importSaving) {
            setImportOpen(open);
            if (!open) setImportError(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-y-contain p-4 sm:p-6 rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-base">
              <FilePlus2 className="w-4 h-4 text-teal-700 shrink-0" />
              Enregistrer une importation étrangère
            </DialogTitle>
            <DialogDescription className="text-xs">
              Réservé aux permis et autorisations émis par un pays tiers arrivant au Sénégal (les permis nationaux suivent exclusivement le circuit numérique).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitExternalImport} className="space-y-4 mt-2">
            {importError && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{importError}</span>
              </div>
            )}

            {/* Choix du flux */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Catégorie du flux *</Label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(['CITES', 'HORS_CITES', 'ARTS_DIVERS'] as CitesFluxCategory[]).map((cat) => {
                  const meta = CITES_FLUX_CATEGORIES[cat];
                  const active = importFlux === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setImportFlux(cat)}
                      className={`text-left rounded-xl border p-2.5 transition-colors ${
                        active
                          ? 'border-teal-700 bg-teal-50 ring-1 ring-teal-700'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-slate-900">{meta.shortLabel}</span>
                        <Badge variant="outline" className={`${meta.badgeClass} text-[10px] px-1.5 py-0`}>
                          {meta.code}
                        </Badge>
                      </div>
                      <p className="text-[10px] text-slate-600 mt-1 line-clamp-2">{meta.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Identification du permis étranger & anti-doublon */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">N° du permis / autorisation étranger *</Label>
                <Input
                  required
                  value={importExtPermitNum}
                  onChange={(e) => setImportExtPermitNum(e.target.value)}
                  placeholder="Ex: FR-2026-IMP-00412"
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Pays d&apos;origine / exportateur *</Label>
                <Input
                  required
                  value={importExpCountry}
                  onChange={(e) => setImportExpCountry(e.target.value)}
                  placeholder="Ex: France, Maroc, Guinée..."
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Importateur au Sénégal *</Label>
                <Input
                  required
                  value={importImpName}
                  onChange={(e) => setImportImpName(e.target.value)}
                  placeholder="Nom ou société importatrice"
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Exportateur (optionnel)</Label>
                <Input
                  value={importExpName}
                  onChange={(e) => setImportExpName(e.target.value)}
                  placeholder="Nom de l'expéditeur étranger"
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Poste frontalier DEFCCS *</Label>
                <select
                  required
                  value={importPostId}
                  onChange={(e) => setImportPostId(e.target.value)}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  {borderPosts.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      [{bp.code}] {bp.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">N° LTA / Connaissement</Label>
                <Input
                  value={importBol}
                  onChange={(e) => setImportBol(e.target.value)}
                  placeholder="Ex: LTA-057-88912345"
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date d&apos;émission étrangère</Label>
                <DatePickerInput value={importIssuedDate} onChange={setImportIssuedDate} className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date d&apos;expiration (optionnel)</Label>
                <DatePickerInput value={importValidUntil} onChange={setImportValidUntil} className="h-9 text-sm" />
              </div>
            </div>

            {/* Lignes de spécimens / produits */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">Spécimens / produits importés *</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setImportLines((prev) => [...prev, emptyImportLine()])}
                  className="h-7 px-2 text-xs whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Ajouter une ligne
                </Button>
              </div>

              <div className="space-y-2">
                {importLines.map((line, idx) => {
                  const catalogForFlux =
                    importFlux === 'CITES' ? [] : products.filter((p) => p.fluxCategory === importFlux);
                  return (
                  <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                    {catalogForFlux.length > 0 && (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const picked = catalogForFlux.find((p) => String(p.id) === e.target.value);
                          if (!picked) return;
                          setImportLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, declaredLabel: picked.label, unit: picked.defaultUnit || l.unit }
                                : l
                            )
                          );
                        }}
                        className="w-full h-8 rounded-md border border-teal-200 bg-teal-50/50 px-2 text-xs text-teal-950"
                      >
                        <option value="">Sélection rapide depuis le catalogue normalisé...</option>
                        {catalogForFlux.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} ({p.defaultUnit})
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-5">
                        <Input
                          placeholder="Nom espèce ou produit *"
                          value={line.declaredLabel}
                          onChange={(e) =>
                            setImportLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, declaredLabel: e.target.value } : l))
                            )
                          }
                          className="h-8 text-xs bg-white"
                        />
                      </div>
                      <div className={importFlux === 'CITES' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                        <Input
                          type="number"
                          inputMode="decimal"
                          step="0.001"
                          min="0"
                          placeholder="Qté *"
                          value={line.quantity}
                          onChange={(e) =>
                            setImportLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l))
                            )
                          }
                          className="h-8 text-xs bg-white text-right"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <select
                          value={line.unit}
                          onChange={(e) =>
                            setImportLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, unit: e.target.value } : l))
                            )
                          }
                          className="w-full h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                        >
                          {CITES_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                      {importFlux === 'CITES' && (
                        <div className="sm:col-span-2">
                          <select
                            value={line.appendix}
                            onChange={(e) =>
                              setImportLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx ? { ...l, appendix: e.target.value as '' | 'I' | 'II' | 'III' } : l
                                )
                              )
                            }
                            className="w-full h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                          >
                            <option value="">Annexe</option>
                            <option value="I">Ann. I</option>
                            <option value="II">Ann. II</option>
                            <option value="III">Ann. III</option>
                          </select>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        placeholder="Description / conditionnement (ex. ailerons séchés, colis scellé...)"
                        value={line.description}
                        onChange={(e) =>
                          setImportLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l))
                          )
                        }
                        className="h-8 text-xs bg-white flex-1"
                      />
                      {importLines.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setImportLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="h-8 w-8 p-0 text-red-600 hover:bg-red-50 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>

            {/* Photos / pièces justificatives (compression WebP automatique) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold">
                  Photos du permis et justificatifs ({importAttachments.length}/8)
                </Label>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-medium cursor-pointer whitespace-nowrap">
                    <Camera className="w-3.5 h-3.5" />
                    <span>Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        void handleImportFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Fichier / PDF</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleImportFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
              {compressingPhoto && (
                <p className="text-[11px] text-teal-700">Optimisation des images en WebP en cours...</p>
              )}
              {importAttachments.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {importAttachments.map((att, idx) => (
                    <div key={idx} className="relative rounded-lg border border-slate-200 bg-white p-1.5 flex flex-col gap-1">
                      {att.mimeType.startsWith('image/') ? (
                        <img
                          src={att.fileData}
                          alt={att.fileName}
                          className="w-full h-20 object-cover rounded"
                        />
                      ) : (
                        <div className="w-full h-20 rounded bg-slate-100 flex items-center justify-center text-[10px] font-bold text-slate-600">
                          PDF
                        </div>
                      )}
                      <span className="text-[10px] text-slate-600 truncate">{att.fileName}</span>
                      <button
                        type="button"
                        onClick={() => setImportAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 right-1 h-5 w-5 rounded-full bg-red-600 text-white flex items-center justify-center shadow"
                        aria-label="Retirer la pièce"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Observations d&apos;inspection (optionnel)</Label>
              <Textarea
                rows={2}
                value={importNotes}
                onChange={(e) => setImportNotes(e.target.value)}
                placeholder="Ex: Document original vérifié à l'arrivée fret AIBD, scellés conformes."
                className="text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button
                type="button"
                variant="outline"
                disabled={importSaving}
                onClick={() => setImportOpen(false)}
                className="whitespace-nowrap"
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={importSaving || compressingPhoto}
                className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4 mr-1.5" />
                {importSaving ? 'Enregistrement...' : "Enregistrer l'importation"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] overflow-y-auto rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer l'imputation frontalière (Case 14)</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action est définitive (permis à usage unique CITES). Le permis{' '}
              <strong>{permit?.permitNumber}</strong> sera scellé numériquement avec les quantités constatées et son QR Code affichera immédiatement l'imputation aux autorités étrangères.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting}
              onClick={handleConfirmEndorse}
              className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
            >
              {submitting ? 'Imputation...' : 'Confirmer le visa'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
