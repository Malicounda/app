/**
 * Utilitaires partagés (Client + Serveur) de réparation d'encodage UTF-8 / Windows-1252 / Latin-1.
 * Garantit qu'aucun nom de fichier, cellule CSV/Excel, attribut Shapefile ou étiquette carte
 * n'affiche de caractères corrompus (ex: "brulÃ©es" -> "brulées", "ThiÃ¨s" -> "Thiès").
 */

const WIN1252_UNICODE_TO_BYTE: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

const MOJIBAKE_REGEX =
  /Ã[\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013-\u203A\u2122]|Â[\u00A0-\u00BF]|â€[\u0080-\u00BF\u2013-\u203A\u2122]/;

/**
 * Répare une chaîne UTF-8 lue par erreur en Latin-1 / Windows-1252 sans jamais
 * altérer une chaîne déjà correctement encodée.
 */
export function repairMojibakeText(input: string): string {
  if (!input || !MOJIBAKE_REGEX.test(input)) {
    return input ? input.normalize('NFC') : input;
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code <= 0xff) {
      bytes.push(code);
    } else if (WIN1252_UNICODE_TO_BYTE[code] !== undefined) {
      bytes.push(WIN1252_UNICODE_TO_BYTE[code]);
    } else {
      return input.normalize('NFC');
    }
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    if (decoded && !decoded.includes('\uFFFD')) {
      return decoded.normalize('NFC');
    }
  } catch {
    // Séquence non UTF-8 : conserver l'original
  }
  return input.normalize('NFC');
}
