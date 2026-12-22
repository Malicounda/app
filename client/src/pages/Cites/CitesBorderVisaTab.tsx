import { citesFetch } from '@/lib/citesFetch';
import { generateCitesOfficialPdf } from '@/lib/citesOfficialPdf';
import CitesSpecimenPhotosGallery from './CitesSpecimenPhotosGallery';
import CitesMobileScrollArea from './CitesMobileScrollArea';
import { CITES_PERMIT_TYPES, CITES_STATUS_META, type CitesPermitStatus, type CitesPermitType } from '@shared/cites';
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Camera, CheckCircle2, Download, PlaneTakeoff, QrCode, Search, ShieldCheck } from 'lucide-react';
import QrScanner from 'qr-scanner';
import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

interface BorderPostOption {
  id: number;
  code: string;
  name: string;
  postType: string;
  isDefault: boolean;
}

interface CitesBorderVisaTabProps {
  borderPosts: BorderPostOption[];
  assignedBorderPostId?: number | null;
  authoritySettings?: any | null;
  mobileLocked?: boolean;
  onEndorsed: () => void;
}

export default function CitesBorderVisaTab({
  borderPosts,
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
        return;
      }
      setPermit(json.permit);
      setConfirmOpen(false);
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
              Valable jusqu'au <strong>{permit.validUntil || '-'}</strong> • Signataire :{' '}
              <strong>{permit.signatoryName || 'Non signé'}</strong>
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => generateCitesOfficialPdf(permit, 'download', authoritySettings)}
            className="h-8 text-xs whitespace-nowrap shrink-0 bg-white border-slate-300"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            PDF Officiel
          </Button>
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
              Ce dossier n'est pas au statut « Délivré &amp; Signé » et ne peut pas être visé à la frontière.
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
          <Label className="text-xs sm:text-sm font-bold">Quantités réellement constatées &amp; imputées (Case 14)</Label>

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
                  <th className="px-3 py-2 text-left">Espèce &amp; Description</th>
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
              Guichet Visa (Cases 14 &amp; 15)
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
          {permit && (
            <Button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="w-full h-9 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-xs whitespace-nowrap"
            >
              <Camera className="w-4 h-4 mr-1.5 shrink-0" />
              Scanner un autre QR
            </Button>
          )}
        </form>
      </div>

      {/* En-tête desktop classique */}
      <Card className="hidden md:block border-teal-200 bg-gradient-to-r from-teal-50/80 to-white">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2 text-teal-950">
            <PlaneTakeoff className="w-5 h-5 text-teal-700 shrink-0" />
            Guichet Contrôle Frontalier DEFCCS - Visa &amp; Imputation (Cases 14 &amp; 15)
          </CardTitle>
          <CardDescription>
            Scannez le QR Code du permis (ou saisissez le numéro ex: <code>SN-2026-EXP-00001</code>) pour contrôler la cargaison à l'AIBD ou au poste frontalier et imputer les quantités réelles.
          </CardDescription>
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
