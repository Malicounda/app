import {
  CITES_AUTHORITY_SENEGAL,
  CITES_PURPOSE_CODES,
  CITES_SOURCE_CODES,
  normalizeCitesPdfTemplateConfig,
  type CitesPdfSectionId,
  type CitesPdfTemplateConfig,
  type CitesPdfTextAlign,
  type CitesPermitStatus,
  type CitesPermitType,
  type CitesPurposeCode,
} from './cites.js';

export interface PdfDocLike {
  saveGraphicsState(): void;
  restoreGraphicsState(): void;
  setTextColor(r: number, g?: number, b?: number): void;
  setFillColor(r: number, g?: number, b?: number): void;
  setDrawColor(r: number, g?: number, b?: number): void;
  setLineWidth(width: number): void;
  setFont(fontName: string, fontStyle?: string): void;
  setFontSize(size: number): void;
  rect(x: number, y: number, w: number, h: number, style?: string): void;
  roundedRect(x: number, y: number, w: number, h: number, rx: number, ry: number, style?: string): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
  lines(
    lines: Array<[number, number]>,
    x: number,
    y: number,
    scale?: [number, number],
    style?: string,
    closed?: boolean
  ): void;
  text(text: string | string[], x: number, y: number, options?: Record<string, any>): void;
  splitTextToSize(text: string, maxWidth: number): string[];
  addImage(
    imageData: string,
    format: string,
    x: number,
    y: number,
    w: number,
    h: number,
    alias?: string,
    compression?: string
  ): void;
  addPage(): void;
}

export interface SharedCitesPdfItem {
  id?: number;
  blockLabel: string;
  declaredLabel?: string | null;
  scientificName?: string | null;
  commonName?: string | null;
  description: string;
  appendix?: string | null;
  sourceCode?: string | null;
  quantityAuthorized: number;
  unit: string;
  annualExportedTotal?: number | null;
  annualQuota?: number | null;
  originCountry?: string | null;
  originPermitNumber?: string | null;
  originPermitDate?: string | null;
  lastReexportCountry?: string | null;
  lastReexportCertNumber?: string | null;
  lastReexportCertDate?: string | null;
  quantityEndorsed?: number | null;
}

export interface SharedCitesPdfPermit {
  permitNumber?: string | null;
  requestNumber: string;
  verificationToken: string;
  status: CitesPermitStatus | string;
  permitType: CitesPermitType | string;
  otherPermitType?: string | null;
  validUntil?: string | null;
  importerName: string;
  importerAddress: string;
  importerCountry: string;
  exporterName: string;
  exporterAddress: string;
  exporterCountry: string;
  specialConditions?: string | null;
  purposeCode: string;
  securityStampNumber?: string | null;
  managementAuthorityName?: string | null;
  managementAuthorityAddress?: string | null;
  issuePlace?: string | null;
  issuedAt?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  signatureImage?: string | null;
  stampImage?: string | null;
  documentHash?: string | null;
  endorsedAt?: string | null;
  endorsedByName?: string | null;
  endorsementSignatureImage?: string | null;
  endorsementStampImage?: string | null;
  borderPostName?: string | null;
  endorsementNotes?: string | null;
  billOfLadingNumber?: string | null;
  postEndorsementHash?: string | null;
  items: SharedCitesPdfItem[];
}

export interface SharedCitesPdfAuthority {
  republicName?: string;
  ministryName?: string;
  authorityName?: string;
  shortAuthorityName?: string;
  address?: string;
  phone?: string;
  website?: string;
  qrVerifyBaseUrl?: string;
  pdfTemplateConfig?: Partial<CitesPdfTemplateConfig> | null;
}

export type SharedCitesPdfVersion = 'latest' | 'signed' | 'endorsed';

export interface RenderCitesPdfOptions {
  doc: PdfDocLike;
  permit: SharedCitesPdfPermit;
  authorityOverride?: SharedCitesPdfAuthority | null;
  templateOverride?: Partial<CitesPdfTemplateConfig> | null;
  version?: SharedCitesPdfVersion;
  verifyUrl: string;
  verifyDisplayLabel: string;
  qrDataUrl: string;
  tryAddImage: (doc: PdfDocLike, dataUrl: string | null | undefined, x: number, y: number, w: number, h: number) => boolean;
}

function hexToRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const m = String(hex || '').trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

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

function drawAlignedText(
  doc: PdfDocLike,
  text: string | string[],
  boxX: number,
  boxW: number,
  y: number,
  align: CitesPdfTextAlign,
  pad = 2.5
) {
  if (align === 'center') {
    doc.text(text, boxX + boxW / 2, y, { align: 'center' });
  } else if (align === 'right') {
    doc.text(text, boxX + boxW - pad, y, { align: 'right' });
  } else {
    doc.text(text, boxX + pad, y);
  }
}

function drawCheckbox(
  doc: PdfDocLike,
  x: number,
  y: number,
  checked: boolean,
  label: string,
  borderRgb: [number, number, number],
  size = 4.2,
  fontSize = 7.5
) {
  doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
  doc.setLineWidth(0.3);
  doc.rect(x, y, size, size);
  if (checked) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSize + 1);
    doc.setTextColor(15, 23, 42);
    doc.text('X', x + size * 0.24, y + size * 0.79);
  }
  doc.setFont('helvetica', checked ? 'bold' : 'normal');
  doc.setFontSize(fontSize);
  doc.setTextColor(15, 23, 42);
  doc.text(label, x + size + 1.4, y + size * 0.76);
}

/**
 * Dessine une étoile à 5 branches régulière (étoile verte du drapeau du Sénégal)
 * centrée sur (cx, cy) avec un rayon extérieur outerR (en mm).
 */
function drawFivePointStar(
  doc: PdfDocLike,
  cx: number,
  cy: number,
  outerR: number,
  fillRgb: [number, number, number]
) {
  const innerR = outerR * 0.381966;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + rad * Math.cos(angle), cy + rad * Math.sin(angle)]);
  }
  const vectors: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    vectors.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }
  doc.setFillColor(fillRgb[0], fillRgb[1], fillRgb[2]);
  doc.lines(vectors, pts[0][0], pts[0][1], [1, 1], 'F', true);
}

export function buildCitesPdfFileName(
  permit: { permitNumber?: string | null; requestNumber?: string | null; status?: string | null; endorsedAt?: string | null },
  version: SharedCitesPdfVersion = 'latest'
): string {
  const isIssued = permit.status === 'ISSUED' || permit.status === 'ENDORSED' || Boolean(permit.permitNumber);
  const isEndorsed = version === 'signed' ? false : permit.status === 'ENDORSED' || Boolean(permit.endorsedAt);
  const suffix = isEndorsed ? '_IMPUTE_CASE14' : isIssued ? '_SIGNE' : '_PROJET';
  return `Permis_CITES_${String(permit.permitNumber || permit.requestNumber || 'SN').replace(/[^A-Za-z0-9_-]/g, '_')}${suffix}.pdf`;
}

/**
 * Moteur unique client/serveur de rendu du Permis / Certificat CITES officiel (Recto + Verso).
 * Prend en charge :
 * - Modèle Sénégal officiel par défaut (avec bandeau tricolore + étoile verte à 5 branches)
 * - Modèle inspiré Maroc / ANEF (6 cases à cocher Case 1, blocs structurés A/B/C, barre Case 13 et Case 14 douanière)
 * - Personnalisation dynamique complète depuis Paramètres -> Permis (ordre des blocs, permutations, logos, couleurs, libellés, Verso).
 */
export function renderCitesOfficialPdf(opts: RenderCitesPdfOptions): void {
  const {
    doc,
    permit,
    authorityOverride,
    templateOverride,
    version = 'latest',
    verifyUrl,
    verifyDisplayLabel,
    qrDataUrl,
    tryAddImage,
  } = opts;

  const tpl = normalizeCitesPdfTemplateConfig(
    templateOverride ?? authorityOverride?.pdfTemplateConfig ?? null
  );
  const L = tpl.labels;
  const A = tpl.fieldAlignments;
  const isMorocco = tpl.preset === 'morocco_anef';

  const accentRgb = hexToRgb(tpl.accentColor, [15, 118, 110]);
  const borderRgb = hexToRgb(tpl.borderColor, [30, 41, 59]);
  const tableBgRgb = hexToRgb(tpl.tableHeaderBg, [241, 245, 249]);
  const bannerLeftRgb = hexToRgb(tpl.bannerColorLeft, [0, 133, 63]);
  const bannerCenterRgb = hexToRgb(tpl.bannerColorCenter, [253, 239, 66]);
  const bannerRightRgb = hexToRgb(tpl.bannerColorRight, [227, 27, 35]);
  const starRgb = hexToRgb(tpl.starColor, [0, 133, 63]);

  const authInfo = {
    republic: authorityOverride?.republicName || CITES_AUTHORITY_SENEGAL.republic,
    ministry: authorityOverride?.ministryName || CITES_AUTHORITY_SENEGAL.ministry,
    authorityName: authorityOverride?.authorityName || CITES_AUTHORITY_SENEGAL.authorityName,
    shortAuthorityName: authorityOverride?.shortAuthorityName || CITES_AUTHORITY_SENEGAL.shortAuthorityName,
    address: authorityOverride?.address || CITES_AUTHORITY_SENEGAL.address,
    phone: authorityOverride?.phone || CITES_AUTHORITY_SENEGAL.phone,
    website: authorityOverride?.website || CITES_AUTHORITY_SENEGAL.website,
  };

  const M = 10;
  const W = 190;
  const HALF = W / 2;

  const isIssued = permit.status === 'ISSUED' || permit.status === 'ENDORSED' || Boolean(permit.permitNumber);
  const isEndorsed = version === 'signed' ? false : permit.status === 'ENDORSED' || Boolean(permit.endorsedAt);
  const itemsToRender = Array.isArray(permit.items) ? permit.items : [];
  const blockLetters = ['A', 'B', 'C'];

  // ==================== PAGE 1 : RECTO ====================
  if (tpl.showWatermark) {
    doc.saveGraphicsState();
    if (tpl.watermarkImageData) {
      tryAddImage(doc, tpl.watermarkImageData, 55, 105, 100, 90);
    } else {
      doc.setTextColor(232, 240, 236);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isMorocco ? 30 : 26);
      const wmText = isIssued
        ? tpl.watermarkText || 'e-CITES SENEGAL - DEFCCS'
        : 'SPECIMEN / PROJET NON SIGNE';
      doc.text(wmText, 105, 158, { align: 'center', angle: tpl.watermarkAngle });
    }
    doc.restoreGraphicsState();
  }

  let y = M;

  // Bandeau tricolore supérieur Sénégal + étoile verte centrée sur la bande jaune
  if (tpl.showTopBanner) {
    const bh = tpl.bannerHeightMm;
    doc.setFillColor(bannerLeftRgb[0], bannerLeftRgb[1], bannerLeftRgb[2]);
    doc.rect(M, y, W / 3, bh, 'F');
    doc.setFillColor(bannerCenterRgb[0], bannerCenterRgb[1], bannerCenterRgb[2]);
    doc.rect(M + W / 3, y, W / 3, bh, 'F');
    doc.setFillColor(bannerRightRgb[0], bannerRightRgb[1], bannerRightRgb[2]);
    doc.rect(M + (2 * W) / 3, y, W / 3, bh, 'F');
    if (tpl.showSenegalStar) {
      drawFivePointStar(doc, M + W / 2, y + bh / 2, Math.max(0.85, bh * 0.44), starRgb);
    }
    y += bh;
  }

  doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
  doc.setLineWidth(0.35);

  // ---------- RENDERERS PAR SECTION ----------
  const renderHeaderSection = () => {
    const headerH = isMorocco ? 35 : 34;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.rect(M, y, W, headerH);
    doc.line(M + HALF, y, M + HALF, y + headerH);

    const leftX = tpl.swapHeaderSides ? M + HALF : M;
    const rightX = tpl.swapHeaderSides ? M : M + HALF;

    // -- Zone CITES / Titre --
    const logoW = tpl.citesLogoWidthMm;
    let textStartX = leftX + 25;
    if (tpl.citesLogoData) {
      const added = tryAddImage(doc, tpl.citesLogoData, leftX + 3, y + 3, logoW, Math.min(18, logoW * 0.72));
      if (added) {
        textStartX = leftX + 4 + logoW + 2;
      }
    }
    if (!tpl.citesLogoData) {
      doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isMorocco ? 18 : 16);
      doc.text(L.citesWordmark || 'CITES', leftX + 4, y + (isMorocco ? 13 : 8));
    }

    const titleAvailW = HALF - (textStartX - leftX) - 2.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isMorocco ? 6.6 : 6.8);
    doc.setTextColor(15, 23, 42);
    if (L.headerTitleLine1) {
      doc.text(doc.splitTextToSize(L.headerTitleLine1, titleAvailW).slice(0, 1), textStartX, y + (isMorocco ? 9 : 6));
    }
    if (L.headerTitleLine2) {
      doc.text(doc.splitTextToSize(L.headerTitleLine2, titleAvailW).slice(0, 1), textStartX, y + (isMorocco ? 13 : 9.5));
    }
    if (L.headerTitleLine3) {
      doc.text(doc.splitTextToSize(L.headerTitleLine3, titleAvailW).slice(0, 1), textStartX, y + (isMorocco ? 17 : 13));
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(71, 85, 105);
    if (!isMorocco || tpl.showStatusBanner) {
      if (L.headerSubtitleLine1) doc.text(L.headerSubtitleLine1, leftX + 4, y + 18.5);
      if (L.headerSubtitleLine2) doc.text(L.headerSubtitleLine2, leftX + 4, y + 22);
    } else {
      if (L.headerSubtitleLine1) doc.text(L.headerSubtitleLine1, leftX + HALF / 2, y + 24.5, { align: 'center' });
      if (L.headerSubtitleLine2) doc.text(L.headerSubtitleLine2, leftX + HALF / 2, y + 28, { align: 'center' });
    }

    if (tpl.showStatusBanner) {
      doc.setFillColor(
        isEndorsed ? accentRgb[0] : isIssued ? 5 : 100,
        isEndorsed ? accentRgb[1] : isIssued ? 150 : 116,
        isEndorsed ? accentRgb[2] : isIssued ? 105 : 139
      );
      doc.roundedRect(leftX + 4, y + 25, 86, 6.5, 1, 1, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      const bannerLabel = isEndorsed
        ? 'PERMIS ÉLECTRONIQUE SIGNÉ ET IMPUTÉ (CASE 14)'
        : isIssued
          ? 'PERMIS ÉLECTRONIQUE OFFICIEL SIGNÉ (e-CITES)'
          : 'DOSSIER EN INSTRUCTION - NON VALABLE POUR EXPORT';
      doc.text(bannerLabel, leftX + 47, y + 29.3, { align: 'center' });
    }

    // -- Zone Case 1 & Case 2 --
    doc.setTextColor(15, 23, 42);
    if (isMorocco || tpl.showOriginCheckboxes) {
      // Disposition fidèle au modèle Maroc (6 cases : 4 à gauche + 2 à droite + N° + cadre 2. valable jusqu'au)
      const cbSize = 3.6;
      const cbFs = 6.7;
      drawCheckbox(doc, rightX + 3, y + 2.5, permit.permitType === 'EXPORT', L.checkboxExport, borderRgb, cbSize, cbFs);
      drawCheckbox(doc, rightX + 3, y + 7.2, permit.permitType === 'REEXPORT', L.checkboxReexport, borderRgb, cbSize, cbFs);
      drawCheckbox(doc, rightX + 3, y + 11.9, permit.permitType === 'IMPORT', L.checkboxImport, borderRgb, cbSize, cbFs);
      drawCheckbox(
        doc,
        rightX + 3,
        y + 16.6,
        permit.permitType === 'OTHER',
        permit.permitType === 'OTHER' && permit.otherPermitType
          ? `${L.checkboxOther}: ${String(permit.otherPermitType).slice(0, 14)}`
          : L.checkboxOther,
        borderRgb,
        cbSize,
        cbFs
      );

      const isOriginPermit =
        permit.permitType === 'OTHER' && String(permit.otherPermitType || '').toUpperCase().includes('PERMIS');
      const isOriginCert =
        permit.permitType === 'OTHER' && String(permit.otherPermitType || '').toUpperCase().includes('CERT');
      drawCheckbox(doc, rightX + 48, y + 2.5, isOriginPermit, L.checkboxOriginPermit, borderRgb, cbSize, cbFs);
      drawCheckbox(doc, rightX + 48, y + 7.2, isOriginCert, L.checkboxOriginCert, borderRgb, cbSize, cbFs);

      // N° permis
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(15, 23, 42);
      doc.text(L.permitNumberLabel || 'N° :', rightX + 48, y + 18.8);
      doc.setFontSize(8.8);
      doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.text(String(permit.permitNumber || permit.requestNumber || ''), rightX + 58, y + 18.8);

      // Cadre Case 2 : 2. valable jusqu'au
      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      doc.rect(rightX + 45, y + 21.5, HALF - 47.5, 11.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(L.case2Title || "2. valable jusqu'au", rightX + 47, y + 25.5);
      doc.setFontSize(9.5);
      drawAlignedText(doc, formatDateFR(permit.validUntil), rightX + 45, HALF - 47.5, y + 30.8, A.case2ValidUntil, 2);
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(L.case1Title, rightX + 2.5, y + 4.5);

      drawCheckbox(doc, rightX + 3, y + 6.5, permit.permitType === 'EXPORT', L.checkboxExport, borderRgb);
      drawCheckbox(doc, rightX + 48, y + 6.5, permit.permitType === 'REEXPORT', L.checkboxReexport, borderRgb);
      drawCheckbox(doc, rightX + 3, y + 12.5, permit.permitType === 'IMPORT', L.checkboxImport, borderRgb);
      drawCheckbox(
        doc,
        rightX + 48,
        y + 12.5,
        permit.permitType === 'OTHER',
        permit.permitType === 'OTHER' && permit.otherPermitType
          ? `AUTRE: ${String(permit.otherPermitType).slice(0, 18)}`
          : L.checkboxOther,
        borderRgb
      );

      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      doc.line(rightX, y + 19, rightX + HALF, y + 19);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(L.permitNumberLabel, rightX + 2.5, y + 23.2);
      doc.setFontSize(9.5);
      doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.text(String(permit.permitNumber || permit.requestNumber || ''), rightX + 38, y + 23.2);

      doc.line(rightX, y + 25.5, rightX + HALF, y + 25.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(L.case2Title, rightX + 2.5, y + 30.5);
      doc.setFontSize(9.5);
      drawAlignedText(doc, formatDateFR(permit.validUntil), rightX + 46, HALF - 48, y + 30.5, A.case2ValidUntil, 2);
    }

    y += headerH;
  };

  const renderPartiesSection = () => {
    const partyH = 26;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.rect(M, y, W, partyH);
    doc.line(M + HALF, y, M + HALF, y + partyH);

    const impX = tpl.swapPartiesSides ? M + HALF : M;
    const expX = tpl.swapPartiesSides ? M : M + HALF;
    doc.line(impX, y + 19, impX + HALF, y + 19);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(L.case3Title, impX + 2.5, y + 4);
    doc.setFontSize(8.2);
    drawAlignedText(doc, String(permit.importerName || ''), impX, HALF, y + 9, A.case3Importer, 2.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    drawAlignedText(
      doc,
      doc.splitTextToSize(String(permit.importerAddress || ''), HALF - 5).slice(0, 2),
      impX,
      HALF,
      y + 13,
      A.case3Importer,
      2.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(L.case3aTitle, impX + 2.5, y + 23.5);
    doc.setFontSize(8.5);
    drawAlignedText(
      doc,
      String(permit.importerCountry || '').toUpperCase(),
      impX + 38,
      HALF - 40,
      y + 23.5,
      A.case3Importer,
      2
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(L.case4Title, expX + 2.5, y + 4);
    doc.setFontSize(8.2);
    drawAlignedText(doc, String(permit.exporterName || ''), expX, HALF, y + 9, A.case4Exporter, 2.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    drawAlignedText(
      doc,
      doc.splitTextToSize(String(permit.exporterAddress || ''), HALF - 5).slice(0, 2),
      expX,
      HALF,
      y + 13,
      A.case4Exporter,
      2.5
    );
    doc.setFont('helvetica', 'bold');
    drawAlignedText(
      doc,
      `Pays : ${String(permit.exporterCountry || 'Sénégal').toUpperCase()}`,
      expX,
      HALF,
      y + 23.5,
      A.case4Exporter,
      2.5
    );

    y += partyH;
  };

  const renderConditionsSection = () => {
    const condH = 29;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.rect(M, y, W, condH);
    doc.line(M + HALF, y, M + HALF, y + condH);

    const condX = tpl.swapConditionsSides ? M + HALF : M;
    const authX = tpl.swapConditionsSides ? M : M + HALF;

    doc.line(condX, y + 19.5, condX + HALF, y + 19.5);
    doc.line(condX + HALF / 2, y + 19.5, condX + HALF / 2, y + condH);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(L.case5Title, condX + 2.5, y + 4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    const condLines = doc.splitTextToSize(String(permit.specialConditions || 'Néant / None'), HALF - 5).slice(0, 4);
    drawAlignedText(doc, condLines, condX, HALF, y + 8.2, A.case5Conditions, 2.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.text(L.case5aTitle, condX + 2.5, y + 23);
    const purposeLabel =
      CITES_PURPOSE_CODES[permit.purposeCode as CitesPurposeCode]?.label || String(permit.purposeCode || '');
    doc.setFontSize(isMorocco ? 9 : 7.8);
    drawAlignedText(
      doc,
      isMorocco ? String(permit.purposeCode || '') : purposeLabel.slice(0, 26),
      condX,
      HALF / 2,
      y + 27.2,
      A.case5aPurpose,
      2.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.text(L.case5bTitle, condX + HALF / 2 + 2.5, y + 23);
    doc.setFontSize(8.2);
    drawAlignedText(
      doc,
      String(permit.securityStampNumber || '-'),
      condX + HALF / 2,
      HALF / 2,
      y + 27.2,
      A.case5bStamp,
      2.5
    );

    // Case 6 : Organe de gestion (avec support logo dynamique positionnable & alignement texte)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.text(L.case6Title, authX + 2.5, y + 4);

    let authTextY = y + 9.2;
    const authCenterX = authX + HALF / 2;
    if (tpl.authorityLogoData) {
      const lh = tpl.authorityLogoHeightMm;
      const lw = lh * 1.4;
      const lx =
        tpl.authorityLogoAlign === 'left'
          ? authX + 3
          : tpl.authorityLogoAlign === 'right'
            ? authX + HALF - lw - 3
            : authCenterX - lw / 2;
      if (tryAddImage(doc, tpl.authorityLogoData, lx, y + 5.2, lw, lh)) {
        authTextY = Math.min(y + 16.5, y + 5.8 + lh + 2.2);
      }
    }

    doc.setFontSize(tpl.authorityLogoData ? 7.6 : 8.5);
    doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    drawAlignedText(doc, authInfo.republic, authX, HALF, authTextY, A.case6Authority, 2.5);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(tpl.authorityLogoData ? 6.5 : 7.2);
    if (!tpl.authorityLogoData) {
      drawAlignedText(doc, authInfo.ministry, authX, HALF, authTextY + 4, A.case6Authority, 2.5);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      drawAlignedText(doc, authInfo.shortAuthorityName, authX, HALF, authTextY + 8.3, A.case6Authority, 2.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      drawAlignedText(doc, authInfo.address, authX, HALF, authTextY + 12.5, A.case6Authority, 2.5);
      drawAlignedText(
        doc,
        `Tél : ${authInfo.phone}  |  Web : ${authInfo.website}`,
        authX,
        HALF,
        authTextY + 16.5,
        A.case6Authority,
        2.5
      );
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      drawAlignedText(doc, authInfo.shortAuthorityName, authX, HALF, authTextY + 3.4, A.case6Authority, 2.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      drawAlignedText(doc, authInfo.address.slice(0, 62), authX, HALF, authTextY + 6.8, A.case6Authority, 2.5);
      drawAlignedText(
        doc,
        `Tél : ${authInfo.phone} | ${authInfo.website}`,
        authX,
        HALF,
        authTextY + 10,
        A.case6Authority,
        2.5
      );
    }

    y += condH;
  };

  const renderSpecimensSection = () => {
    const colX = [M, M + 7, M + 58, M + 120, M + 142, M + 166, M + W];
    const thH = 9.5;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.setFillColor(tableBgRgb[0], tableBgRgb[1], tableBgRgb[2]);
    doc.rect(M, y, W, thH, 'FD');
    for (let i = 1; i < colX.length - 1; i++) {
      doc.line(colX[i], y, colX[i], y + thH);
    }
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.text(L.colBlock, colX[0] + 1.2, y + 5.5);
    doc.text(L.colSpeciesTop, colX[1] + 1.5, y + 4);
    doc.setFont('helvetica', 'normal');
    doc.text(L.colSpeciesSub, colX[1] + 1.5, y + 7.5);
    doc.setFont('helvetica', 'bold');
    doc.text(L.colDescTop, colX[2] + 1.5, y + 4);
    doc.setFont('helvetica', 'normal');
    doc.text(L.colDescSub, colX[2] + 1.5, y + 7.5);
    doc.setFont('helvetica', 'bold');
    doc.text(L.colAppendixTop, colX[3] + 1.5, y + 4);
    doc.text(L.colAppendixSub, colX[3] + 1.5, y + 7.5);
    doc.text(L.colQtyTop, colX[4] + 1.5, y + 4);
    doc.text(L.colQtySub, colX[4] + 1.5, y + 7.5);
    doc.text(L.colQuotaTop, colX[5] + 1.5, y + 4);
    doc.text(L.colQuotaSub, colX[5] + 1.5, y + 7.5);

    y += thH;

    const blockH = 26;
    for (let idx = 0; idx < 3; idx++) {
      const it = itemsToRender[idx];
      const row1H = 16.5;

      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      doc.rect(M, y, W, blockH);
      doc.line(colX[1], y, colX[1], y + blockH);
      doc.line(colX[1], y + row1H, M + W, y + row1H);
      doc.line(colX[2], y, colX[2], y + row1H);
      doc.line(colX[3], y, colX[3], y + row1H);
      doc.line(colX[4], y, colX[4], y + row1H);
      doc.line(colX[5], y, colX[5], y + row1H);

      const mid12 = colX[1] + (W - 7) / 2;
      doc.line(mid12, y + row1H, mid12, y + blockH);

      if (isMorocco) {
        // Sub-colonnes fidèles à la page 6 du modèle Maroc : Permis n° / Date et Certificat n° / Date
        const sub1 = colX[1] + 40;
        const sub2 = colX[1] + 68;
        const sub3 = mid12 + 40;
        const sub4 = mid12 + 68;
        doc.line(sub1, y + row1H, sub1, y + blockH);
        doc.line(sub2, y + row1H, sub2, y + blockH);
        doc.line(sub3, y + row1H, sub3, y + blockH);
        doc.line(sub4, y + row1H, sub4, y + blockH);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(String(it?.blockLabel || blockLetters[idx]), colX[0] + 3.5, y + blockH / 2 + 1.5, { align: 'center' });

      if (it) {
        if (isMorocco) {
          // Petits repères 7/8, 9, 10, 11, 11a en haut de chaque cellule comme le modèle Maroc
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(5.4);
          doc.setTextColor(100, 116, 139);
          doc.text('7/8', colX[1] + 1.2, y + 2.8);
          doc.text('9', colX[2] + 1.2, y + 2.8);
          doc.text('10', colX[3] + 1.2, y + 2.8);
          doc.text('11', colX[4] + 1.2, y + 2.8);
          doc.text('11a', colX[5] + 1.2, y + 2.8);
          doc.setTextColor(15, 23, 42);
        }

        const topOffset = isMorocco ? 1.6 : 0;
        doc.setFont('helvetica', 'bolditalic');
        doc.setFontSize(7.8);
        doc.text(
          doc.splitTextToSize(String(it.scientificName || it.declaredLabel || '-'), colX[2] - colX[1] - 3).slice(0, 2),
          colX[1] + 1.5,
          y + 5 + topOffset
        );
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.1);
        doc.text(
          doc.splitTextToSize(String(it.commonName || '-'), colX[2] - colX[1] - 3).slice(0, 2),
          colX[1] + 1.5,
          y + 11.8 + topOffset * 0.6
        );

        doc.setFontSize(7.1);
        doc.text(
          doc.splitTextToSize(String(it.description || '-'), colX[3] - colX[2] - 3).slice(0, 4),
          colX[2] + 1.5,
          y + 4.5 + topOffset
        );

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.text(`${it.appendix || '-'}   /   ${it.sourceCode || '-'}`, (colX[3] + colX[4]) / 2, y + 9.8, {
          align: 'center',
        });

        doc.setFontSize(8.2);
        doc.text(`${it.quantityAuthorized ?? 0}`, (colX[4] + colX[5]) / 2, y + 7.8, { align: 'center' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.text(String(it.unit || 'spécimens'), (colX[4] + colX[5]) / 2, y + 12.2, { align: 'center' });

        const quotaTxt =
          it.annualQuota != null
            ? `${it.annualExportedTotal ?? it.quantityAuthorized} / ${it.annualQuota}`
            : it.annualExportedTotal != null
              ? String(it.annualExportedTotal)
              : '-';
        doc.setFontSize(7.3);
        doc.text(quotaTxt, (colX[5] + colX[6]) / 2, y + 9.8, { align: 'center' });

        // Cases 12 & 12a
        if (isMorocco) {
          const sub1 = colX[1] + 40;
          const sub2 = colX[1] + 68;
          const sub3 = mid12 + 40;
          const sub4 = mid12 + 68;
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(5.7);
          doc.text("12. Pays d'origine*", colX[1] + 1.2, y + row1H + 3);
          doc.text('Permis n°', sub1 + 1.2, y + row1H + 3);
          doc.text('Date', sub2 + 1.2, y + row1H + 3);
          doc.text('12a. Pays de provenance', mid12 + 1.2, y + row1H + 3);
          doc.text('Certificat n°', sub3 + 1.2, y + row1H + 3);
          doc.text('Date', sub4 + 1.2, y + row1H + 3);

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.8);
          doc.text(String(it.originCountry || permit.exporterCountry || 'Sénégal').slice(0, 22), colX[1] + 1.2, y + row1H + 7.5);
          doc.text(String(it.originPermitNumber || '-').slice(0, 16), sub1 + 1.2, y + row1H + 7.5);
          doc.text(it.originPermitDate ? formatDateFR(it.originPermitDate) : '-', sub2 + 1.2, y + row1H + 7.5);
          doc.text(String(it.lastReexportCountry || '-').slice(0, 22), mid12 + 1.2, y + row1H + 7.5);
          doc.text(String(it.lastReexportCertNumber || '-').slice(0, 16), sub3 + 1.2, y + row1H + 7.5);
          doc.text(it.lastReexportCertDate ? formatDateFR(it.lastReexportCertDate) : '-', sub4 + 1.2, y + row1H + 7.5);
        } else {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.text(L.case12Title, colX[1] + 1.5, y + row1H + 3.5);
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
          doc.text(L.case12aTitle, mid12 + 1.5, y + row1H + 3.5);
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
        }
      } else {
        doc.setDrawColor(180, 188, 198);
        doc.line(colX[1] + 2, y + 2, M + W - 2, y + blockH - 2);
        doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.text('BLOC INUTILISÉ / UNUSED BLOCK', M + HALF, y + blockH / 2 + 1, { align: 'center' });
        doc.setTextColor(15, 23, 42);
      }
      y += blockH;
    }

    // Note astérisque Case 12
    if (isMorocco) {
      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      doc.rect(M, y, W, 6);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(5.8);
      doc.setTextColor(51, 65, 85);
      doc.text(doc.splitTextToSize(L.footnoteCase12, W - 4).slice(0, 2), M + 2, y + 2.8);
      doc.setTextColor(15, 23, 42);
      y += 6;
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(6);
      doc.setTextColor(71, 85, 105);
      doc.text(doc.splitTextToSize(L.footnoteCase12, W - 2).slice(0, 1), M + 1, y + 3.2);
      doc.setTextColor(15, 23, 42);
      y += 5;
    }
  };

  const renderIssuanceSection = () => {
    const box13H = isMorocco ? 34 : 38;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.rect(M, y, W, box13H);

    // Largeurs dynamiques des 3 emplacements selon case13Order (authority=115mm, signature=35mm, qr=40mm)
    const slotWidths: Record<'authority' | 'signature' | 'qr', number> = {
      authority: 115,
      signature: 35,
      qr: 40,
    };
    let cursorX = M;
    tpl.case13Order.forEach((slot, idx) => {
      const sw = slotWidths[slot];
      if (idx > 0) {
        doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
        doc.line(cursorX, y, cursorX, y + box13H);
      }

      if (slot === 'authority') {
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.text(L.case13Title, cursorX + 2.5, y + 4.5);
        doc.setFontSize(8.2);
        doc.text(doc.splitTextToSize(authInfo.authorityName, sw - 5).slice(0, 2), cursorX + 2.5, y + 9.2);

        if (isMorocco) {
          // Ligne de séparation horizontale façon Page 6 : Lieu | Date | Timbre de sécurité
          const barY = y + box13H - 10;
          doc.line(cursorX, barY, cursorX + sw, barY);
          doc.line(cursorX + 38, barY, cursorX + 38, y + box13H);
          doc.line(cursorX + 74, barY, cursorX + 74, y + box13H);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.text('Lieu', cursorX + 2, barY + 3.5);
          doc.text('Date', cursorX + 40, barY + 3.5);
          doc.text('Timbre de sécurité', cursorX + 76, barY + 3.5);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.text(String(permit.issuePlace || 'Dakar').slice(0, 20), cursorX + 2, barY + 8);
          doc.text(formatDateFR(permit.issuedAt), cursorX + 40, barY + 8);
          doc.text(String(permit.securityStampNumber || '-').slice(0, 20), cursorX + 76, barY + 8);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          doc.text(
            permit.signatoryName ? String(permit.signatoryName).toUpperCase() : 'En attente de signature',
            cursorX + 2.5,
            y + 18.2
          );
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.5);
          doc.text(doc.splitTextToSize(String(permit.signatoryTitle || ''), sw - 5).slice(0, 1), cursorX + 2.5, y + 21.8);
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.text(`Lieu / Place : ${permit.issuePlace || 'Dakar'}`, cursorX + 2.5, y + 15.5);
          doc.text(`Date de délivrance : ${formatDateFR(permit.issuedAt)}`, cursorX + 58, y + 15.5);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          doc.text(L.case13SignatoryHeading, cursorX + 2.5, y + 21.5);
          doc.setFontSize(8.3);
          doc.text(
            permit.signatoryName ? String(permit.signatoryName).toUpperCase() : 'En attente de signature',
            cursorX + 2.5,
            y + 26
          );
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7);
          doc.text(doc.splitTextToSize(String(permit.signatoryTitle || ''), sw - 5).slice(0, 2), cursorX + 2.5, y + 30);

          if (permit.documentHash) {
            doc.setFont('courier', 'normal');
            doc.setFontSize(5.8);
            doc.setTextColor(71, 85, 105);
            doc.text(`SHA-256 : ${String(permit.documentHash).slice(0, 44)}...`, cursorX + 2.5, y + 36.2);
            doc.setTextColor(15, 23, 42);
          }
        }
      } else if (slot === 'signature') {
        const cx = cursorX + sw / 2;
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.3);
        doc.text(L.case13StampHeading, cx, y + 4.3, { align: 'center' });
        const hasSig = tryAddImage(doc, permit.signatureImage, cursorX + 2.5, y + 6.5, 30, 12.5);
        const hasStamp = tryAddImage(doc, permit.stampImage, cursorX + 6.5, y + 19.5, 22, 12.5);
        if (!hasSig && !hasStamp) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(6.5);
          doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
          doc.text(isIssued ? 'Signé électroniquement' : 'Non signé', cx, y + 16.5, { align: 'center' });
          if (isIssued && permit.signatoryName) {
            doc.setFont('helvetica', 'bold');
            doc.text(String(permit.signatoryName).slice(0, 22), cx, y + 21.5, { align: 'center' });
          }
          doc.setTextColor(15, 23, 42);
        }
      } else if (slot === 'qr') {
        const cx = cursorX + sw / 2;
        const qrSize = isMorocco ? 22 : 24;
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.2);
        doc.text(L.case13QrHeading, cx, y + 3.8, { align: 'center' });
        doc.addImage(qrDataUrl, 'PNG', cx - qrSize / 2, y + 4.8, qrSize, qrSize);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.3);
        doc.text(L.case13QrScanHint, cx, y + 4.8 + qrSize + 2.6, { align: 'center' });
        if (!isMorocco) {
          doc.setFontSize(4.9);
          doc.text(verifyDisplayLabel, cx, y + 35.4, { align: 'center' });
        }
      }

      cursorX += sw;
    });

    y += box13H;
  };

  const renderBorderSection = () => {
    const box14H = 38;
    doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    doc.setLineWidth(0.35);
    doc.rect(M, y, W, box14H);

    const w14 = 122;
    const w15 = W - w14;
    const x14 = tpl.swapBorderSides ? M + w15 : M;
    const x15 = tpl.swapBorderSides ? M : M + w14;
    const splitX = tpl.swapBorderSides ? M + w15 : M + w14;
    doc.line(splitX, y, splitX, y + box14H);

    // Case 14
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.text(L.case14Title, x14 + 2.5, y + 4.2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.text(L.case14Subtitle, x14 + 2.5, y + 7.8);

    const t14X = x14 + 2.5;
    const t14Y = y + 9.5;
    const t14W = 50;
    doc.rect(t14X, t14Y, t14W, 21);
    doc.line(t14X + 13, t14Y, t14X + 13, t14Y + 21);
    doc.line(t14X, t14Y + 5.5, t14X + t14W, t14Y + 5.5);
    doc.line(t14X, t14Y + 10.7, t14X + t14W, t14Y + 10.7);
    doc.line(t14X, t14Y + 15.9, t14X + t14W, t14Y + 15.9);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.text(L.colBlock, t14X + 6.5, t14Y + 3.8, { align: 'center' });
    doc.text('Quantité imputée', t14X + 31.5, t14Y + 3.8, { align: 'center' });

    for (let idx = 0; idx < 3; idx++) {
      const rowY = t14Y + 5.5 + idx * 5.2;
      const it = itemsToRender[idx];
      doc.setFont('helvetica', 'bold');
      doc.text(blockLetters[idx], t14X + 6.5, rowY + 3.7, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      if (isEndorsed && it && it.quantityEndorsed !== null && it.quantityEndorsed !== undefined) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
        doc.text(`${it.quantityEndorsed} ${it.unit}`, t14X + 31.5, rowY + 3.7, { align: 'center' });
        doc.setTextColor(15, 23, 42);
      } else if (!it) {
        doc.text('---', t14X + 31.5, rowY + 3.7, { align: 'center' });
      }
    }

    const v14X = x14 + 55.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.text(L.case14PostLabel, v14X, y + 12.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.text(
      doc
        .splitTextToSize(
          isEndorsed && permit.borderPostName ? String(permit.borderPostName) : 'En attente de visa frontalier',
          62
        )
        .slice(0, 2),
      v14X,
      y + 16.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.text('Date visa :', v14X, y + 24.2);
    doc.setFont('helvetica', 'normal');
    doc.text(isEndorsed ? formatDateFR(permit.endorsedAt) : '-', v14X + 16, y + 24.2);

    doc.setFont('helvetica', 'bold');
    doc.text(isMorocco ? 'Signature / Agent :' : 'Agent viseur :', v14X, y + 28.5);
    doc.setFont('helvetica', 'normal');
    doc.text(isEndorsed && permit.endorsedByName ? String(permit.endorsedByName) : '-', v14X + 23, y + 28.5);

    if (isEndorsed && (permit.endorsementSignatureImage || permit.endorsementStampImage)) {
      if (permit.endorsementSignatureImage) {
        tryAddImage(doc, permit.endorsementSignatureImage, x14 + w14 - 38, y + 20.5, 18, 9);
      }
      if (permit.endorsementStampImage) {
        tryAddImage(doc, permit.endorsementStampImage, x14 + w14 - 19, y + 20.5, 16, 12);
      }
    }

    if (isEndorsed && permit.postEndorsementHash) {
      doc.setFont('courier', 'normal');
      doc.setFontSize(5.5);
      doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.text(`Sceau post-imputation : ${String(permit.postEndorsementHash).slice(0, 32)}...`, x14 + 2.5, y + 35.5);
      doc.setTextColor(15, 23, 42);
    }

    // Case 15
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.text(L.case15Title, x15 + 2.5, y + 4.5);
    if (L.case15Subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      doc.text(L.case15Subtitle, x15 + 2.5, y + 8.5);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    drawAlignedText(
      doc,
      isEndorsed && permit.billOfLadingNumber ? String(permit.billOfLadingNumber) : '-',
      x15,
      w15,
      y + 18,
      A.case15Lta,
      3
    );

    if (isEndorsed) {
      doc.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.setFillColor(240, 253, 250);
      doc.roundedRect(x15 + 3.5, y + 23, w15 - 7, 11.5, 1.5, 1.5, 'FD');
      doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.text('VISÉ ET IMPUTÉ NUMÉRIQUEMENT', x15 + w15 / 2, y + 28, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      doc.text(`Le ${formatDateFR(permit.endorsedAt)}`, x15 + w15 / 2, y + 32.2, { align: 'center' });
      doc.setTextColor(15, 23, 42);
      doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
    }

    y += box14H;
  };

  const sectionRenderers: Record<CitesPdfSectionId, () => void> = {
    header_1_2: renderHeaderSection,
    parties_3_4: renderPartiesSection,
    conditions_5_6: renderConditionsSection,
    specimens_7_12: renderSpecimensSection,
    issuance_13: renderIssuanceSection,
    border_14_15: renderBorderSection,
  };

  for (const sectionId of tpl.sectionOrder) {
    if (tpl.hiddenSections.includes(sectionId)) continue;
    sectionRenderers[sectionId]?.();
  }

  // Pied de page Recto
  if (tpl.showRectoFooter) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(100, 116, 139);
    doc.text(`${L.rectoFooterPrefix} ${verifyUrl}`, 105, 291, { align: 'center' });
  }

  // ==================== PAGE 2 : VERSO ====================
  if (!tpl.showVerso) return;

  doc.addPage();
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(L.versoTitle, 105, 15, { align: 'center' });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.text(L.versoSubtitle, 105, 20, { align: 'center' });

  const defaultLeftCol = [
    `1. Cocher la case qui correspond au type de document émis (permis d'exportation, certificat de réexportation, permis d'importation ou autre). Le numéro original est unique et attribué par l'Organe de gestion ${authInfo.shortAuthorityName}.`,
    "2. Pour les permis d'exportation et certificats de réexportation, la date d'échéance ne peut dépasser six mois à compter de la date de délivrance (douze mois pour les permis d'importation).",
    "3-4. Le titulaire est l'exportateur pour un document de (ré)exportation, et l'importateur pour un permis d'importation. Nom, adresse complète et pays en toutes lettres.",
    "5. Les conditions particulières précisent les prescriptions nationales ou CITES applicables à l'envoi et toute justification requise (ex: code source U).",
    '5a. Codes but de la transaction :',
    ...Object.values(CITES_PURPOSE_CODES).map((p) => `   • ${p.label}`),
    '5b. Numéro du timbre de sécurité électronique.',
    `6. Nom, adresse et pays de l'Organe de gestion CITES (${authInfo.shortAuthorityName}).`,
    '7-8. Nom scientifique (genre, espèce, sous-espèce) et nom commun conforme aux Annexes de la Convention et à Species+.',
    '9. Description précise des spécimens (vivants, peaux, bois, trophées, numéros de bagues/puces, sexe et âge le cas échéant).',
  ];

  const defaultRightCol = [
    "10. Numéro de l'Annexe CITES (I, II ou III) et code de la source :",
    ...Object.values(CITES_SOURCE_CODES).map((s) => `   • ${s.label}`),
    "11. Nombre de spécimens ou, à défaut, poids ou volume avec l'unité précise (ne jamais utiliser de termes généraux tels que « caisses » ou « lots »).",
    "11a. Nombre total de spécimens exportés depuis le début de l'année par rapport au quota annuel éventuel.",
    "12. Pays d'origine dans lequel les spécimens ont été prélevés dans la nature, élevés en captivité ou reproduits artificiellement (obligatoire en cas de réexportation).",
    '12a. Pays de dernière réexportation, numéro et date du certificat de réexportation correspondant.',
    "13. Complété et signé numériquement par le fonctionnaire habilité de l'Organe de gestion dont le spécimen de signature est notifié au Secrétariat CITES.",
    "14. Complété et imputé numériquement par l'agent du poste frontalier ou des douanes inspectant l'envoi, en indiquant les quantités effectivement exportées ou importées. Le QR Code du recto affiche en temps réel la version mise à jour après imputation.",
    '15. Numéro de la Lettre de Transport Aérien (LTA) ou du connaissement maritime.',
  ];

  const leftCol = tpl.customVersoLeftText.trim()
    ? tpl.customVersoLeftText.split(/\r?\n/).filter((l) => l.trim().length > 0)
    : defaultLeftCol;
  const rightCol = tpl.customVersoRightText.trim()
    ? tpl.customVersoRightText.split(/\r?\n/).filter((l) => l.trim().length > 0)
    : defaultRightCol;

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
      const line = `Bloc ${it.blockLabel} : ${it.scientificName || it.declaredLabel || '-'} (${it.commonName || '-'}) - Annexe ${it.appendix || '-'} / Source ${it.sourceCode || '-'} - Autorisé : ${it.quantityAuthorized} ${it.unit}${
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
  doc.text(L.versoFooterFr, 105, 277, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.text(L.versoFooterEn, 105, 281.5, { align: 'center' });
}
