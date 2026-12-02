/**
 * Décode proprement une donnée binaire stockée en base PostgreSQL.
 * Supporte :
 *  - Buffer natif (`bytea`)
 *  - Chaîne hexadécimale PostgreSQL échappée dans une colonne `text` (`\xffd8ffe0...`)
 *  - Data URL (`data:image/jpeg;base64,...`)
 *  - Chaîne Base64 brute
 */
export function decodeStoredBinary(raw: unknown): Buffer | null {
  if (raw == null) return null;
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);

  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format hex bytea sérialisé en texte par PostgreSQL (`\x...` ou `\\x...`)
  if (trimmed.startsWith('\\x') || trimmed.startsWith('\\\\x')) {
    const hex = trimmed.replace(/^\\+x/i, '');
    if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
      return Buffer.from(hex, 'hex');
    }
  }

  // Data URL (`data:mime;base64,...`)
  if (trimmed.startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx !== -1) {
      const payload = trimmed.slice(commaIdx + 1).trim();
      return Buffer.from(payload, 'base64');
    }
  }

  // Chaîne Base64 brute (JPG `/9j/`, PNG `iVBOR`, PDF `JVBER`, etc.)
  const compact = trimmed.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]+$/.test(compact) && compact.length % 4 === 0) {
    const decoded = Buffer.from(compact, 'base64');
    if (decoded.length > 0) return decoded;
  }

  return Buffer.from(trimmed, 'binary');
}

/**
 * Normalise une donnée binaire/hex/data-url en Base64 pur pour les payloads JSON `<img src="data:...;base64,...">`.
 */
export function toBase64DataString(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('data:')) {
      const commaIdx = trimmed.indexOf(',');
      return commaIdx !== -1 ? trimmed.slice(commaIdx + 1).trim() : null;
    }
    if (!trimmed.startsWith('\\x') && !trimmed.startsWith('\\\\x')) {
      const compact = trimmed.replace(/\s+/g, '');
      if (/^[A-Za-z0-9+/=]+$/.test(compact) && compact.length % 4 === 0) {
        return compact;
      }
    }
  }
  const buf = decodeStoredBinary(raw);
  return buf ? buf.toString('base64') : null;
}
