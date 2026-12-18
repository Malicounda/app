import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import QRCode from "qrcode";
import { Download, Loader2, Maximize2, QrCode, X } from "lucide-react";

import { Badge } from "@/components/layout/HunterLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useResolvedCarnetDesign } from "@/hooks/useCarnetDesign";
import { downloadPermitPdfCard } from "@/utils/permitPdfDownload";

const quitusQrCache = new Map<string, string>();
let cachedForetsLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadForetsLogoOnce(): Promise<HTMLImageElement | null> {
  if (!cachedForetsLogoPromise) {
    cachedForetsLogoPromise = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "/logo_forets.png";
    });
  }
  return cachedForetsLogoPromise;
}

function formatSafeDate(dateVal?: string | Date | null): string {
  if (!dateVal) return "-";
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return "-";
  return format(d, "dd/MM/yyyy");
}

function formatPermitTypeLabel(permit: any): string {
  const raw = String(permit?.categoryName || permit?.categoryLabel || permit?.categoryId || permit?.type || "").trim();
  if (!raw) return "-";
  const slugMap: Record<string, string> = {
    "petite-chasse": "Petite Chasse",
    "grande-chasse": "Grande Chasse",
    "gibier-eau": "Gibier d'Eau",
    "resident-petite": "Résident - Petite chasse",
    "resident-grande": "Résident - Grande chasse",
    "resident-gibier-eau": "Résident - Gibier d'eau",
    "coutumier-petite": "Coutumier - Petite chasse",
    "touriste-petite": "Touriste - Petite chasse",
    "touriste-grande": "Touriste - Grande chasse",
    "touriste-gibier-eau": "Touriste - Gibier d'eau",
  };
  const key = raw.toLowerCase();
  if (slugMap[key]) return slugMap[key];
  return raw
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface PermitQuitusModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  permit: any | null;
  hunter?: any | null;
}

export default function PermitQuitusModal({
  open,
  onOpenChange,
  permit,
  hunter,
}: PermitQuitusModalProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState<string>("");

  const effectiveHunterId = permit?.hunterId || hunter?.id || null;

  // Compléter automatiquement les détails chasseur (armes, adresse, catégorie, etc.) via cache React Query
  const { data: fetchedHunter } = useQuery<any | null>({
    queryKey: ["permit-quitus-hunter-detail", effectiveHunterId],
    enabled: open && Boolean(effectiveHunterId),
    staleTime: 10 * 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      try {
        const res = await apiRequest<any>({
          url: `/api/hunters/${effectiveHunterId}`,
          method: "GET",
        });
        return res ? ((res as any).data || res) : null;
      } catch {
        return null;
      }
    },
  });

  const hunterInfo = useMemo(() => {
    if (!hunter && !fetchedHunter) return null;
    return { ...(hunter || {}), ...(fetchedHunter || {}) };
  }, [hunter, fetchedHunter]);

  const renewalCount = useMemo(() => {
    if (!permit) return 0;
    return (
      permit.renewalCount ||
      permit.metadata?.renewalCount ||
      (Array.isArray(permit.renewals) ? permit.renewals.length : 0) ||
      (Array.isArray(permit.metadata?.renewals) ? permit.metadata.renewals.length : 0) ||
      0
    );
  }, [permit]);

  const permitTypeDisplay = useMemo(() => formatPermitTypeLabel(permit), [permit]);

  const permitDesign = useResolvedCarnetDesign(
    {
      userId: hunterInfo?.userId ?? hunterInfo?.user_id ?? null,
      isGuide: false,
      permitCategoryKeys: [permit?.categoryId, permit?.type],
      permitGenres: [hunterInfo?.category, permit?.categoryId, permit?.type],
    },
    open
  );
  const pdfStyle = permitDesign.permitPdf;

  const serviceLocation = useMemo(() => {
    const createdBy = permit?.metadata?.createdByUser;
    if (createdBy?.region) return `IREF/${createdBy.region}`;
    if (createdBy?.departement) return `SECTEUR/${createdBy.departement}`;
    if (permit?.issuerRegion) return `IREF/${permit.issuerRegion}`;
    if (permit?.issuerDepartement || permit?.issuerZone) {
      return `SECTEUR/${permit.issuerDepartement || permit.issuerZone}`;
    }
    return "DEFCCS";
  }, [permit]);

  useEffect(() => {
    if (!open || !permit) {
      return;
    }

    let cancelled = false;
    const hLast = hunterInfo?.lastName || "";
    const hFirst = hunterInfo?.firstName || "";
    const hIdNum = hunterInfo?.idNumber || "";
    const weaponRef = hunterInfo?.weaponReference || "";

    const qrCacheKey = `${permit.id}:${permit.permitNumber}:${permit.status}:${permit.expiryDate}:${renewalCount}:${hIdNum}:${weaponRef}`;
    const cached = quitusQrCache.get(qrCacheKey);
    if (cached) {
      setQrCodeUrl(cached);
      return;
    }

    const emetteur = permit.metadata?.createdByUser?.region
      ? `Service des Eaux et Forêts IREF/${permit.metadata.createdByUser.region}`
      : permit.metadata?.createdByUser?.departement
        ? `Service des Eaux et Forêts Secteur/${permit.metadata.createdByUser.departement}`
        : `Service des Eaux et Forêts ${serviceLocation}`;

    let qrData =
      `Numéro de Permis: ${permit.permitNumber}\n` +
      `Nom: ${hLast}\n` +
      `Prénom: ${hFirst}\n` +
      (hIdNum ? `N° Pièce d'identité: ${hIdNum}\n` : "") +
      `Type de permis: ${permit.categoryId || permit.type || ""}\n` +
      `Date d'émission: ${formatSafeDate(permit.issueDate)}\n` +
      `Date d'expiration: ${formatSafeDate(permit.expiryDate)}\n` +
      `Prix: ${Number(permit.price || 0).toLocaleString()} FCFA\n` +
      `N° Quittance: ${permit.receiptNumber || ""}\n` +
      `Émetteur: ${emetteur}\n`;

    if (hunterInfo?.weaponType && hunterInfo.weaponType !== "nan") {
      qrData += `Information de l'arme:\n`;
      qrData += `Type: ${hunterInfo.weaponType}\n`;
      if (hunterInfo.weaponBrand && hunterInfo.weaponBrand !== "nan") {
        qrData += `Marque: ${hunterInfo.weaponBrand}\n`;
      }
      if (hunterInfo.weaponCaliber && hunterInfo.weaponCaliber !== "nan") {
        qrData += `Calibre: ${hunterInfo.weaponCaliber}\n`;
      }
      if (hunterInfo.weaponReference && hunterInfo.weaponReference !== "nan") {
        qrData += `Référence: ${hunterInfo.weaponReference}\n`;
      }
      qrData += `\n`;
    }

    if (renewalCount > 0) {
      qrData += `Renouvellements (${renewalCount}):\n`;
      qrData += `  1. ${formatSafeDate(permit.issueDate)} - Par: ${permit.metadata?.createdByUser?.firstName || "Agent"} ${permit.metadata?.createdByUser?.lastName || ""} - ${emetteur}\n`;
    }

    qrData += `Statut: ${
      permit.status === "active"
        ? "Actif"
        : permit.status === "suspended"
          ? "Suspendu"
          : "Expiré"
    }`;

    (async () => {
      try {
        const [baseQrUrl, logoImg] = await Promise.all([
          QRCode.toDataURL(qrData, {
            width: 300,
            margin: 1,
            color: { dark: "#000000", light: "#FFFFFF" },
          }),
          loadForetsLogoOnce(),
        ]);

        if (cancelled) return;

        if (!logoImg) {
          quitusQrCache.set(qrCacheKey, baseQrUrl);
          setQrCodeUrl(baseQrUrl);
          return;
        }

        const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = baseQrUrl;
        });

        if (cancelled) return;

        const size = 300;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          quitusQrCache.set(qrCacheKey, baseQrUrl);
          setQrCodeUrl(baseQrUrl);
          return;
        }
        ctx.drawImage(qrImg, 0, 0, size, size);

        const logoW = Math.floor(size * 0.15);
        const logoH = Math.floor(size * 0.15);
        const logoX = Math.floor((size - logoW) / 2);
        const logoY = Math.floor((size - logoH) / 2);
        ctx.drawImage(logoImg, logoX, logoY, logoW, logoH);

        const composedUrl = canvas.toDataURL("image/png");
        quitusQrCache.set(qrCacheKey, composedUrl);
        if (!cancelled) setQrCodeUrl(composedUrl);
      } catch {
        if (!cancelled) setQrCodeUrl("");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, permit, hunterInfo, renewalCount, serviceLocation]);

  const { toast } = useToast();
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [showQrFullscreen, setShowQrFullscreen] = useState(false);

  const handleDownloadPermit = async () => {
    if (!permit || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const hunterFullName = hunterInfo
        ? `${String(hunterInfo.lastName || "").toUpperCase()} ${String(hunterInfo.firstName || "").toUpperCase()}`.trim()
        : "-";
      const outcome = await downloadPermitPdfCard({
        permitNumber: permit.permitNumber,
        permitType: permitTypeDisplay,
        hunterFullName,
        priceText: `${Number(permit.price || 0).toLocaleString("fr-FR")} FCFA`,
        issueDateText: formatSafeDate(permit.issueDate),
        expiryDateText: formatSafeDate(permit.expiryDate),
        receiptNumber: permit.receiptNumber || "N/A",
        serviceLocation,
        qrCodeUrl,
        style: pdfStyle,
      });
      toast({
        title: outcome === "shared" ? "Permis prêt" : "Permis téléchargé",
        description: `Le fichier PDF du permis ${permit.permitNumber} a été généré.`,
      });
    } catch (err: any) {
      toast({
        title: "Erreur de téléchargement",
        description: err?.message || "Impossible de générer le PDF du permis.",
        variant: "destructive",
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="w-[95vw] max-w-4xl max-h-[90dvh] p-0 overflow-hidden flex flex-col rounded-2xl border-emerald-900/20"
      >
        {/* En-tête harmonisé (personnalisable depuis Paramètres > Carnet de Chasse) */}
        <div
          className="sticky top-0 z-20 px-4 sm:px-6 py-3.5 flex items-center justify-between shrink-0"
          style={{
            background: `linear-gradient(90deg, ${pdfStyle.headerBgFrom}, ${pdfStyle.headerBgTo})`,
            color: pdfStyle.headerTextColor,
          }}
        >
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold tracking-tight truncate">
              Quitus du Permis
            </h2>
            <p className="text-xs opacity-85 truncate">
              {permit ? `N° ${permit.permitNumber} · Détails officiels` : "Détails officiels"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors shrink-0"
            aria-label="Fermer"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Corps scrollable fluide Web + APK */}
        <div
          className="bg-slate-50 flex-1 min-h-0 overflow-y-auto overflow-x-hidden subtle-scrollbar overscroll-contain touch-pan-y"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {permit ? (
            <div className="p-4 sm:p-6 pb-10 grid grid-cols-1 lg:grid-cols-[296px_1fr] gap-5 items-start">
              {/* COLONNE GAUCHE (ou haut sur mobile) : Carte de permis officielle téléchargeable */}
              <div className="flex flex-col items-center w-full lg:sticky lg:top-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
                <div
                  ref={cardRef}
                  className="w-64 border-2 border-dashed text-left font-sans text-black rounded-lg overflow-hidden"
                  style={{
                    backgroundColor: pdfStyle.cardBgColor,
                    borderColor: pdfStyle.borderColor,
                  }}
                >
                  {pdfStyle.showColoredHeaderBanner ? (
                    <div
                      className="px-4 py-3 text-center"
                      style={{
                        background: `linear-gradient(135deg, ${pdfStyle.headerBgFrom}, ${pdfStyle.headerBgTo})`,
                        color: pdfStyle.headerTextColor,
                      }}
                    >
                      <h2 className="text-sm font-bold leading-tight">{pdfStyle.headerTitle}</h2>
                      {pdfStyle.headerSubtitle && (
                        <p className="text-[11px] opacity-90 mt-0.5">{pdfStyle.headerSubtitle}</p>
                      )}
                    </div>
                  ) : (
                    <div className="px-4 pt-4 pb-1 text-center">
                      <h2 className="text-sm font-bold mb-1" style={{ color: pdfStyle.accentTextColor }}>
                        {pdfStyle.headerTitle}
                      </h2>
                      {pdfStyle.headerSubtitle && (
                        <p className="text-xs mb-2">{pdfStyle.headerSubtitle}</p>
                      )}
                    </div>
                  )}

                  <div className={pdfStyle.showColoredHeaderBanner ? "p-4" : "px-4 pb-4"}>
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

                  <p className="text-xs font-semibold mb-2 text-center" style={{ color: pdfStyle.accentTextColor }}>
                    Service des Eaux et Forêts
                    <br />
                    {serviceLocation}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Permis de chasse :</span> {permit.permitNumber}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Type :</span> {permitTypeDisplay}
                  </p>

                  <p className="text-xs mb-1 text-center">
                    <span className="font-bold">Nom du chasseur :</span>
                  </p>
                  <p className="text-lg font-bold mb-2 text-center">
                    {hunterInfo
                      ? `${String(hunterInfo.lastName || "").toUpperCase()} ${String(hunterInfo.firstName || "").toUpperCase()}`.trim()
                      : "Chargement..."}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Prix :</span> {Number(permit.price || 0).toLocaleString()} FCFA
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Émis le :</span> {formatSafeDate(permit.issueDate)}
                  </p>

                  <p className="text-xs mb-1 text-left">
                    <span className="font-bold">Expire le :</span> {formatSafeDate(permit.expiryDate)}
                  </p>

                  <p className="text-xs text-left">
                    <span className="font-bold">Quittance :</span> {permit.receiptNumber || "N/A"}
                  </p>
                  </div>
                </div>

                <div className="mt-4 w-full max-w-[256px] space-y-2">
                  {qrCodeUrl && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShowQrFullscreen(true)}
                      size="sm"
                      className="w-full text-xs font-semibold h-9 rounded-xl border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 whitespace-nowrap"
                    >
                      <Maximize2 className="w-4 h-4 mr-2 shrink-0" />
                      QR Code plein écran
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={handleDownloadPermit}
                    disabled={downloadingPdf}
                    size="sm"
                    style={{
                      backgroundColor: pdfStyle.headerBgFrom,
                      color: pdfStyle.headerTextColor,
                    }}
                    className="w-full hover:brightness-110 text-xs font-semibold h-9 rounded-xl shadow-sm whitespace-nowrap"
                  >
                    {downloadingPdf ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin shrink-0" />
                    ) : (
                      <Download className="w-4 h-4 mr-2 shrink-0" />
                    )}
                    {downloadingPdf ? "Génération..." : "Télécharger le Permis"}
                  </Button>
                </div>
              </div>

              {/* COLONNE DROITE : Fiches structurées identiques au compte Chasseur */}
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
                        <div className="font-semibold text-slate-800 truncate">
                          {hunterInfo.firstName} {hunterInfo.lastName}
                        </div>
                      </div>
                      {hunterInfo.idNumber && (
                        <div className="rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[11px] font-medium text-slate-500">Numéro Pièce d&apos;Identité</div>
                          <div className="font-semibold text-slate-800 truncate">{hunterInfo.idNumber}</div>
                        </div>
                      )}
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Téléphone</div>
                        <div className="font-medium text-slate-800">{hunterInfo.phone || "Non renseigné"}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Région</div>
                        <div className="font-medium text-slate-800">{hunterInfo.region || "Non renseignée"}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Catégorie</div>
                        <div className="font-medium text-slate-800 capitalize">
                          {hunterInfo.category || "Non renseignée"}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Adresse</div>
                        <div className="font-medium text-slate-800 break-words">
                          {hunterInfo.address || "Non renseignée"}
                        </div>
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
                        <div className="font-medium text-slate-800">
                          {hunterInfo.weaponType && hunterInfo.weaponType !== "nan"
                            ? hunterInfo.weaponType
                            : "Non renseigné"}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Marque</div>
                        <div className="font-medium text-slate-800">
                          {hunterInfo.weaponBrand && hunterInfo.weaponBrand !== "nan"
                            ? hunterInfo.weaponBrand
                            : "Non renseigné"}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Calibre</div>
                        <div className="font-medium text-slate-800">
                          {hunterInfo.weaponCaliber && hunterInfo.weaponCaliber !== "nan"
                            ? hunterInfo.weaponCaliber
                            : "Non renseigné"}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-500">Référence</div>
                        <div className="font-medium text-slate-800">
                          {hunterInfo.weaponReference && hunterInfo.weaponReference !== "nan"
                            ? hunterInfo.weaponReference
                            : "Non renseigné"}
                        </div>
                      </div>
                      {hunterInfo.weaponOtherDetails && hunterInfo.weaponOtherDetails !== "nan" && (
                        <div className="sm:col-span-2 rounded-lg bg-slate-50 px-3 py-2">
                          <div className="text-[11px] font-medium text-slate-500">Autres Détails</div>
                          <div className="font-medium text-slate-800">{hunterInfo.weaponOtherDetails}</div>
                        </div>
                      )}
                    </div>
                    {(!hunterInfo.weaponType || hunterInfo.weaponType === "nan") &&
                      (!hunterInfo.weaponBrand || hunterInfo.weaponBrand === "nan") &&
                      (!hunterInfo.weaponCaliber || hunterInfo.weaponCaliber === "nan") && (
                        <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                          <p className="text-xs text-amber-700">
                            Aucune information sur les armes n&apos;est disponible pour ce chasseur.
                          </p>
                        </div>
                      )}
                  </div>
                )}

                {/* Détails du Quitus & Administration */}
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                  <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                    Détails du Quitus &amp; Administration
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div className="rounded-lg bg-emerald-50/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-emerald-700">Numéro de Permis</div>
                      <div className="font-bold text-slate-900">{permit.permitNumber}</div>
                    </div>
                    <div className="rounded-lg bg-emerald-50/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-emerald-700">Type de Permis</div>
                      <div className="font-bold text-slate-900">{permitTypeDisplay}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Numéro de Quittance</div>
                      <div className="font-semibold text-slate-800">{permit.receiptNumber || "Non disponible"}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Émetteur</div>
                      <div className="font-medium text-slate-800">
                        {permit.metadata?.createdByUser
                          ? `${permit.metadata.createdByUser.firstName || ""} ${permit.metadata.createdByUser.lastName || ""}`.trim() ||
                            "Service des Eaux et Forêts"
                          : "Service des Eaux et Forêts"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Date d&apos;Émission</div>
                      <div className="font-medium text-slate-800">{formatSafeDate(permit.issueDate)}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500">Date d&apos;Expiration</div>
                      <div className="font-medium text-slate-800">{formatSafeDate(permit.expiryDate)}</div>
                    </div>
                  </div>
                </div>

                {/* Historique des renouvellements */}
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-100 shadow-sm">
                  <h3 className="text-sm sm:text-base font-bold text-emerald-900 pb-2.5 mb-3.5 border-b border-emerald-100">
                    Historique des Renouvellements
                  </h3>
                  {renewalCount === 0 ? (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                      <div className="flex items-center gap-2">
                        <Badge tone="slate">Première émission</Badge>
                      </div>
                      <p className="text-sm text-blue-700 mt-2">
                        Ce permis n&apos;a pas encore été renouvelé. Il s&apos;agit de la première émission.
                      </p>
                    </div>
                  ) : (
                    <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                      <div className="flex items-center gap-2">
                        <Badge tone="green">Renouvellement n°{renewalCount}</Badge>
                      </div>
                      <p className="text-sm text-green-700 mt-2">
                        Ce permis a été renouvelé {renewalCount} fois.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center text-muted-foreground py-8 text-xs sm:text-sm">
              Aucun permis à afficher
            </div>
          )}
        </div>
      </DialogContent>

      {/* Mode Grand Écran QR Code uniquement pour scan rapide par téléphone */}
      <Dialog open={showQrFullscreen} onOpenChange={setShowQrFullscreen}>
        <DialogContent
          hideClose
          className="w-fit max-w-[calc(100vw-1.5rem)] max-h-[92dvh] p-5 sm:p-6 bg-white rounded-3xl border shadow-2xl flex flex-col items-center gap-4"
        >
          <DialogTitle className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-900">
            <QrCode className="h-5 w-5 text-emerald-700 shrink-0" />
            <span>QR Code du Permis</span>
          </DialogTitle>
          {qrCodeUrl && (
            <div className="p-4 bg-white rounded-2xl border-2 border-slate-200 shadow-inner">
              <img
                src={qrCodeUrl}
                alt={`QR Code ${permit?.permitNumber || ""}`}
                className="w-64 h-64 sm:w-80 sm:h-80 object-contain"
                style={{ imageRendering: "pixelated" }}
              />
            </div>
          )}
          <div className="text-center space-y-0.5">
            <p className="text-sm sm:text-base font-bold font-mono text-slate-900">
              {permit?.permitNumber}
            </p>
            {hunterInfo && (
              <p className="text-xs sm:text-sm font-medium text-slate-600">
                {hunterInfo.firstName} {hunterInfo.lastName}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowQrFullscreen(false)}
            className="w-full rounded-xl h-10 font-semibold whitespace-nowrap"
          >
            Fermer
          </Button>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
