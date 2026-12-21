import { useAuth } from '@/contexts/AuthContext';
import { resolveApiUrl } from '@/utils/environment';
import { generateCitesOfficialPdf, type CitesPdfVersion } from '@/lib/citesOfficialPdf';
import { CITES_PERMIT_TYPES, CITES_PURPOSE_CODES, CITES_STATUS_META, type CitesPermitStatus, type CitesPermitType, type CitesPurposeCode } from '@shared/cites';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  Globe,
  Loader2,
  PlaneTakeoff,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useRoute } from 'wouter';
import { toast } from 'sonner';

interface VerifyResponse {
  valid: boolean;
  verdict: 'VALID_ISSUED' | 'VALID_ENDORSED' | 'EXPIRED' | 'CANCELLED' | 'TAMPERED' | 'IN_PROGRESS' | 'NOT_FOUND' | 'NOT_ISSUED' | 'INVALID' | 'ERROR';
  message?: string;
  verifiedAt?: string;
  authority?: any;
  permit?: any;
}

interface CitesPublicVerifyPageProps {
  embedded?: boolean;
  params?: Record<string, string | undefined>;
}

export default function CitesPublicVerifyPage({ embedded = false }: CitesPublicVerifyPageProps) {
  const { isAuthenticated } = useAuth();
  const [, params] = useRoute('/verify/cites/:token');
  const initialToken = embedded ? '' : params?.token || '';

  const [queryInput, setQueryInput] = useState(initialToken);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [pdfVersion, setPdfVersion] = useState<'signed' | 'endorsed'>('endorsed');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  const runVerify = async (tokenOrNumber: string) => {
    const clean = tokenOrNumber.trim();
    if (!clean) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch(resolveApiUrl(`/api/public/cites/verify/${encodeURIComponent(clean)}`));
      const data: VerifyResponse = await res.json();
      setResult(data);
      const hasEndorsement = Boolean(data?.permit?.endorsedAt || data?.permit?.status === 'ENDORSED');
      setPdfVersion(hasEndorsement ? 'endorsed' : 'signed');
    } catch {
      setResult({
        valid: false,
        verdict: 'ERROR',
        message: 'Impossible de contacter le registre officiel DEFCCS Sénégal.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialToken) {
      setQueryInput(initialToken);
      void runVerify(initialToken);
    }
  }, [initialToken]);

  const permit = result?.permit;
  const hasEndorsement = Boolean(permit?.endorsedAt || permit?.status === 'ENDORSED');
  const canGeneratePdf = Boolean(permit?.permitNumber && result?.verdict !== 'TAMPERED');
  const activeVersion: CitesPdfVersion = hasEndorsement ? pdfVersion : 'signed';
  const directPdfToken = permit?.verificationToken || permit?.permitNumber || '';
  const directPdfInlineUrl =
    canGeneratePdf && directPdfToken
      ? resolveApiUrl(
          `/api/public/cites/verify/${encodeURIComponent(directPdfToken)}/pdf?version=${encodeURIComponent(activeVersion)}`
        )
      : null;
  const directPdfDownloadUrl = directPdfInlineUrl ? `${directPdfInlineUrl}&download=1` : null;

  // Générer automatiquement l'aperçu PDF officiel signé (et post-imputation si disponible) dès lecture du QR
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    if (!canGeneratePdf || !permit) {
      setPdfBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    const activeVersion: CitesPdfVersion = hasEndorsement ? pdfVersion : 'signed';
    setPdfLoading(true);
    generateCitesOfficialPdf(permit, 'blob', result?.authority || null, activeVersion)
      .then((blob) => {
        if (cancelled || !(blob instanceof Blob)) return;
        createdUrl = URL.createObjectURL(blob);
        setPdfBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      })
      .catch(() => {
        if (!cancelled) {
          setPdfBlobUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setPdfLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [permit, result?.authority, result?.verdict, pdfVersion, canGeneratePdf, hasEndorsement]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runVerify(queryInput);
  };

  const handleDownloadPdf = async (versionOverride?: CitesPdfVersion) => {
    if (!result?.permit) return;
    setDownloading(true);
    try {
      const targetVersion: CitesPdfVersion =
        versionOverride ?? (hasEndorsement ? pdfVersion : 'signed');
      await generateCitesOfficialPdf(result.permit, 'download', result.authority || null, targetVersion);
    } catch {
      toast.error('Impossible de générer le PDF officiel.');
    } finally {
      setDownloading(false);
    }
  };

  const verifyContent = (
    <div className="w-full max-w-4xl mx-auto space-y-5 min-w-0">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm sm:text-base flex items-center gap-2">
            <QrCode className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Vérifier un permis CITES / Verify a CITES Permit</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col sm:flex-row gap-2.5">
            <Input
              autoComplete="off"
              spellCheck={false}
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Numéro de permis (ex: SN-2026-EXP-00001) ou code QR..."
              className="flex-1 min-w-0 h-11 sm:h-10 rounded-xl bg-slate-50/70 focus:bg-white text-sm"
            />
            <Button
              type="submit"
              disabled={loading || !queryInput.trim()}
              className="h-11 sm:h-10 rounded-xl bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap shrink-0 px-5"
            >
              <Search className="w-4 h-4 mr-1.5" />
              {loading ? 'Vérification...' : 'Vérifier'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {result && (
        <Card className="overflow-hidden border-2">
          {/* Bandeau Verdict bilingue FR / EN */}
          <div
            className={`px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
              result.verdict === 'VALID_ENDORSED'
                ? 'bg-teal-800 text-white'
                : result.verdict === 'VALID_ISSUED'
                  ? 'bg-emerald-700 text-white'
                  : result.verdict === 'IN_PROGRESS'
                    ? 'bg-blue-700 text-white'
                    : result.verdict === 'EXPIRED'
                      ? 'bg-amber-600 text-white'
                      : 'bg-red-700 text-white'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {result.verdict === 'VALID_ENDORSED' || result.verdict === 'VALID_ISSUED' ? (
                <CheckCircle2 className="w-6 h-6 shrink-0" />
              ) : result.verdict === 'IN_PROGRESS' || result.verdict === 'EXPIRED' ? (
                <AlertTriangle className="w-6 h-6 shrink-0" />
              ) : result.verdict === 'TAMPERED' ? (
                <ShieldAlert className="w-6 h-6 shrink-0" />
              ) : (
                <XCircle className="w-6 h-6 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="font-bold text-sm sm:text-base">
                  {result.verdict === 'VALID_ENDORSED' &&
                    'PERMIS AUTHENTIQUE - VISÉ & IMPUTÉ À LA FRONTIÈRE (CASE 14) / AUTHENTIC & ENDORSED'}
                  {result.verdict === 'VALID_ISSUED' &&
                    'PERMIS CITES AUTHENTIQUE ET VALIDE / AUTHENTIC & VALID CITES PERMIT'}
                  {result.verdict === 'IN_PROGRESS' &&
                    `DOSSIER EN COURS - STATUT : ${CITES_STATUS_META[permit?.status as CitesPermitStatus]?.label?.toUpperCase() || permit?.status || 'EN INSTRUCTION'}`}
                  {result.verdict === 'EXPIRED' && 'PERMIS EXPIRÉ / EXPIRED PERMIT'}
                  {result.verdict === 'CANCELLED' && 'PERMIS ANNULÉ / CANCELLED PERMIT'}
                  {result.verdict === 'TAMPERED' && 'ALERTE INTÉGRITÉ : SCEAU CRYPTOGRAPHIQUE INVALIDE'}
                  {(result.verdict === 'NOT_FOUND' ||
                    result.verdict === 'NOT_ISSUED' ||
                    result.verdict === 'INVALID' ||
                    result.verdict === 'ERROR') &&
                    (result.message || 'PERMIS INTROUVABLE / INVALID PERMIT')}
                </p>
                {(permit?.permitNumber || permit?.requestNumber) && (
                  <p className="text-xs opacity-90">
                    {permit.permitNumber ? `N° ${permit.permitNumber}` : `Demande ${permit.requestNumber}`}
                    {permit.exporterName ? ` • Expéditeur : ${permit.exporterName}` : ''}
                    {permit.issuedAt
                      ? ` • Émis le ${new Date(permit.issuedAt).toLocaleDateString('fr-FR')}`
                      : ' • Non encore délivré'}
                    {permit.validUntil ? ` • Valable jusqu'au ${permit.validUntil}` : ''}
                    {permit.securityStampNumber ? ` • Timbre : ${permit.securityStampNumber}` : ''}
                  </p>
                )}
              </div>
            </div>

            {canGeneratePdf && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  onClick={() => void handleDownloadPdf()}
                  disabled={downloading}
                  className="bg-white text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4 mr-1.5" />
                  {downloading
                    ? 'PDF...'
                    : hasEndorsement && pdfVersion === 'endorsed'
                      ? 'Télécharger PDF imputé'
                      : 'Télécharger PDF signé'}
                </Button>
              </div>
            )}
          </div>

          {permit && (
            <CardContent className="p-4 sm:p-6 space-y-5">
              {/* Aperçu direct du PDF officiel signé (et version mise à jour post-imputation si imputé) */}
              {canGeneratePdf && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-teal-950 flex items-center gap-1.5">
                        <FileCheck2 className="w-4 h-4 text-teal-700 shrink-0" />
                        <span>Permis électronique officiel (PDF vérifié) / Official Electronic Permit</span>
                      </h3>
                      <p className="text-[11px] text-teal-800">
                        Document généré en direct depuis le registre cryptographique DEFCCS Sénégal (numéro, validité, quantités autorisées &amp; réelles, signature habilitée).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {directPdfInlineUrl && (
                        <a
                          href={directPdfInlineUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center h-8 px-3 rounded-md text-xs font-medium bg-white border border-teal-300 text-teal-900 hover:bg-teal-50 whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                          Ouvrir le PDF
                        </a>
                      )}
                      {directPdfDownloadUrl ? (
                        <a
                          href={directPdfDownloadUrl}
                          download
                          className="inline-flex items-center justify-center h-8 px-3 rounded-md text-xs font-medium bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5 mr-1.5" />
                          Télécharger PDF
                        </a>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void handleDownloadPdf()}
                          disabled={downloading}
                          className="h-8 text-xs bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5 mr-1.5" />
                          Télécharger PDF
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Sélecteur des 2 versions dès que le permis a été imputé à la frontière (Cases 14 & 15) */}
                  {hasEndorsement && (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={pdfVersion === 'endorsed' ? 'default' : 'outline'}
                        onClick={() => setPdfVersion('endorsed')}
                        className={`h-8 text-xs whitespace-nowrap ${
                          pdfVersion === 'endorsed'
                            ? 'bg-teal-800 hover:bg-teal-900 text-white'
                            : 'bg-white text-slate-700'
                        }`}
                      >
                        <PlaneTakeoff className="w-3.5 h-3.5 mr-1.5" />
                        Version mise à jour après imputation (Cases 14 &amp; 15)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={pdfVersion === 'signed' ? 'default' : 'outline'}
                        onClick={() => setPdfVersion('signed')}
                        className={`h-8 text-xs whitespace-nowrap ${
                          pdfVersion === 'signed'
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'bg-white text-slate-700'
                        }`}
                      >
                        <FileCheck2 className="w-3.5 h-3.5 mr-1.5" />
                        Permis signé initial (Case 13)
                      </Button>
                    </div>
                  )}

                  {/* Visionneuse PDF intégrée (PDF direct HTTPS sur desktop + boutons natifs plein écran 1 clic sur smartphone) */}
                  <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <div className="sm:hidden p-4 text-center space-y-2.5 bg-gradient-to-b from-teal-50/50 to-white">
                      <div className="w-11 h-11 rounded-2xl bg-teal-100 text-teal-800 mx-auto flex items-center justify-center">
                        <FileCheck2 className="w-5 h-5" />
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-sm font-bold text-slate-900">
                          Permis officiel N° {permit.permitNumber}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {hasEndorsement && pdfVersion === 'endorsed'
                            ? 'Version à jour après imputation frontalière (Cases 14 & 15).'
                            : 'Version officielle signée électroniquement (Case 13).'}
                        </p>
                      </div>
                      <div className="flex flex-col gap-2 pt-1">
                        {directPdfInlineUrl && (
                          <a
                            href={directPdfInlineUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center h-10 px-4 rounded-xl text-xs font-semibold bg-teal-800 hover:bg-teal-900 text-white shadow-xs"
                          >
                            <ExternalLink className="w-4 h-4 mr-1.5" />
                            Afficher le PDF officiel
                          </a>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleDownloadPdf()}
                          disabled={downloading}
                          className="h-10 rounded-xl text-xs border-teal-300 text-teal-900 bg-white"
                        >
                          <Download className="w-4 h-4 mr-1.5" />
                          {downloading ? 'Téléchargement...' : 'Télécharger une copie PDF'}
                        </Button>
                      </div>
                    </div>

                    <div className="hidden sm:block">
                      {directPdfInlineUrl ? (
                        <iframe
                          title={`Permis CITES officiel ${permit.permitNumber}`}
                          src={`${directPdfInlineUrl}#toolbar=1&navpanes=0&view=FitH`}
                          className="w-full h-[560px] border-0"
                        />
                      ) : pdfLoading ? (
                        <div className="h-[520px] flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                          <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                          <span>Génération du permis CITES officiel signé...</span>
                        </div>
                      ) : pdfBlobUrl ? (
                        <iframe
                          title={`Permis CITES officiel ${permit.permitNumber}`}
                          src={`${pdfBlobUrl}#toolbar=1&navpanes=0&view=FitH`}
                          className="w-full h-[560px] border-0"
                        />
                      ) : (
                        <div className="p-6 text-center text-xs text-slate-600 space-y-2">
                          <p>Utilisez le bouton « Télécharger PDF » pour consulter le permis officiel signé.</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Informations principales Cases 1-6 + Signature électronique habilitée (Case 13) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="rounded-lg border bg-white p-3 space-y-1">
                  <p className="text-xs font-semibold text-slate-500 uppercase">
                    Case 1 &amp; 2 - Type, Émission &amp; Validité
                  </p>
                  <p className="font-bold text-slate-900">
                    {CITES_PERMIT_TYPES[permit.permitType as CitesPermitType]?.label || permit.permitType}
                    {permit.otherPermitType ? ` (${permit.otherPermitType})` : ''}
                  </p>
                  <p className="text-xs text-slate-600">
                    Date d&apos;émission :{' '}
                    <strong className="text-slate-900">
                      {permit.issuedAt ? new Date(permit.issuedAt).toLocaleDateString('fr-FR') : 'En attente'}
                    </strong>
                  </p>
                  <p className="text-xs text-slate-600">
                    Valable jusqu&apos;au : <strong className="text-slate-900">{permit.validUntil || '-'}</strong>
                  </p>
                  <p className="text-xs text-slate-600">
                    But (5a) :{' '}
                    <strong>
                      {CITES_PURPOSE_CODES[permit.purposeCode as CitesPurposeCode]?.label || permit.purposeCode}
                    </strong>
                  </p>
                </div>

                <div className="rounded-lg border bg-white p-3 space-y-2">
                  <p className="text-xs font-semibold text-slate-500 uppercase">
                    Case 13 - Signature électronique habilitée (DEFCCS)
                  </p>
                  <p className="font-bold text-slate-900">
                    {CITES_STATUS_META[permit.status as CitesPermitStatus]?.label || permit.status}
                  </p>
                  {permit.signatoryName ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs text-slate-700">
                          Signataire habilité : <strong>{permit.signatoryName}</strong>
                        </p>
                        <p className="text-[11px] text-slate-500">{permit.signatoryTitle || 'DEFCCS Sénégal'}</p>
                        <p className="text-[11px] text-slate-500">
                          Délivré à {permit.issuePlace || 'Dakar'} le{' '}
                          {permit.issuedAt ? new Date(permit.issuedAt).toLocaleDateString('fr-FR') : '-'}
                        </p>
                      </div>
                      {(permit.signatureImage || permit.stampImage) && (
                        <div className="flex items-center gap-2 shrink-0">
                          {permit.signatureImage && (
                            <img
                              src={permit.signatureImage}
                              alt="Signature officielle DEFCCS"
                              className="h-10 max-w-[96px] object-contain border rounded bg-slate-50 p-1"
                            />
                          )}
                          {permit.stampImage && (
                            <img
                              src={permit.stampImage}
                              alt="Cachet officiel DEFCCS"
                              className="h-10 w-10 object-contain border rounded bg-slate-50 p-0.5"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600">
                      Non encore signé ni délivré (suivi temps réel).
                    </p>
                  )}
                </div>

                <div className="rounded-lg border bg-white p-3 space-y-1">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Case 3 / 3a - Importateur</p>
                  <p className="font-semibold text-slate-900">{permit.importerName}</p>
                  <p className="text-xs text-slate-600">{permit.importerAddress}</p>
                  <Badge variant="outline" className="text-xs">{permit.importerCountry}</Badge>
                </div>

                <div className="rounded-lg border bg-white p-3 space-y-1">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Case 4 - Exportateur</p>
                  <p className="font-semibold text-slate-900">{permit.exporterName}</p>
                  <p className="text-xs text-slate-600">{permit.exporterAddress}</p>
                  <Badge variant="outline" className="text-xs">{permit.exporterCountry}</Badge>
                </div>
              </div>

              {/* Tableau des spécimens : Quantités autorisées vs Quantités réellement exportées/importées (Case 14) */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Spécimens autorisés &amp; Quantités réellement exportées / réexportées / importées (Cases 7-11 &amp; 14)
                </h3>
                <div className="overflow-x-auto rounded-lg border bg-white">
                  <table className="w-full text-xs sm:text-sm">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 text-left">Bloc</th>
                        <th className="px-3 py-2 text-left">Espèce (7/8)</th>
                        <th className="px-3 py-2 text-left">Description (9)</th>
                        <th className="px-3 py-2 text-center">Ann. / Src (10)</th>
                        <th className="px-3 py-2 text-right">Autorisé (11)</th>
                        <th className="px-3 py-2 text-right">Réel imputé (14)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(permit.items || []).map((it: any) => (
                        <tr key={it.id}>
                          <td className="px-3 py-2 font-bold">{it.blockLabel}</td>
                          <td className="px-3 py-2">
                            {it.scientificName ? (
                              <>
                                <div className="italic font-semibold text-slate-900">{it.scientificName}</div>
                                <div className="text-xs text-slate-500">{it.commonName}</div>
                              </>
                            ) : (
                              <div className="font-medium text-amber-800">
                                {it.declaredLabel || "Espèce en cours d'identification DEFCCS"}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{it.description}</td>
                          <td className="px-3 py-2 text-center">
                            {it.appendix ? (
                              <Badge variant="outline">Ann. {it.appendix} / {it.sourceCode || '-'}</Badge>
                            ) : (
                              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                                À qualifier
                              </Badge>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold">
                            {it.quantityAuthorized} {it.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-teal-800">
                            {it.quantityEndorsed !== null && it.quantityEndorsed !== undefined
                              ? `${it.quantityEndorsed} ${it.unit}`
                              : 'En attente'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Bloc Imputation Frontalière Case 14 / 15 */}
              {permit.endorsedAt && (
                <div className="rounded-lg border border-teal-300 bg-teal-50/70 p-4 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-teal-900 text-sm">
                    <PlaneTakeoff className="w-4 h-4 shrink-0" />
                    <span>Visa &amp; Imputation Frontalière (Cases 14 &amp; 15)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-teal-950">
                    <div>
                      <span className="text-teal-700">Poste DEFCCS :</span> <strong>{permit.borderPostName}</strong>
                    </div>
                    <div>
                      <span className="text-teal-700">Date &amp; Agent :</span>{' '}
                      <strong>
                        {new Date(permit.endorsedAt).toLocaleString('fr-FR')} ({permit.endorsedByName})
                      </strong>
                    </div>
                    <div>
                      <span className="text-teal-700">N° LTA / Connaissement (15) :</span>{' '}
                      <strong>{permit.billOfLadingNumber || '-'}</strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Empreinte cryptographique */}
              <div className="rounded-lg bg-slate-100 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    Intégrité cryptographique SHA-256 vérifiée sur le registre officiel DEFCCS Sénégal
                    {permit.postEndorsementHash ? ' (double sceau : signature + imputation)' : ''}
                  </span>
                </div>
                <code className="font-mono text-[10px] break-all">
                  {(permit.postEndorsementHash || permit.documentHash || '').slice(0, 44)}...
                </code>
              </div>
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );

  if (embedded) {
    return verifyContent;
  }

  const backHref = isAuthenticated ? '/cites' : '/cites-login';

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-slate-50 flex flex-col">
      <div
        className="sticky top-0 z-30 bg-teal-900 text-white shadow-sm"
        style={{ paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))' }}
      >
        <div className="h-1 w-full flex shrink-0">
          <div className="flex-1 bg-[#00853F]" />
          <div className="flex-1 bg-[#FDEF42]" />
          <div className="flex-1 bg-[#E31B23]" />
        </div>

        <header
          className="py-3 px-3.5 sm:px-6"
          style={{
            paddingLeft: 'max(0.875rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
            paddingRight: 'max(0.875rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
          }}
        >
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img src="/assets/Flag_of_Senegal.svg" alt="Sénégal" className="w-8 h-5 sm:w-9 sm:h-6 rounded-sm object-cover shrink-0 shadow-xs" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-teal-200 font-semibold truncate">
                République du Sénégal - DEFCCS / CITES Management Authority
              </p>
              <h1 className="text-sm sm:text-lg font-bold flex items-center gap-1.5 min-w-0">
                <Globe className="w-4 h-4 text-emerald-300 shrink-0" />
                <span className="truncate">Vérification Officielle e-CITES</span>
              </h1>
            </div>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
            <Badge className="bg-teal-800/90 text-teal-100 border-teal-600/80 text-[11px] sm:text-xs whitespace-nowrap">
              Rés. Conf. 12.3 (Rév. CoP19)
            </Badge>
            <Link href={backHref}>
              <Button
                variant="secondary"
                size="sm"
                className="bg-white/10 hover:bg-white/20 text-white border border-white/20 h-8 px-3 rounded-xl text-xs whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1" />
                Retour
              </Button>
            </Link>
          </div>
        </div>
      </header>
      </div>

      <main
        className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 min-w-0"
        style={{
          paddingBottom: 'max(1.5rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
          paddingLeft: 'max(0.75rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
          paddingRight: 'max(0.75rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
        }}
      >
        {verifyContent}
      </main>
    </div>
  );
}
