import { repairMojibakeString } from './shapefileUtils.js';

/**
 * Corrige les noms de fichiers (Multer latin1/UTF-8, Windows-1252, double-encodage)
 * sans jamais casser les accents déjà valides.
 */
export function normalizeOriginalFilename(name: string): string {
  const raw = String(name || '').trim() || 'fichier';
  const repaired = repairMojibakeString(raw);
  if (repaired !== raw) {
    return repaired.normalize('NFC');
  }
  if (/Ã.|â€™|ï¿½|â€œ|â€|Â[\u00A0-\u00BF]/.test(raw)) {
    try {
      const fixed = Buffer.from(raw, 'latin1').toString('utf8');
      if (fixed && !fixed.includes('\uFFFD')) {
        return fixed.normalize('NFC');
      }
    } catch {
      /* ignore */
    }
  }
  return raw.normalize('NFC');
}

/**
 * Décode intelligemment un tampon texte (CSV, KML, GPX, GML, DXF, GeoJSON, TXT) :
 * - Gère les BOM UTF-8 / UTF-16LE / UTF-16BE
 * - Tente un décodage UTF-8 strict (fatal: true)
 * - Bascule automatiquement sur Windows-1252 (Excel français / ArcGIS / MapInfo)
 * - Répare tout mojibake résiduel et normalise en Unicode NFC.
 */
export function decodeTextBufferSmart(buffer: Buffer): string {
  if (!buffer || buffer.length === 0) return '';

  // BOM UTF-16LE (FF FE)
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le').normalize('NFC');
  }
  // BOM UTF-16BE (FE FF)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString('utf16le').normalize('NFC');
  }
  // BOM UTF-8 (EF BB BF)
  const slice =
    buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
      ? buffer.subarray(3)
      : buffer;

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    try {
      text = new TextDecoder('windows-1252').decode(slice);
    } catch {
      text = slice.toString('latin1');
    }
  }

  return repairMojibakeString(text).replace(/^\uFEFF/, '').normalize('NFC');
}
