import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  CITES_AUTHORITY_SENEGAL,
  CITES_PURPOSE_CODES,
  CITES_SOURCE_CODES,
  type CitesPurposeCode,
} from '../../shared/cites.js';

export interface ServerCitesPdfAuthority {
  republicName?: string;
  ministryName?: string;
  authorityName?: string;
  shortAuthorityName?: string;
  address?: string;
  phone?: string;
  website?: string;
  qrVerifyBaseUrl?: string;
}

export type ServerCitesPdfVersion = 'latest' | 'signed' | 'endorsed';

function formatDateFR(raw?: string | null): string {
  if (!raw) return '-';
  const s = String(raw).trim();
  const iso = s.slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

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

function drawCheckbox(doc: jsPDF, x: number, y: number, checked: boolean, label: string) {
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.3);
  doc.rect(x, y, 4.2, 4.2);
  if (checked) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('X', x + 1.0, y + 3.3);
  }
  doc.setFont('helvetica', checked ? 'bold' : 'normal');
  doc.setFontSize(7.5);
  doc.text(label, x + 5.6, y + 3.2);
}

function tryAddNodeImage(
  doc: jsPDF,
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
 * au format application/pdf pour lecture directe sur tous les smartphones (Android/iOS) et navigateurs
 * dès le scan du QR Code (y compris pour les permis déjà délivrés).
 */
export async function generateCitesOfficialPdfBuffer(
  permit: any,
  authorityOverride?: ServerCitesPdfAuthority | null,
  version: ServerCitesPdfVersion = 'latest'
): Promise<{ buffer: Buffer; fileName: string }> {
  const authInfo = {
    republic: authorityOverride?.republicName || CITES_AUTHORITY_SENEGAL.republic,
    ministry: authorityOverride?.ministryName || CITES_AUTHORITY_SENEGAL.ministry,
    authorityName: authorityOverride?.authorityName || CITES_AUTHORITY_SENEGAL.authorityName,
    shortAuthorityName: authorityOverride?.shortAuthorityName || CITES_AUTHORITY_SENEGAL.shortAuthorityName,
    address: authorityOverride?.address || CITES_AUTHORITY_SENEGAL.address,
    phone: authorityOverride?.phone || CITES_AUTHORITY_SENEGAL.phone,
    website: authorityOverride?.website || CITES_AUTHORITY_SENEGAL.website,
  };

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const verifyUrl = buildVerifyUrl(String(permit.verificationToken || ''), authorityOverride?.qrVerifyBaseUrl);
  const verifyDisplayLabel = formatVerifyDisplayLabel(authorityOverride?.qrVerifyBaseUrl);
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 240,
    margin: 1,
    errorCorrectionLevel: 'M',
  });

  const M = 10;
  const W = 190;
  const HALF = W / 2;

  const isIssued = permit.status === 'ISSUED' || permit.status === 'ENDORSED' || Boolean(permit.permitNumber);
  const isEndorsed = version === 'signed' ? false : permit.status === 'ENDORSED' || Boolean(permit.endorsedAt);

  // ==================== PAGE 1 : RECTO ====================
  doc.saveGraphicsState();
  doc.setTextColor(232, 240, 236);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.text(isIssued ? 'e-CITES SENEGAL - DEFCCS' : 'SPECIMEN / PROJET NON SIGNE', 105, 158, {
    align: 'center',
    angle: 34,
  });
  doc.restoreGraphicsState();

  doc.setFillColor(0, 133, 63);
  doc.rect(M, M, W / 3, 1.8, 'F');
  doc.setFillColor(253, 239, 66);
  doc.rect(M + W / 3, M, W / 3, 1.8, 'F');
  doc.setFillColor(227, 27, 35);
  doc.rect(M + (2 * W) / 3, M, W / 3, 1.8, 'F');

  let y = M + 1.8;

  // BLOC EN-TÊTE (Cases 1 & 2)
  const headerH = 34;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.35);
  doc.rect(M, y, W, headerH);
  doc.line(M + HALF, y, M + HALF, y + headerH);

  doc.setTextColor(15, 118, 110);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('CITES', M + 4, y + 8);
  doc.setFontSize(6.8);
  doc.setTextColor(15, 23, 42);
  doc.text('CONVENTION SUR LE COMMERCE INTERNATIONAL', M + 25, y + 6);
  doc.text('DES ESPÈCES DE FAUNE ET DE FLORE SAUVAGES', M + 25, y + 9.5);
  doc.text("MENACÉES D'EXTINCTION", M + 25, y + 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(71, 85, 105);
  doc.text('Convention on International Trade in Endangered Species', M + 4, y + 18.5);
  doc.text('of Wild Fauna and Flora (Rés. Conf. 12.3 Rév. CoP19)', M + 4, y + 22);

  doc.setFillColor(
    isEndorsed ? 15 : isIssued ? 5 : 100,
    isEndorsed ? 118 : isIssued ? 150 : 116,
    isEndorsed ? 110 : isIssued ? 105 : 139
  );
  doc.roundedRect(M + 4, y + 25, 86, 6.5, 1, 1, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const bannerLabel = isEndorsed
    ? 'PERMIS ÉLECTRONIQUE SIGNÉ ET IMPUTÉ (CASE 14)'
    : isIssued
      ? 'PERMIS ÉLECTRONIQUE OFFICIEL SIGNÉ (e-CITES)'
      : 'DOSSIER EN INSTRUCTION - NON VALABLE POUR EXPORT';
  doc.text(bannerLabel, M + 47, y + 29.3, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('1. PERMIS / CERTIFICAT (Cocher la case appropriée)', M + HALF + 2.5, y + 4.5);

  drawCheckbox(doc, M + HALF + 3, y + 6.5, permit.permitType === 'EXPORT', 'EXPORTATION');
  drawCheckbox(doc, M + HALF + 48, y + 6.5, permit.permitType === 'REEXPORT', 'RÉEXPORTATION');
  drawCheckbox(doc, M + HALF + 3, y + 12.5, permit.permitType === 'IMPORT', 'IMPORTATION');
  drawCheckbox(
    doc,
    M + HALF + 48,
    y + 12.5,
    permit.permitType === 'OTHER',
    permit.permitType === 'OTHER' && permit.otherPermitType
      ? `AUTRE: ${String(permit.otherPermitType).slice(0, 18)}`
      : "AUTRE / CERT. D'ORIGINE"
  );

  doc.line(M + HALF, y + 19, M + W, y + 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('N° UNIQUE DU PERMIS :', M + HALF + 2.5, y + 23.2);
  doc.setFontSize(9.5);
  doc.setTextColor(15, 118, 110);
  doc.text(String(permit.permitNumber || permit.requestNumber || ''), M + HALF + 38, y + 23.2);

  doc.line(M + HALF, y + 25.5, M + W, y + 25.5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text("2. Valable jusqu'au / Valid until :", M + HALF + 2.5, y + 30.5);
  doc.setFontSize(9.5);
  doc.text(formatDateFR(permit.validUntil), M + HALF + 50, y + 30.5);

  y += headerH;

  // BLOC 3 / 3a / 4 : IMPORTATEUR & EXPORTATEUR
  const partyH = 26;
  doc.rect(M, y, W, partyH);
  doc.line(M + HALF, y, M + HALF, y + partyH);
  doc.line(M, y + 19, M + HALF, y + 19);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('3. IMPORTATEUR (Nom et Adresse / Name & Address)', M + 2.5, y + 4);
  doc.setFontSize(8.2);
  doc.text(String(permit.importerName || ''), M + 2.5, y + 9);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(doc.splitTextToSize(String(permit.importerAddress || ''), HALF - 5).slice(0, 2), M + 2.5, y + 13);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text("3a. PAYS D'IMPORTATION :", M + 2.5, y + 23.5);
  doc.setFontSize(8.5);
  doc.text(String(permit.importerCountry || '').toUpperCase(), M + 40, y + 23.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('4. EXPORTATEUR (Nom, Adresse et Pays / Name, Address & Country)', M + HALF + 2.5, y + 4);
  doc.setFontSize(8.2);
  doc.text(String(permit.exporterName || ''), M + HALF + 2.5, y + 9);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(doc.splitTextToSize(String(permit.exporterAddress || ''), HALF - 5).slice(0, 2), M + HALF + 2.5, y + 13);
  doc.setFont('helvetica', 'bold');
  doc.text(`Pays : ${String(permit.exporterCountry || 'Sénégal').toUpperCase()}`, M + HALF + 2.5, y + 23.5);

  y += partyH;

  // BLOC 5 / 5a / 5b & BLOC 6
  const condH = 29;
  doc.rect(M, y, W, condH);
  doc.line(M + HALF, y, M + HALF, y + condH);
  doc.line(M, y + 19.5, M + HALF, y + 19.5);
  doc.line(M + HALF / 2, y + 19.5, M + HALF / 2, y + condH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('5. CONDITIONS PARTICULIÈRES / Special conditions', M + 2.5, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const condLines = doc.splitTextToSize(String(permit.specialConditions || 'Néant / None'), HALF - 5).slice(0, 4);
  doc.text(condLines, M + 2.5, y + 8.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('5a. But de la transaction', M + 2.5, y + 23);
  const purposeLabel =
    CITES_PURPOSE_CODES[permit.purposeCode as CitesPurposeCode]?.label || String(permit.purposeCode || '');
  doc.setFontSize(7.8);
  doc.text(purposeLabel.slice(0, 26), M + 2.5, y + 27.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('5b. Timbre de sécurité N°', M + HALF / 2 + 2.5, y + 23);
  doc.setFontSize(8.2);
  doc.text(String(permit.securityStampNumber || '-'), M + HALF / 2 + 2.5, y + 27.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text("6. Nom, adresse et pays de l'organe de gestion / Management Authority", M + HALF + 2.5, y + 4);
  doc.setFontSize(8.5);
  doc.setTextColor(0, 100, 50);
  doc.text(authInfo.republic, M + HALF + 47.5, y + 9.5, { align: 'center' });
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7.2);
  doc.text(authInfo.ministry, M + HALF + 47.5, y + 13.5, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  doc.text(authInfo.shortAuthorityName, M + HALF + 47.5, y + 17.8, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.text(authInfo.address, M + HALF + 47.5, y + 22, { align: 'center' });
  doc.text(`Tél : ${authInfo.phone}  |  Web : ${authInfo.website}`, M + HALF + 47.5, y + 26, { align: 'center' });

  y += condH;

  // EN-TÊTE TABLEAU DES SPÉCIMENS
  const colX = [M, M + 7, M + 58, M + 120, M + 142, M + 166, M + W];
  const thH = 9.5;
  doc.setFillColor(241, 245, 249);
  doc.rect(M, y, W, thH, 'FD');
  for (let i = 1; i < colX.length - 1; i++) {
    doc.line(colX[i], y, colX[i], y + thH);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.text('Bloc', colX[0] + 1.2, y + 5.5);
  doc.text('7/8. Nom scientifique et nom commun', colX[1] + 1.5, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.text("de l'animal ou de la plante", colX[1] + 1.5, y + 7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('9. Description des parties ou produits', colX[2] + 1.5, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.text("ou N° d'identification (marques, sexe)", colX[2] + 1.5, y + 7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('10. Annexe', colX[3] + 1.5, y + 4);
  doc.text('& Source', colX[3] + 1.5, y + 7.5);
  doc.text('11. Quantité', colX[4] + 1.5, y + 4);
  doc.text('(et unité)', colX[4] + 1.5, y + 7.5);
  doc.text('11a. Total', colX[5] + 1.5, y + 4);
  doc.text('exp./quota', colX[5] + 1.5, y + 7.5);

  y += thH;

  const itemsToRender = Array.isArray(permit.items) ? permit.items : [];
  const blockH = 26;
  const labels = ['A', 'B', 'C'];

  for (let idx = 0; idx < 3; idx++) {
    const it = itemsToRender[idx];
    const row1H = 16.5;

    doc.rect(M, y, W, blockH);
    doc.line(colX[1], y, colX[1], y + blockH);
    doc.line(colX[1], y + row1H, M + W, y + row1H);
    doc.line(colX[2], y, colX[2], y + row1H);
    doc.line(colX[3], y, colX[3], y + row1H);
    doc.line(colX[4], y, colX[4], y + row1H);
    doc.line(colX[5], y, colX[5], y + row1H);
    const mid12 = colX[1] + (W - 7) / 2;
    doc.line(mid12, y + row1H, mid12, y + blockH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(String(it?.blockLabel || labels[idx]), colX[0] + 3.5, y + blockH / 2 + 1.5, { align: 'center' });

    if (it) {
      doc.setFont('helvetica', 'bolditalic');
      doc.setFontSize(7.8);
      doc.text(doc.splitTextToSize(String(it.scientificName || it.declaredLabel || '-'), colX[2] - colX[1] - 3).slice(0, 2), colX[1] + 1.5, y + 5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.text(doc.splitTextToSize(String(it.commonName || '-'), colX[2] - colX[1] - 3).slice(0, 2), colX[1] + 1.5, y + 12);

      doc.setFontSize(7.1);
      doc.text(doc.splitTextToSize(String(it.description || '-'), colX[3] - colX[2] - 3).slice(0, 4), colX[2] + 1.5, y + 4.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(`${it.appendix || '-'}   /   ${it.sourceCode || '-'}`, (colX[3] + colX[4]) / 2, y + 9.5, { align: 'center' });

      doc.setFontSize(8.2);
      doc.text(`${it.quantityAuthorized ?? 0}`, (colX[4] + colX[5]) / 2, y + 7.5, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text(String(it.unit || 'spécimens'), (colX[4] + colX[5]) / 2, y + 12, { align: 'center' });

      const quotaTxt =
        it.annualQuota != null
          ? `${it.annualExportedTotal ?? it.quantityAuthorized} / ${it.annualQuota}`
          : it.annualExportedTotal != null
            ? String(it.annualExportedTotal)
            : '-';
      doc.setFontSize(7.3);
      doc.text(quotaTxt, (colX[5] + colX[6]) / 2, y + 9.5, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.text("12. Pays d'origine* / Permis N° / Date :", colX[1] + 1.5, y + row1H + 3.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      const origLine = [
        it.originCountry || permit.exporterCountry || 'Sénégal',
        it.originPermitNumber ? `N° ${it.originPermitNumber}` : '',
        it.originPermitDate ? formatDateFR(it.originPermitDate) : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      doc.text(origLine.slice(0, 56), colX[1] + 1.5, y + row1H + 7.6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.text('12a. Pays de provenance / Certificat N° / Date :', mid12 + 1.5, y + row1H + 3.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      const reexpLine = [
        it.lastReexportCountry || '-',
        it.lastReexportCertNumber ? `N° ${it.lastReexportCertNumber}` : '',
        it.lastReexportCertDate ? formatDateFR(it.lastReexportCertDate) : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      doc.text(reexpLine.slice(0, 54), mid12 + 1.5, y + row1H + 7.6);
    } else {
      doc.setDrawColor(180, 188, 198);
      doc.line(colX[1] + 2, y + 2, M + W - 2, y + blockH - 2);
      doc.setDrawColor(30, 41, 59);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text('BLOC INUTILISÉ / UNUSED BLOCK', M + HALF, y + blockH / 2 + 1, { align: 'center' });
      doc.setTextColor(15, 23, 42);
    }
    y += blockH;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    '* Pays dans lequel les spécimens ont été prélevés dans la nature, sont nés et ont été élevés en captivité ou reproduits artificiellement (seulement en cas de réexportation).',
    M + 1,
    y + 3.2
  );
  doc.setTextColor(15, 23, 42);
  y += 5;

  // CASE 13 : DÉLIVRANCE, SIGNATURE & QR
  const box13H = 38;
  doc.rect(M, y, W, box13H);
  doc.line(M + 115, y, M + 115, y + box13H);
  doc.line(M + 150, y, M + 150, y + box13H);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text("13. Ce permis est délivré par l'autorité suivante / Issued by :", M + 2.5, y + 4.5);
  doc.setFontSize(8.2);
  doc.text(authInfo.authorityName, M + 2.5, y + 9.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Lieu / Place : ${permit.issuePlace || 'Dakar'}`, M + 2.5, y + 15.5);
  doc.text(`Date de délivrance : ${formatDateFR(permit.issuedAt)}`, M + 58, y + 15.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('Signataire habilité (notifié au Secrétariat CITES) :', M + 2.5, y + 21.5);
  doc.setFontSize(8.3);
  doc.text(permit.signatoryName ? String(permit.signatoryName).toUpperCase() : 'En attente de signature', M + 2.5, y + 26);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(doc.splitTextToSize(String(permit.signatoryTitle || ''), 110).slice(0, 2), M + 2.5, y + 30);

  if (permit.documentHash) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(5.8);
    doc.setTextColor(71, 85, 105);
    doc.text(`SHA-256 : ${String(permit.documentHash).slice(0, 44)}...`, M + 2.5, y + 36.2);
    doc.setTextColor(15, 23, 42);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('Signature & Cachet officiel', M + 132.5, y + 4.5, { align: 'center' });
  const hasSig = tryAddNodeImage(doc, permit.signatureImage, M + 117.5, y + 7, 30, 14);
  const hasStamp = tryAddNodeImage(doc, permit.stampImage, M + 121.5, y + 21.5, 22, 14);
  if (!hasSig && !hasStamp) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.5);
    doc.setTextColor(15, 118, 110);
    doc.text(isIssued ? 'Signé électroniquement' : 'Non signé', M + 132.5, y + 18, { align: 'center' });
    if (isIssued && permit.signatoryName) {
      doc.setFont('helvetica', 'bold');
      doc.text(String(permit.signatoryName), M + 132.5, y + 23, { align: 'center' });
    }
    doc.setTextColor(15, 23, 42);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('Vérification QR CITES', M + 170, y + 4, { align: 'center' });
  doc.addImage(qrDataUrl, 'PNG', M + 158, y + 5.2, 24, 24);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.4);
  doc.text('Scanner pour vérifier', M + 170, y + 32.3, { align: 'center' });
  doc.setFontSize(4.9);
  doc.text(verifyDisplayLabel, M + 170, y + 35.4, { align: 'center' });

  y += box13H;

  // CASES 14 & 15 : IMPUTATION FRONTALIÈRE
  const box14H = 38;
  doc.rect(M, y, W, box14H);
  doc.line(M + 122, y, M + 122, y + box14H);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('14. Réservé au contrôle frontalier (DEFCCS AIBD / Poste frontalier)', M + 2.5, y + 4.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('Approbation de la quantité réellement exportée, réexportée ou importée :', M + 2.5, y + 7.8);

  const t14X = M + 2.5;
  const t14Y = y + 9.5;
  const t14W = 52;
  doc.rect(t14X, t14Y, t14W, 21);
  doc.line(t14X + 14, t14Y, t14X + 14, t14Y + 21);
  doc.line(t14X, t14Y + 5.5, t14X + t14W, t14Y + 5.5);
  doc.line(t14X, t14Y + 10.7, t14X + t14W, t14Y + 10.7);
  doc.line(t14X, t14Y + 15.9, t14X + t14W, t14Y + 15.9);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('Bloc', t14X + 7, t14Y + 3.8, { align: 'center' });
  doc.text('Quantité imputée', t14X + 33, t14Y + 3.8, { align: 'center' });

  for (let idx = 0; idx < 3; idx++) {
    const rowY = t14Y + 5.5 + idx * 5.2;
    const it = itemsToRender[idx];
    doc.setFont('helvetica', 'bold');
    doc.text(labels[idx], t14X + 7, rowY + 3.7, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    if (isEndorsed && it && it.quantityEndorsed !== null && it.quantityEndorsed !== undefined) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 118, 110);
      doc.text(`${it.quantityEndorsed} ${it.unit}`, t14X + 33, rowY + 3.7, { align: 'center' });
      doc.setTextColor(15, 23, 42);
    } else if (!it) {
      doc.text('---', t14X + 33, rowY + 3.7, { align: 'center' });
    }
  }

  const v14X = M + 57.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('Poste de sortie / entrée :', v14X, y + 12.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text(
    doc.splitTextToSize(isEndorsed && permit.borderPostName ? String(permit.borderPostName) : 'En attente de visa frontalier', 62).slice(0, 2),
    v14X,
    y + 16.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('Date visa :', v14X, y + 24.2);
  doc.setFont('helvetica', 'normal');
  doc.text(isEndorsed ? formatDateFR(permit.endorsedAt) : '-', v14X + 16, y + 24.2);

  doc.setFont('helvetica', 'bold');
  doc.text('Agent viseur :', v14X, y + 28.5);
  doc.setFont('helvetica', 'normal');
  doc.text(isEndorsed && permit.endorsedByName ? String(permit.endorsedByName) : '-', v14X + 19, y + 28.5);

  if (isEndorsed && permit.postEndorsementHash) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(15, 118, 110);
    doc.text(`Sceau post-imputation : ${String(permit.postEndorsementHash).slice(0, 32)}...`, M + 2.5, y + 35.5);
    doc.setTextColor(15, 23, 42);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('15. Connaissement / Lettre de transport aérien', M + 124.5, y + 4.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('Bill of Lading / Air Waybill Number (LTA) :', M + 124.5, y + 8.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(isEndorsed && permit.billOfLadingNumber ? String(permit.billOfLadingNumber) : '-', M + 156, y + 18, { align: 'center' });

  if (isEndorsed) {
    doc.setDrawColor(15, 118, 110);
    doc.setFillColor(240, 253, 250);
    doc.roundedRect(M + 125.5, y + 23, 61, 11.5, 1.5, 1.5, 'FD');
    doc.setTextColor(15, 118, 110);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('VISÉ & IMPUTÉ NUMÉRIQUEMENT', M + 156, y + 28, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.text(`Le ${formatDateFR(permit.endorsedAt)}`, M + 156, y + 32.2, { align: 'center' });
    doc.setTextColor(15, 23, 42);
    doc.setDrawColor(30, 41, 59);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Document généré par le système e-CITES Sénégal (SYSCoDi / DEFCCS) - Vérification internationale : ' + verifyUrl,
    105,
    291,
    { align: 'center' }
  );

  // ==================== PAGE 2 : VERSO ====================
  doc.addPage();
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Instructions et explications / Instructions and explanations', 105, 15, { align: 'center' });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.text('(Elles correspondent aux numéros des rubriques du formulaire - Résolution Conf. 12.3 Rév. CoP19)', 105, 20, {
    align: 'center',
  });

  const leftCol = [
    "1. Cocher la case qui correspond au type de document émis (permis d'exportation, certificat de réexportation, permis d'importation ou autre). Le numéro original est unique et attribué par l'Organe de gestion DEFCCS Sénégal.",
    "2. Pour les permis d'exportation et certificats de réexportation, la date d'échéance ne peut dépasser six mois à compter de la date de délivrance (douze mois pour les permis d'importation).",
    "3-4. Le titulaire est l'exportateur pour un document de (ré)exportation, et l'importateur pour un permis d'importation. Nom, adresse complète et pays en toutes lettres.",
    "5. Les conditions particulières précisent les prescriptions nationales ou CITES applicables à l'envoi et toute justification requise (ex: code source U).",
    '5a. Codes but de la transaction :',
    ...Object.values(CITES_PURPOSE_CODES).map((p) => `   • ${p.label}`),
    '5b. Numéro du timbre de sécurité électronique comprenant le code ISO du Sénégal (SN).',
    "6. Nom, adresse et pays de l'Organe de gestion CITES (DEFCCS Sénégal).",
    "7-8. Nom scientifique (genre, espèce, sous-espèce) et nom commun conforme aux Annexes de la Convention et à Species+.",
    "9. Description précise des spécimens (vivants, peaux, bois, trophées, numéros de bagues/puces, sexe et âge le cas échéant).",
  ];

  const rightCol = [
    "10. Numéro de l'Annexe CITES (I, II ou III) et code de la source :",
    ...Object.values(CITES_SOURCE_CODES).map((s) => `   • ${s.label}`),
    "11. Nombre de spécimens ou, à défaut, poids ou volume avec l'unité précise (ne jamais utiliser de termes généraux tels que « caisses » ou « lots »).",
    "11a. Nombre total de spécimens exportés depuis le début de l'année par rapport au quota annuel éventuel.",
    "12. Pays d'origine dans lequel les spécimens ont été prélevés dans la nature, élevés en captivité ou reproduits artificiellement (obligatoire en cas de réexportation).",
    "12a. Pays de dernière réexportation, numéro et date du certificat de réexportation correspondant.",
    "13. Complété et signé numériquement par le fonctionnaire habilité de la DEFCCS dont le spécimen de signature est notifié au Secrétariat CITES.",
    "14. Complété et imputé numériquement par l'agent DEFCCS du poste frontalier (ex: AIBD, Port de Dakar) inspectant l'envoi, en indiquant les quantités effectivement exportées ou importées. Le QR Code du recto affiche en temps réel la version mise à jour après imputation.",
    '15. Numéro de la Lettre de Transport Aérien (LTA) ou du connaissement maritime.',
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  let ly = 28;
  for (const para of leftCol) {
    const wrapped = doc.splitTextToSize(para, 90);
    doc.text(wrapped, 12, ly);
    ly += wrapped.length * 3.45 + 1.5;
  }

  let ry = 28;
  for (const para of rightCol) {
    const wrapped = doc.splitTextToSize(para, 90);
    doc.text(wrapped, 108, ry);
    ry += wrapped.length * 3.45 + 1.5;
  }

  if (itemsToRender.length > 3) {
    const extraY = Math.max(ly, ry) + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('ANNEXE - SPÉCIMENS SUPPLÉMENTAIRES (BLOCS D+)', 12, extraY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    let ey = extraY + 5;
    for (const it of itemsToRender.slice(3)) {
      const line = `Bloc ${it.blockLabel} : ${it.scientificName} (${it.commonName}) - Annexe ${it.appendix} / Source ${it.sourceCode} - Autorisé : ${it.quantityAuthorized} ${it.unit}${
        isEndorsed && it.quantityEndorsed != null ? ` | Imputé Case 14 : ${it.quantityEndorsed} ${it.unit}` : ''
      } - ${it.description}`;
      const wrapped = doc.splitTextToSize(line, 186);
      doc.text(wrapped, 12, ey);
      ey += wrapped.length * 3.6 + 1.5;
    }
  }

  doc.setDrawColor(148, 163, 184);
  doc.line(12, 272, 198, 272);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text(
    "APRÈS UTILISATION, CE DOCUMENT DOIT ÊTRE RETOURNÉ À UN ORGANE DE GESTION DU PAYS D'IMPORTATION.",
    105,
    277,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.text(
    'AFTER USE, THIS DOCUMENT MUST BE RETURNED TO A MANAGEMENT AUTHORITY OF THE IMPORTING COUNTRY.',
    105,
    281.5,
    { align: 'center' }
  );

  const suffix = isEndorsed ? '_IMPUTE_CASE14' : isIssued ? '_SIGNE' : '_PROJET';
  const safeFileName = `Permis_CITES_${String(permit.permitNumber || permit.requestNumber || 'SN').replace(/[^A-Za-z0-9_-]/g, '_')}${suffix}.pdf`;
  const arrayBuffer = doc.output('arraybuffer');
  return { buffer: Buffer.from(arrayBuffer), fileName: safeFileName };
}
