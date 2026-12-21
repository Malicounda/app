import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  buildCitesPdfFileName,
  renderCitesOfficialPdf,
  type PdfDocLike,
  type SharedCitesPdfAuthority,
  type SharedCitesPdfVersion,
} from '../../shared/citesPdfRenderer.js';

export type ServerCitesPdfAuthority = SharedCitesPdfAuthority;
export type ServerCitesPdfVersion = SharedCitesPdfVersion;

function buildVerifyUrl(verificationToken: string, customBaseUrl?: string | null): string {
  const cleanedCustom = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  if (cleanedCustom && /^https?:\/\//i.test(cleanedCustom)) {
    return `${cleanedCustom}/${encodeURIComponent(verificationToken)}`;
  }
  return `https://syscodi.org/verify/cites/${encodeURIComponent(verificationToken)}`;
}

function formatVerifyDisplayLabel(customBaseUrl?: string | null): string {
  const fallback = 'syscodi.org/verify/cites';
  const raw = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return fallback;
  const noProto = raw.replace(/^https?:\/\//i, '');
  return noProto.length > 32 ? `${noProto.slice(0, 31)}...` : noProto;
}

function tryAddNodeImage(
  doc: PdfDocLike,
  dataUrl: string | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false;
  // jsPDF en Node.js prend en charge PNG et JPEG nativement sans canvas DOM
  if (dataUrl.includes('image/webp')) return false;
  try {
    const fmt = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
    doc.addImage(dataUrl, fmt, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

/**
 * Génère côté serveur le Permis / Certificat électronique CITES Sénégal officiel (Recto + Verso)
 * au format application/pdf via le moteur unique partagé client/serveur.
 */
export async function generateCitesOfficialPdfBuffer(
  permit: any,
  authorityOverride?: ServerCitesPdfAuthority | null,
  version: ServerCitesPdfVersion = 'latest'
): Promise<{ buffer: Buffer; fileName: string }> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const verifyUrl = buildVerifyUrl(String(permit.verificationToken || ''), authorityOverride?.qrVerifyBaseUrl);
  const verifyDisplayLabel = formatVerifyDisplayLabel(authorityOverride?.qrVerifyBaseUrl);
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 240,
    margin: 1,
    errorCorrectionLevel: 'M',
  });

  renderCitesOfficialPdf({
    doc: doc as unknown as PdfDocLike,
    permit,
    authorityOverride,
    version,
    verifyUrl,
    verifyDisplayLabel,
    qrDataUrl,
    tryAddImage: tryAddNodeImage,
  });

  const safeFileName = buildCitesPdfFileName(permit, version);
  const arrayBuffer = doc.output('arraybuffer');
  return { buffer: Buffer.from(arrayBuffer), fileName: safeFileName };
}
