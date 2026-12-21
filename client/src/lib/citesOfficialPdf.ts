import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import type { CitesPdfTemplateConfig } from '@shared/cites';
import {
  buildCitesPdfFileName,
  renderCitesOfficialPdf,
  type PdfDocLike,
  type SharedCitesPdfAuthority,
  type SharedCitesPdfItem,
  type SharedCitesPdfPermit,
  type SharedCitesPdfVersion,
} from '@shared/citesPdfRenderer';

export type CitesPdfItem = SharedCitesPdfItem;
export type CitesPdfPermit = SharedCitesPdfPermit;
export type CitesPdfAuthority = SharedCitesPdfAuthority;
export type CitesPdfVersion = SharedCitesPdfVersion;

export function buildCitesVerifyUrl(verificationToken: string, customBaseUrl?: string | null): string {
  const cleanedCustom = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  if (cleanedCustom && /^https?:\/\//i.test(cleanedCustom)) {
    return `${cleanedCustom}/${encodeURIComponent(verificationToken)}`;
  }
  const origin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    !window.location.origin.startsWith('http://localhost') &&
    !window.location.origin.startsWith('https://localhost') &&
    !window.location.origin.startsWith('capacitor://') &&
    !window.location.origin.startsWith('file://')
      ? window.location.origin
      : 'https://syscodi.org';
  return `${origin}/verify/cites/${encodeURIComponent(verificationToken)}`;
}

function formatVerifyDisplayLabel(customBaseUrl?: string | null): string {
  const fallback = 'syscodi.org/verify/cites';
  const raw = String(customBaseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return fallback;
  const noProto = raw.replace(/^https?:\/\//i, '');
  return noProto.length > 32 ? `${noProto.slice(0, 31)}...` : noProto;
}

function tryAddBrowserImage(
  doc: PdfDocLike,
  dataUrl: string | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false;
  try {
    const fmt = dataUrl.includes('image/png') ? 'PNG' : dataUrl.includes('image/webp') ? 'WEBP' : 'JPEG';
    doc.addImage(dataUrl, fmt, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

/**
 * Génère le Permis / Certificat électronique CITES Sénégal officiel (Recto + Verso)
 * via le moteur unique partagé client/serveur, conforme à la Résolution Conf. 12.3 (Rév. CoP19).
 */
export async function generateCitesOfficialPdf(
  permit: CitesPdfPermit,
  mode: 'download' | 'blob' = 'download',
  authorityOverride?: CitesPdfAuthority | null,
  version: CitesPdfVersion = 'latest',
  templateOverride?: Partial<CitesPdfTemplateConfig> | null
): Promise<Blob | void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const verifyUrl = buildCitesVerifyUrl(permit.verificationToken, authorityOverride?.qrVerifyBaseUrl);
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
    templateOverride,
    version,
    verifyUrl,
    verifyDisplayLabel,
    qrDataUrl,
    tryAddImage: tryAddBrowserImage,
  });

  if (mode === 'blob') {
    return doc.output('blob');
  }
  doc.save(buildCitesPdfFileName(permit, version));
}
