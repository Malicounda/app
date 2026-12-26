import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { resolveApiUrl } from "@/utils/environment";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Lecture du PDF impossible."));
    reader.readAsDataURL(blob);
  });
}

export interface PermitPdfCardInput {
  permitNumber: string;
  permitType: string;
  hunterFullName: string;
  priceText: string;
  issueDateText: string;
  expiryDateText: string;
  receiptNumber: string;
  serviceLocation: string;
  qrCodeUrl?: string | null;
  style: {
    cardBgColor?: string;
    borderColor?: string;
    headerBgFrom?: string;
    headerTextColor?: string;
    accentTextColor?: string;
    headerTitle?: string;
    headerSubtitle?: string;
    showColoredHeaderBanner?: boolean;
  };
}

function hexToRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  } else if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return fallback;
}

/**
 * Génère un PDF vectoriel net (format A6) pour la carte de permis sans dépendre de html2canvas
 * (évite les plantages liés aux couleurs CSS oklch/Tailwind v4 et au CORS) et le télécharge
 * de façon fiable sur Web, Desktop Electron et Android Capacitor WebView.
 */
export async function downloadPermitPdfCard(input: PermitPdfCardInput): Promise<"shared" | "downloaded"> {
  const { default: jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a6" });
  const pageW = pdf.internal.pageSize.getWidth(); // 105 mm
  const pageH = pdf.internal.pageSize.getHeight(); // 148 mm

  const cardBg = hexToRgb(input.style.cardBgColor, [255, 255, 255]);
  const borderRgb = hexToRgb(input.style.borderColor, [30, 41, 59]);
  const headerBg = hexToRgb(input.style.headerBgFrom, [6, 78, 59]);
  const headerText = hexToRgb(input.style.headerTextColor, [255, 255, 255]);
  const accentText = hexToRgb(input.style.accentTextColor, [6, 95, 70]);

  const margin = 5;
  const cardX = margin;
  const cardY = margin;
  const cardW = pageW - margin * 2;
  const cardH = pageH - margin * 2;

  // Fond de carte
  pdf.setFillColor(cardBg[0], cardBg[1], cardBg[2]);
  pdf.roundedRect(cardX, cardY, cardW, cardH, 3, 3, "F");

  // Bordure pointillée officielle
  pdf.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
  pdf.setLineWidth(0.5);
  try {
    (pdf as any).setLineDashPattern?.([2, 1.5], 0);
  } catch {}
  pdf.roundedRect(cardX, cardY, cardW, cardH, 3, 3, "S");
  try {
    (pdf as any).setLineDashPattern?.([], 0);
  } catch {}

  const headerTitle = input.style.headerTitle || "Direction Eaux et Forêts";
  const headerSubtitle = input.style.headerSubtitle || "Chasse et Conservation des Sols";

  let cursorY = cardY + 7;

  if (input.style.showColoredHeaderBanner) {
    pdf.setFillColor(headerBg[0], headerBg[1], headerBg[2]);
    pdf.roundedRect(cardX + 0.5, cardY + 0.5, cardW - 1, 18, 2.5, 2.5, "F");
    pdf.setTextColor(headerText[0], headerText[1], headerText[2]);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text(headerTitle, pageW / 2, cardY + 8, { align: "center", maxWidth: cardW - 8 });
    if (headerSubtitle) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8);
      pdf.text(headerSubtitle, pageW / 2, cardY + 13.5, { align: "center", maxWidth: cardW - 8 });
    }
    cursorY = cardY + 23;
  } else {
    pdf.setTextColor(accentText[0], accentText[1], accentText[2]);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text(headerTitle, pageW / 2, cursorY, { align: "center", maxWidth: cardW - 8 });
    cursorY += 5;
    if (headerSubtitle) {
      pdf.setTextColor(30, 41, 59);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8.5);
      pdf.text(headerSubtitle, pageW / 2, cursorY, { align: "center", maxWidth: cardW - 8 });
      cursorY += 5;
    }
  }

  // QR Code centré
  if (input.qrCodeUrl && input.qrCodeUrl.startsWith("data:image/")) {
    const qrSize = 42;
    const qrX = (pageW - qrSize) / 2;
    pdf.addImage(input.qrCodeUrl, "PNG", qrX, cursorY, qrSize, qrSize);
    cursorY += qrSize + 5;
  } else {
    cursorY += 4;
  }

  // Service Eaux et Forêts
  pdf.setTextColor(accentText[0], accentText[1], accentText[2]);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.text("Service des Eaux et Forêts", pageW / 2, cursorY, { align: "center" });
  cursorY += 4.2;
  pdf.text(input.serviceLocation || "DEFCCS", pageW / 2, cursorY, { align: "center" });
  cursorY += 7;

  // Informations principales
  const leftX = cardX + 6;
  const maxTextW = cardW - 12;

  const drawField = (label: string, value: string) => {
    pdf.setTextColor(15, 23, 42);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8.5);
    const labelText = `${label} : `;
    pdf.text(labelText, leftX, cursorY);
    const labelW = pdf.getTextWidth(labelText);
    pdf.setFont("helvetica", "normal");
    const lines = pdf.splitTextToSize(value || "-", Math.max(20, maxTextW - labelW));
    pdf.text(lines[0] || "-", leftX + labelW, cursorY);
    cursorY += 5.2;
    if (lines.length > 1) {
      for (let i = 1; i < lines.length; i++) {
        pdf.text(lines[i], leftX, cursorY);
        cursorY += 4.5;
      }
    }
  };

  drawField("Permis de chasse", input.permitNumber);
  drawField("Type", input.permitType);

  cursorY += 1.5;
  pdf.setTextColor(51, 65, 85);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.5);
  pdf.text("Nom du chasseur :", pageW / 2, cursorY, { align: "center" });
  cursorY += 5.8;

  pdf.setTextColor(15, 23, 42);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(12);
  const nameLines = pdf.splitTextToSize((input.hunterFullName || "-").toUpperCase(), maxTextW);
  pdf.text(nameLines, pageW / 2, cursorY, { align: "center" });
  cursorY += Math.max(1, nameLines.length) * 5.2 + 2.5;

  drawField("Prix", input.priceText);
  drawField("Émis le", input.issueDateText);
  drawField("Expire le", input.expiryDateText);
  drawField("Quittance", input.receiptNumber || "N/A");

  const safeNum = (input.permitNumber || "permis").replace(/[^a-zA-Z0-9_-]+/g, "_");
  const filename = `permis-${safeNum}.pdf`;
  const pdfBlob = pdf.output("blob");

  // Sur APK / mobile WebView : Android ne télécharge pas les URL blob: via <a download>.
  // On passe par un jeton serveur temporaire (120s) ouvert dans le navigateur système / DownloadManager.
  const isCapacitorNative =
    typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.());
  if (isCapacitorNative) {
    try {
      const pdfBase64 = await blobToBase64(pdfBlob);
      const ticketRes = await authenticatedFetch("/api/permits/pdf-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename, pdfBase64 }),
      });
      if (ticketRes.ok) {
        const ticketData = (await ticketRes.json()) as { ticketUrl?: string };
        if (ticketData?.ticketUrl) {
          const fullUrl = resolveApiUrl(ticketData.ticketUrl);
          const opened = window.open(fullUrl, "_system", "noopener,noreferrer");
          if (!opened) {
            const link = document.createElement("a");
            link.href = fullUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.style.display = "none";
            document.body.appendChild(link);
            link.click();
            link.remove();
          }
          return "downloaded";
        }
      }
    } catch {
      // Fallback ci-dessous (partage natif si disponible)
    }

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        const pdfFile = new File([pdfBlob], filename, { type: "application/pdf" });
        if (!navigator.canShare || navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title: `Permis de chasse ${input.permitNumber}`,
            files: [pdfFile],
          });
          return "shared";
        }
      } catch (shareErr: any) {
        if (shareErr?.name === "AbortError") {
          return "shared";
        }
      }
    }
    throw new Error("Téléchargement impossible sur cet appareil. Vérifiez votre connexion Internet.");
  }

  // Téléchargement fiable Web / Electron
  const blobUrl = URL.createObjectURL(pdfBlob);
  try {
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = filename;
    link.rel = "noopener noreferrer";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  }
  return "downloaded";
}
