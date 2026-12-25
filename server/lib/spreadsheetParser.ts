import zlib from 'zlib';
import { decodeTextBufferSmart, normalizeOriginalFilename } from './filenameEncoding.js';

export interface ParsedSheet {
  name: string;
  rows: string[][];
}

export interface ParsedArchiveRow {
  year: number;
  campaignLabel: string;
  huntersTouristes: number | null;
  huntersResidentsCoutumiers: number | null;
  huntersTotal: number | null;
  permitsTouristes: number | null;
  permitsResidents: number | null;
  permitsCoutumiers: number | null;
  permitsTotal: number | null;
  prelevCanards: number | null;
  prelevColumbides: number | null;
  prelevFrancolins: number | null;
  prelevGangas: number | null;
  prelevPhacocheres: number | null;
  prelevPintades: number | null;
  prelevTotal: number | null;
  falemeQuota: number | null;
  falemeExecute: number | null;
  falemeTauxPct: number | null;
  recettesPermisFcfa: number | null;
  recettesPermisPetiteChasseFcfa: number | null;
  recettesPermisGibierEauFcfa: number | null;
  recettesPermisGrandeChasseFcfa: number | null;
  recettesTaxesAbattageFcfa: number | null;
  recettesAmodiationFcfa: number | null;
  recettesLicenceAmodiationFcfa: number | null;
  recettesTaxeAmodiationFcfa: number | null;
  recettesAutresRedevancesFcfa: number | null;
  recettesContentieuxFcfa: number | null;
  recettesFcfa: number | null;
  source?: string | null;
  notes?: string | null;
}

export interface ParseArchiveFileResult {
  detectedFormat: 'xlsx' | 'csv';
  sheetNames: string[];
  rows: ParsedArchiveRow[];
  warnings: string[];
  skippedRows: number;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    idx = idx * 26 + (up.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Lecteur ZIP minimal sans dépendance (supporte méthodes 0 STORE et 8 DEFLATE via zlib natif Node.js).
 */
export function unzipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  if (buffer.length < 22) {
    throw new Error('Fichier XLSX invalide ou tronqué');
  }

  // Rechercher End Of Central Directory (0x06054b50) depuis la fin
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Archive XLSX non reconnue (signature ZIP absente)');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  let pos = centralDirOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      break;
    }
    const compressionMethod = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const fileNameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const rawNameBuf = buffer.subarray(pos + 46, pos + 46 + fileNameLen);
    const fileName = normalizeOriginalFilename(decodeTextBufferSmart(rawNameBuf));

    pos += 46 + fileNameLen + extraLen + commentLen;

    if (fileName.endsWith('/')) continue;
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buffer.subarray(dataStart, dataStart + compressedSize);

    let fileData: Buffer;
    try {
      if (compressionMethod === 0) {
        fileData = rawSlice;
      } else if (compressionMethod === 8) {
        fileData = zlib.inflateRawSync(rawSlice);
      } else {
        continue;
      }
    } catch {
      // Ignorer uniquement cette entrée corrompue ou non supportée sans bloquer le reste de l'archive
      continue;
    }
    entries.set(fileName.replace(/\\/g, '/'), fileData);
  }

  return entries;
}

function parseSharedStrings(xml: string): string[] {
  const result: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    result.push(parts.join(''));
  }
  return result;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowContent = rowMatch[1];
    const rowArr: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackColIdx = 0;

    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const attrs = cellMatch[1];
      const cellBody = cellMatch[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : fallbackColIdx;
      fallbackColIdx = colIdx + 1;

      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeMatch ? typeMatch[1] : '';

      let val = '';
      if (cellType === 'inlineStr') {
        const parts: string[] = [];
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRegex.exec(cellBody)) !== null) {
          parts.push(decodeXmlEntities(tm[1]));
        }
        val = parts.join('');
      } else {
        const vMatch = cellBody.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const idx = parseInt(rawV, 10);
          val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
        } else {
          val = rawV;
        }
      }

      while (rowArr.length < colIdx) rowArr.push('');
      rowArr[colIdx] = val.trim();
    }

    if (rowArr.some((c) => c !== '')) {
      rows.push(rowArr);
    }
  }

  return rows;
}

export function parseXlsxBuffer(buffer: Buffer): ParsedSheet[] {
  const entries = unzipEntries(buffer);
  const sharedStringsBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsBuf ? parseSharedStrings(sharedStringsBuf.toString('utf8')) : [];

  const relMap = new Map<string, string>();
  const relsBuf = entries.get('xl/_rels/workbook.xml.rels');
  if (relsBuf) {
    const relsXml = relsBuf.toString('utf8');
    const relRegex = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/?>/g;
    let rm: RegExpExecArray | null;
    while ((rm = relRegex.exec(relsXml)) !== null) {
      let target = rm[2].replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      relMap.set(rm[1], target);
    }
  }

  const sheets: ParsedSheet[] = [];
  const wbBuf = entries.get('xl/workbook.xml');
  if (wbBuf) {
    const wbXml = wbBuf.toString('utf8');
    const sheetRegex = /<sheet\b([^>]*)\/?>/g;
    let sm: RegExpExecArray | null;
    let idx = 1;
    while ((sm = sheetRegex.exec(wbXml)) !== null) {
      const attrs = sm[1];
      const nameMatch = attrs.match(/\bname="([^"]+)"/);
      const rIdMatch = attrs.match(/\br:id="([^"]+)"/);
      const name = nameMatch ? decodeXmlEntities(nameMatch[1]) : `Feuille ${idx}`;
      const target = (rIdMatch && relMap.get(rIdMatch[1])) || `xl/worksheets/sheet${idx}.xml`;
      const sheetBuf = entries.get(target);
      if (sheetBuf) {
        sheets.push({
          name,
          rows: parseWorksheetXml(sheetBuf.toString('utf8'), sharedStrings),
        });
      }
      idx++;
    }
  }

  if (sheets.length === 0) {
    const sheetKeys = Array.from(entries.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort();
    for (let i = 0; i < sheetKeys.length; i++) {
      const buf = entries.get(sheetKeys[i]);
      if (buf) {
        sheets.push({
          name: `Feuille ${i + 1}`,
          rows: parseWorksheetXml(buf.toString('utf8'), sharedStrings),
        });
      }
    }
  }

  return sheets;
}

export function parseCsvBuffer(buffer: Buffer): ParsedSheet[] {
  const text = decodeTextBufferSmart(buffer);

  const firstNonEmptyLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const semiCount = (firstNonEmptyLine.match(/;/g) || []).length;
  const commaCount = (firstNonEmptyLine.match(/,/g) || []).length;
  const tabCount = (firstNonEmptyLine.match(/\t/g) || []).length;
  const delimiter = tabCount > semiCount && tabCount > commaCount ? '\t' : semiCount >= commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }

  return [{ name: 'CSV', rows }];
}

function normHeader(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseYearAndCampaign(raw: string): { year: number; campaignLabel: string } | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // Format "2015-2016" ou "2015 / 2016" ou "2015-16"
  const rangeMatch = s.match(/\b(19\d{2}|20\d{2})\s*[-/]\s*(19\d{2}|20\d{2}|\d{2})\b/);
  if (rangeMatch) {
    const startYear = parseInt(rangeMatch[1], 10);
    let endYear = parseInt(rangeMatch[2], 10);
    if (endYear < 100) {
      endYear = Math.floor(startYear / 100) * 100 + endYear;
    }
    if (endYear >= 1990 && endYear <= 2100) {
      return { year: endYear, campaignLabel: `${startYear}-${endYear}` };
    }
  }

  // Année simple "2016"
  const singleMatch = s.match(/\b(19\d{2}|20\d{2})\b/);
  if (singleMatch) {
    const y = parseInt(singleMatch[1], 10);
    if (y >= 1990 && y <= 2100) {
      return { year: y, campaignLabel: `${y - 1}-${y}` };
    }
  }
  return null;
}

function parseNullableNumber(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw)
    .replace(/\u00a0|\u202f|\s+/g, '')
    .replace(/fcfa|xof|%/gi, '')
    .replace(/,/g, '.')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === 'nc' || cleaned === 'n/a') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseNullableInt(raw: string | undefined | null): number | null {
  const n = parseNullableNumber(raw);
  return n === null ? null : Math.round(n);
}

type FieldKey =
  | 'year'
  | 'campaignLabel'
  | 'huntersTouristes'
  | 'huntersResidentsCoutumiers'
  | 'huntersTotal'
  | 'permitsTouristes'
  | 'permitsResidents'
  | 'permitsCoutumiers'
  | 'permitsTotal'
  | 'prelevCanards'
  | 'prelevColumbides'
  | 'prelevFrancolins'
  | 'prelevGangas'
  | 'prelevPhacocheres'
  | 'prelevPintades'
  | 'prelevTotal'
  | 'falemeQuota'
  | 'falemeExecute'
  | 'falemeTauxPct'
  | 'recettesPermisFcfa'
  | 'recettesPermisPetiteChasseFcfa'
  | 'recettesPermisGibierEauFcfa'
  | 'recettesPermisGrandeChasseFcfa'
  | 'recettesTaxesAbattageFcfa'
  | 'recettesAmodiationFcfa'
  | 'recettesLicenceAmodiationFcfa'
  | 'recettesTaxeAmodiationFcfa'
  | 'recettesAutresRedevancesFcfa'
  | 'recettesContentieuxFcfa'
  | 'recettesFcfa'
  | 'recettesMillions'
  | 'source'
  | 'notes';

function matchHeaderToField(header: string, sheetNameHint: string): FieldKey | null {
  const h = normHeader(header);
  const sh = normHeader(sheetNameHint);
  if (!h) return null;

  if (h === 'annee' || h === 'year' || h === 'exercice') return 'year';
  if (h === 'campagne' || h === 'campaign' || h === 'campaign label' || h === 'saison' || h.includes('annee campagne')) {
    return 'campaignLabel';
  }
  if (h === 'source') return 'source';
  if (h === 'notes' || h === 'note' || h === 'observation' || h === 'observations') return 'notes';

  // Recettes détaillées : Sous-titres Permis (Petite chasse, Gibier d'eau, Grande chasse)
  if (
    (h.includes('recette') || h.includes('montant') || h.includes('permis') || sh.includes('recette')) &&
    (h.includes('petite chasse') || h.includes('p chasse'))
  ) {
    return 'recettesPermisPetiteChasseFcfa';
  }
  if (
    (h.includes('recette') || h.includes('montant') || h.includes('permis') || sh.includes('recette')) &&
    (h.includes('gibier') || h.includes('g eau'))
  ) {
    return 'recettesPermisGibierEauFcfa';
  }
  if (
    (h.includes('recette') || h.includes('montant') || h.includes('permis') || sh.includes('recette')) &&
    (h.includes('grande chasse') || h.includes('g chasse'))
  ) {
    return 'recettesPermisGrandeChasseFcfa';
  }

  // Recettes détaillées : Sous-titres Amodiation (Licence, Taxe d'amodiation, Autres redevances)
  if (h.includes('licence') && (h.includes('amodiation') || h.includes('recette') || h.includes('fcfa') || sh.includes('recette') || h === 'licence' || h === 'licences')) {
    return 'recettesLicenceAmodiationFcfa';
  }
  if (h.includes('taxe') && h.includes('amodiation')) {
    return 'recettesTaxeAmodiationFcfa';
  }
  if (
    (h.includes('autre') && h.includes('redevance')) ||
    h.includes('reserve privee') ||
    h.includes('attestation')
  ) {
    return 'recettesAutresRedevancesFcfa';
  }

  // Recettes détaillées par grand flux (Permis, Taxes d'abattage, Amodiation/Redevances, Contentieux)
  if ((h.includes('recette') || h.includes('montant')) && h.includes('permis')) return 'recettesPermisFcfa';
  if (h.includes('taxe') && (h.includes('abatt') || h.includes('phaco'))) return 'recettesTaxesAbattageFcfa';
  if (h.includes('amodiation') || h.includes('redevance')) {
    return 'recettesAmodiationFcfa';
  }
  if (h.includes('contentieux') || h.includes('infraction') || h.includes('amende') || h.includes('transaction')) {
    return 'recettesContentieuxFcfa';
  }

  // Recettes globales
  if (h.includes('recette') || h.includes('revenu') || h.includes('encaisse')) {
    if (h.includes('million') || h.includes('m fcfa') || h.includes('m xof')) return 'recettesMillions';
    return 'recettesFcfa';
  }

  // Falémé
  if (h.includes('faleme') || sh.includes('faleme') || sh.includes('plan de tir')) {
    if (h.includes('quota')) return 'falemeQuota';
    if (h.includes('execut') && (h.includes('taux') || h.includes('pct') || h.includes('pourcent'))) return 'falemeTauxPct';
    if (h.includes('taux') || h.includes('pct') || h.includes('pourcent')) return 'falemeTauxPct';
    if (h.includes('execut') || h.includes('abattu') || h.includes('realis')) return 'falemeExecute';
  }
  if (h === 'quota' || h === 'quota faleme' || h === 'faleme quota') return 'falemeQuota';
  if (h === 'execute' || h === 'execute faleme' || h === 'faleme execute') return 'falemeExecute';
  if (h === 'taux execution' || h === 'taux faleme' || h === 'faleme taux pct') return 'falemeTauxPct';

  // Prélèvements par grande famille
  if (h.includes('canard') || h.includes('anatide')) return 'prelevCanards';
  if (h.includes('columbid') || h.includes('tourterelle') || h.includes('pigeon')) return 'prelevColumbides';
  if (h.includes('francolin')) return 'prelevFrancolins';
  if (h.includes('ganga')) return 'prelevGangas';
  if (h.includes('phacocher')) return 'prelevPhacocheres';
  if (h.includes('pintade')) return 'prelevPintades';
  if (
    h === 'prelev total' ||
    h === 'total prelevements' ||
    h === 'prelevements total' ||
    h === 'prelevements' ||
    (h === 'total' && (sh.includes('prelev') || sh.includes('abatt') || sh.includes('gibier')))
  ) {
    return 'prelevTotal';
  }

  // Chasseurs
  if (h.includes('chasseur') || h.includes('hunter')) {
    if (h.includes('tourist')) return 'huntersTouristes';
    if (h.includes('resident') || h.includes('coutum')) return 'huntersResidentsCoutumiers';
    if (h.includes('total') || h === 'chasseurs' || h === 'hunters') return 'huntersTotal';
  }

  // Permis
  if (h.includes('permis') || h.includes('permit')) {
    if (h.includes('tourist')) return 'permitsTouristes';
    if (h.includes('resident')) return 'permitsResidents';
    if (h.includes('coutum')) return 'permitsCoutumiers';
    if (h.includes('total') || h === 'permis' || h === 'permits') return 'permitsTotal';
  }

  // Fallback selon le nom de l'onglet (ex: onglet "Chasseurs" avec colonne "Touristes")
  if (sh.includes('chasseur')) {
    if (h.includes('tourist')) return 'huntersTouristes';
    if (h.includes('resident') || h.includes('coutum')) return 'huntersResidentsCoutumiers';
    if (h === 'total') return 'huntersTotal';
  }
  if (sh.includes('permis')) {
    if (h.includes('tourist')) return 'permitsTouristes';
    if (h.includes('resident')) return 'permitsResidents';
    if (h.includes('coutum')) return 'permitsCoutumiers';
    if (h === 'total') return 'permitsTotal';
  }

  return null;
}

function createEmptyRow(year: number, campaignLabel: string): ParsedArchiveRow {
  return {
    year,
    campaignLabel,
    huntersTouristes: null,
    huntersResidentsCoutumiers: null,
    huntersTotal: null,
    permitsTouristes: null,
    permitsResidents: null,
    permitsCoutumiers: null,
    permitsTotal: null,
    prelevCanards: null,
    prelevColumbides: null,
    prelevFrancolins: null,
    prelevGangas: null,
    prelevPhacocheres: null,
    prelevPintades: null,
    prelevTotal: null,
    falemeQuota: null,
    falemeExecute: null,
    falemeTauxPct: null,
    recettesPermisFcfa: null,
    recettesPermisPetiteChasseFcfa: null,
    recettesPermisGibierEauFcfa: null,
    recettesPermisGrandeChasseFcfa: null,
    recettesTaxesAbattageFcfa: null,
    recettesAmodiationFcfa: null,
    recettesLicenceAmodiationFcfa: null,
    recettesTaxeAmodiationFcfa: null,
    recettesAutresRedevancesFcfa: null,
    recettesContentieuxFcfa: null,
    recettesFcfa: null,
    source: null,
    notes: null,
  };
}

function finalizeComputedFields(row: ParsedArchiveRow): ParsedArchiveRow {
  if (
    row.huntersTotal === null &&
    (row.huntersTouristes !== null || row.huntersResidentsCoutumiers !== null)
  ) {
    row.huntersTotal = (row.huntersTouristes ?? 0) + (row.huntersResidentsCoutumiers ?? 0);
  }
  if (
    row.permitsTotal === null &&
    (row.permitsTouristes !== null || row.permitsResidents !== null || row.permitsCoutumiers !== null)
  ) {
    row.permitsTotal =
      (row.permitsTouristes ?? 0) + (row.permitsResidents ?? 0) + (row.permitsCoutumiers ?? 0);
  }
  const famVals = [
    row.prelevCanards,
    row.prelevColumbides,
    row.prelevFrancolins,
    row.prelevGangas,
    row.prelevPhacocheres,
    row.prelevPintades,
  ];
  if (row.prelevTotal === null && famVals.some((v) => v !== null)) {
    row.prelevTotal = famVals.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }
  if (
    row.falemeTauxPct === null &&
    row.falemeQuota !== null &&
    row.falemeQuota > 0 &&
    row.falemeExecute !== null
  ) {
    row.falemeTauxPct = Math.round((row.falemeExecute / row.falemeQuota) * 10000) / 100;
  }
  const permitSubParts = [
    row.recettesPermisPetiteChasseFcfa,
    row.recettesPermisGibierEauFcfa,
    row.recettesPermisGrandeChasseFcfa,
  ];
  if (permitSubParts.some((v) => v !== null)) {
    row.recettesPermisFcfa = permitSubParts.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }
  const amodSubParts = [
    row.recettesLicenceAmodiationFcfa,
    row.recettesTaxeAmodiationFcfa,
    row.recettesAutresRedevancesFcfa,
  ];
  if (amodSubParts.some((v) => v !== null)) {
    row.recettesAmodiationFcfa = amodSubParts.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }
  const revParts = [
    row.recettesPermisFcfa,
    row.recettesTaxesAbattageFcfa,
    row.recettesAmodiationFcfa,
    row.recettesContentieuxFcfa,
  ];
  if (revParts.some((v) => v !== null)) {
    row.recettesFcfa = revParts.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }
  return row;
}

export function parseArchiveSpreadsheet(buffer: Buffer, filename: string): ParseArchiveFileResult {
  const isXlsx =
    /\.xlsx$/i.test(filename) ||
    (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04);

  const detectedFormat: 'xlsx' | 'csv' = isXlsx ? 'xlsx' : 'csv';
  const sheets = isXlsx ? parseXlsxBuffer(buffer) : parseCsvBuffer(buffer);
  const warnings: string[] = [];
  let skippedRows = 0;

  const byYear = new Map<number, ParsedArchiveRow>();
  const getOrCreate = (year: number, campaignLabel: string) => {
    let existing = byYear.get(year);
    if (!existing) {
      existing = createEmptyRow(year, campaignLabel);
      byYear.set(year, existing);
    } else if (campaignLabel && campaignLabel.includes('-') && !existing.campaignLabel.includes('-')) {
      existing.campaignLabel = campaignLabel;
    }
    return existing;
  };

  for (const sheet of sheets) {
    if (sheet.rows.length < 2) continue;

    // Trouver la ligne d'en-tête (dans les 6 premières lignes)
    let headerIdx = -1;
    let colMap = new Map<number, FieldKey>();

    for (let r = 0; r < Math.min(6, sheet.rows.length); r++) {
      const candidate = sheet.rows[r];
      const map = new Map<number, FieldKey>();
      let recognized = 0;
      for (let c = 0; c < candidate.length; c++) {
        const field = matchHeaderToField(candidate[c], sheet.name);
        if (field) {
          map.set(c, field);
          recognized++;
        }
      }
      if (recognized >= 2 && (Array.from(map.values()).includes('year') || Array.from(map.values()).includes('campaignLabel'))) {
        headerIdx = r;
        colMap = map;
        break;
      }
    }

    if (headerIdx === -1) {
      // Vérifier si format transposé (années en colonnes sur la 1ère ou 2ème ligne)
      let transposedDone = false;
      for (let r = 0; r < Math.min(4, sheet.rows.length); r++) {
        const candidate = sheet.rows[r];
        const yearCols = new Map<number, { year: number; campaignLabel: string }>();
        for (let c = 1; c < candidate.length; c++) {
          const parsed = parseYearAndCampaign(candidate[c]);
          if (parsed) yearCols.set(c, parsed);
        }
        if (yearCols.size >= 2) {
          transposedDone = true;
          for (let dataR = r + 1; dataR < sheet.rows.length; dataR++) {
            const rowCells = sheet.rows[dataR];
            const rowField = matchHeaderToField(rowCells[0] || '', sheet.name);
            if (!rowField || rowField === 'year' || rowField === 'campaignLabel') continue;
            for (const [colIdx, yInfo] of yearCols.entries()) {
              const target = getOrCreate(yInfo.year, yInfo.campaignLabel);
              applyFieldValue(target, rowField, rowCells[colIdx]);
            }
          }
          break;
        }
      }
      if (!transposedDone) {
        warnings.push(`Feuille "${sheet.name}" ignorée : en-têtes Année/Campagne non reconnus.`);
      }
      continue;
    }

    for (let r = headerIdx + 1; r < sheet.rows.length; r++) {
      const cells = sheet.rows[r];
      const firstCellNorm = normHeader(cells[0] || '');
      if (
        !cells.some((c) => c !== '') ||
        firstCellNorm.startsWith('total') ||
        firstCellNorm.startsWith('moyenne') ||
        firstCellNorm.startsWith('ecart') ||
        firstCellNorm.startsWith('coeff')
      ) {
        continue;
      }

      let yearParsed: { year: number; campaignLabel: string } | null = null;
      let explicitCampaign: string | null = null;

      for (const [cIdx, field] of colMap.entries()) {
        if (field === 'campaignLabel' && cells[cIdx]) {
          explicitCampaign = cells[cIdx].trim();
          const p = parseYearAndCampaign(cells[cIdx]);
          if (p) yearParsed = p;
        }
      }
      for (const [cIdx, field] of colMap.entries()) {
        if (field === 'year' && cells[cIdx]) {
          const p = parseYearAndCampaign(cells[cIdx]);
          if (p) {
            yearParsed = {
              year: p.year,
              campaignLabel: explicitCampaign || p.campaignLabel,
            };
          }
        }
      }

      if (!yearParsed) {
        skippedRows++;
        continue;
      }

      const target = getOrCreate(yearParsed.year, yearParsed.campaignLabel);
      for (const [cIdx, field] of colMap.entries()) {
        if (field === 'year' || field === 'campaignLabel') continue;
        applyFieldValue(target, field, cells[cIdx]);
      }
    }
  }

  const rows = Array.from(byYear.values())
    .map(finalizeComputedFields)
    .sort((a, b) => a.year - b.year);

  return {
    detectedFormat,
    sheetNames: sheets.map((s) => s.name),
    rows,
    warnings,
    skippedRows,
  };
}

function applyFieldValue(target: ParsedArchiveRow, field: FieldKey, raw: string | undefined) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return;

  if (field === 'source') {
    target.source = String(raw).trim();
    return;
  }
  if (field === 'notes') {
    target.notes = String(raw).trim();
    return;
  }
  if (field === 'falemeTauxPct') {
    const n = parseNullableNumber(raw);
    if (n !== null) target.falemeTauxPct = Math.round(n * 100) / 100;
    return;
  }
  if (field === 'recettesMillions') {
    const n = parseNullableNumber(raw);
    if (n !== null) {
      target.recettesFcfa = n < 100_000 ? Math.round(n * 1_000_000) : Math.round(n);
    }
    return;
  }
  if (field === 'recettesFcfa') {
    const n = parseNullableNumber(raw);
    if (n !== null) {
      // Si un utilisateur saisit "184" au lieu de "184000000" pour des millions, on détecte uniquement si < 10000
      target.recettesFcfa = n > 0 && n < 10_000 ? Math.round(n * 1_000_000) : Math.round(n);
    }
    return;
  }
  if (
    field === 'recettesPermisFcfa' ||
    field === 'recettesPermisPetiteChasseFcfa' ||
    field === 'recettesPermisGibierEauFcfa' ||
    field === 'recettesPermisGrandeChasseFcfa' ||
    field === 'recettesTaxesAbattageFcfa' ||
    field === 'recettesAmodiationFcfa' ||
    field === 'recettesLicenceAmodiationFcfa' ||
    field === 'recettesTaxeAmodiationFcfa' ||
    field === 'recettesAutresRedevancesFcfa' ||
    field === 'recettesContentieuxFcfa'
  ) {
    const n = parseNullableNumber(raw);
    if (n !== null) {
      target[field] = Math.round(n);
    }
    return;
  }

  const intVal = parseNullableInt(raw);
  if (intVal === null) return;

  switch (field) {
    case 'huntersTouristes':
      target.huntersTouristes = intVal;
      break;
    case 'huntersResidentsCoutumiers':
      target.huntersResidentsCoutumiers = intVal;
      break;
    case 'huntersTotal':
      target.huntersTotal = intVal;
      break;
    case 'permitsTouristes':
      target.permitsTouristes = intVal;
      break;
    case 'permitsResidents':
      target.permitsResidents = intVal;
      break;
    case 'permitsCoutumiers':
      target.permitsCoutumiers = intVal;
      break;
    case 'permitsTotal':
      target.permitsTotal = intVal;
      break;
    case 'prelevCanards':
      target.prelevCanards = intVal;
      break;
    case 'prelevColumbides':
      target.prelevColumbides = intVal;
      break;
    case 'prelevFrancolins':
      target.prelevFrancolins = intVal;
      break;
    case 'prelevGangas':
      target.prelevGangas = intVal;
      break;
    case 'prelevPhacocheres':
      target.prelevPhacocheres = intVal;
      break;
    case 'prelevPintades':
      target.prelevPintades = intVal;
      break;
    case 'prelevTotal':
      target.prelevTotal = intVal;
      break;
    case 'falemeQuota':
      target.falemeQuota = intVal;
      break;
    case 'falemeExecute':
      target.falemeExecute = intVal;
      break;
  }
}

export interface ParsedPressureRow {
  year: number;
  campaignLabel: string;
  region: string;
  speciesName: string;
  category: 'petite_chasse' | 'gibier_eau' | 'grande_chasse';
  quantity: number;
  source?: string;
}

export interface ParsePressureFileResult {
  detectedFormat: 'xlsx' | 'csv';
  sheetNames: string[];
  rows: ParsedPressureRow[];
  warnings: string[];
}

const REGION_HEADER_ALIASES: Record<string, string> = {
  th: 'THIÈS',
  thies: 'THIÈS',
  kdg: 'KÉDOUGOU',
  kg: 'KÉDOUGOU',
  kedougou: 'KÉDOUGOU',
  sd: 'SÉDHIOU',
  sedhiou: 'SÉDHIOU',
  fk: 'FATICK',
  fatick: 'FATICK',
  kf: 'KAFFRINE',
  kaffrine: 'KAFFRINE',
  kd: 'KOLDA',
  kolda: 'KOLDA',
  sl: 'SAINT-LOUIS',
  saintlouis: 'SAINT-LOUIS',
  'saint louis': 'SAINT-LOUIS',
  tb: 'TAMBACOUNDA',
  tamba: 'TAMBACOUNDA',
  tambacounda: 'TAMBACOUNDA',
  kl: 'KAOLACK',
  kaolack: 'KAOLACK',
  lg: 'LOUGA',
  louga: 'LOUGA',
  dk: 'DAKAR',
  dakar: 'DAKAR',
  zg: 'ZIGUINCHOR',
  ziguinchor: 'ZIGUINCHOR',
  mt: 'MATAM',
  matam: 'MATAM',
  dl: 'DIOURBEL',
  diourbel: 'DIOURBEL',
};

function normalizeRegionName(raw: string): string | null {
  const n = normHeader(raw);
  if (!n) return null;
  if (REGION_HEADER_ALIASES[n]) return REGION_HEADER_ALIASES[n];
  const compact = n.replace(/\s+/g, '');
  if (REGION_HEADER_ALIASES[compact]) return REGION_HEADER_ALIASES[compact];
  return null;
}

function normalizePressureCategory(raw: string): 'petite_chasse' | 'gibier_eau' | 'grande_chasse' {
  const n = normHeader(raw);
  if (n.includes('eau') || n.includes('water') || n.includes('canard') || n.includes('sarcelle') || n.includes('oie') || n.includes('dendrocygne') || n.includes('becass') || n.includes('chevalier')) {
    return 'gibier_eau';
  }
  if (n.includes('grande') || n.includes('faleme') || n.includes('hippotrague') || n.includes('buffle') || n.includes('bubale') || n.includes('guib') || n.includes('cephalophe') || n.includes('ourebi') || n.includes('redunca')) {
    return 'grande_chasse';
  }
  return 'petite_chasse';
}

export function parsePressureSpreadsheet(
  buffer: Buffer,
  filename: string,
  defaultYear?: number
): ParsePressureFileResult {
  const isXlsx =
    /\.xlsx$/i.test(filename) ||
    (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04);
  const detectedFormat: 'xlsx' | 'csv' = isXlsx ? 'xlsx' : 'csv';
  const sheets = isXlsx ? parseXlsxBuffer(buffer) : parseCsvBuffer(buffer);
  const warnings: string[] = [];
  const merged = new Map<string, ParsedPressureRow>();

  const filenameYear = parseYearAndCampaign(filename);
  const fallbackYear = defaultYear && defaultYear >= 1990 && defaultYear <= 2100
    ? { year: defaultYear, campaignLabel: `${defaultYear - 1}-${defaultYear}` }
    : filenameYear || { year: new Date().getFullYear(), campaignLabel: `${new Date().getFullYear() - 1}-${new Date().getFullYear()}` };

  const addEntry = (entry: ParsedPressureRow) => {
    if (!entry.speciesName || !entry.region || entry.quantity <= 0) return;
    const key = `${entry.year}|${entry.region}|${entry.speciesName.toLowerCase()}`;
    const prev = merged.get(key);
    if (prev) {
      prev.quantity += entry.quantity;
    } else {
      merged.set(key, entry);
    }
  };

  for (const sheet of sheets) {
    if (sheet.rows.length < 2) continue;
    const sheetYear = parseYearAndCampaign(sheet.name) || fallbackYear;

    // 1) Tenter format long (colonnes Année/Campagne, Région, Espèce, Catégorie, Quantité)
    let longHeaderIdx = -1;
    let colYear = -1;
    let colCampaign = -1;
    let colRegion = -1;
    let colSpecies = -1;
    let colCategory = -1;
    let colQty = -1;

    for (let r = 0; r < Math.min(6, sheet.rows.length); r++) {
      const row = sheet.rows[r];
      let cY = -1, cC = -1, cR = -1, cS = -1, cCat = -1, cQ = -1;
      for (let c = 0; c < row.length; c++) {
        const h = normHeader(row[c]);
        if (h === 'annee' || h === 'year') cY = c;
        else if (h === 'campagne' || h === 'campaign' || h === 'saison') cC = c;
        else if (h.includes('region')) cR = c;
        else if (h.includes('espece') || h.includes('gibier') || h === 'species') cS = c;
        else if (h.includes('categor') || h.includes('type chasse') || h === 'groupe') cCat = c;
        else if (h.includes('quantit') || h.includes('nombre') || h.includes('piece') || h.includes('prelev') || h === 'total' || h === 'qty') cQ = c;
      }
      if (cR !== -1 && cS !== -1 && cQ !== -1) {
        longHeaderIdx = r;
        colYear = cY; colCampaign = cC; colRegion = cR; colSpecies = cS; colCategory = cCat; colQty = cQ;
        break;
      }
    }

    if (longHeaderIdx !== -1) {
      for (let r = longHeaderIdx + 1; r < sheet.rows.length; r++) {
        const cells = sheet.rows[r];
        const sp = String(cells[colSpecies] || '').trim();
        const regRaw = String(cells[colRegion] || '').trim();
        const qty = parseNullableInt(cells[colQty]);
        if (!sp || !regRaw || !qty || qty <= 0) continue;
        const firstNorm = normHeader(sp);
        if (firstNorm.startsWith('total') || firstNorm.startsWith('moyenne')) continue;

        const yInfo =
          (colCampaign !== -1 && parseYearAndCampaign(cells[colCampaign])) ||
          (colYear !== -1 && parseYearAndCampaign(cells[colYear])) ||
          sheetYear;
        const reg = normalizeRegionName(regRaw) || regRaw.toUpperCase();
        const catRaw = colCategory !== -1 ? cells[colCategory] || '' : '';
        const cat = normalizePressureCategory(catRaw || sp);

        addEntry({
          year: yInfo.year,
          campaignLabel: yInfo.campaignLabel,
          region: reg,
          speciesName: sp,
          category: cat,
          quantity: qty,
          source: 'Import Admin',
        });
      }
      continue;
    }

    // 2) Format matriciel DEFCCS Tableau 3 (Espèces en lignes, Régions Th/Kdg/Sd/Fk/Kf/Kd/SL/Tb/Kl/Lg en colonnes)
    let matrixHeaderIdx = -1;
    let regionCols = new Map<number, string>();
    for (let r = 0; r < Math.min(6, sheet.rows.length); r++) {
      const row = sheet.rows[r];
      const map = new Map<number, string>();
      for (let c = 1; c < row.length; c++) {
        const reg = normalizeRegionName(row[c]);
        if (reg) map.set(c, reg);
      }
      if (map.size >= 2) {
        matrixHeaderIdx = r;
        regionCols = map;
        break;
      }
    }

    if (matrixHeaderIdx !== -1) {
      let currentCat: 'petite_chasse' | 'gibier_eau' | 'grande_chasse' = 'petite_chasse';
      for (let r = matrixHeaderIdx + 1; r < sheet.rows.length; r++) {
        const cells = sheet.rows[r];
        const spRaw = String(cells[0] || '').trim();
        const spNorm = normHeader(spRaw);
        if (!spRaw) continue;

        if (spNorm.includes('gibier d eau') || spNorm === 'gibier eau') {
          currentCat = 'gibier_eau';
          continue;
        }
        if (spNorm.includes('petite chasse') || spNorm.includes('gibiers terrestres') || spNorm.includes('gibier terrestre')) {
          currentCat = 'petite_chasse';
          continue;
        }
        if (spNorm.includes('grande chasse')) {
          currentCat = 'grande_chasse';
          continue;
        }
        if (spNorm.startsWith('total') || spNorm.startsWith('rappel') || spNorm.startsWith('moyenne')) {
          continue;
        }

        for (const [colIdx, regName] of regionCols.entries()) {
          const qty = parseNullableInt(cells[colIdx]);
          if (qty && qty > 0) {
            addEntry({
              year: sheetYear.year,
              campaignLabel: sheetYear.campaignLabel,
              region: regName,
              speciesName: spRaw,
              category: currentCat,
              quantity: qty,
              source: 'Import Admin (Tableau 3)',
            });
          }
        }
      }
      continue;
    }

    warnings.push(`Feuille "${sheet.name}" ignorée : colonnes Région/Espèce/Quantité non reconnues.`);
  }

  return {
    detectedFormat,
    sheetNames: sheets.map((s) => s.name),
    rows: Array.from(merged.values()).sort(
      (a, b) => b.year - a.year || b.quantity - a.quantity || a.region.localeCompare(b.region)
    ),
    warnings,
  };
}
