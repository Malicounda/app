import fs from 'fs';
import path from 'path';

/**
 * Dossier unique pour toutes les pièces jointes (messages, documents, etc.).
 * En production (OVH/VPS) : définir STORAGE_PATH sur un répertoire externe persistant (ex. /var/lib/scodi/uploads).
 */
export function getUploadsDir(): string {
  const raw = (process.env.STORAGE_PATH || process.env.UPLOADS_DIR || 'uploads').trim();
  const dir = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore
  }
  return dir;
}

/** Vérifie qu'une clé de pièce jointe simple est sûre (sans traversée ni séparateur). */
export function isValidAttachmentKey(raw: unknown): boolean {
  const key = String(raw ?? '').trim();
  if (!key || key.length > 180) return false;
  if (key.includes('\0') || key.includes('..') || key.includes('/') || key.includes('\\')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(key);
}

function isPathInsideDir(baseDir: string, candidatePath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  return resolvedCandidate.startsWith(baseWithSep);
}

/** Normalise attachment_path DB -> chemin absolu strictement confiné dans les dossiers uploads autorisés. */
export function resolveAttachmentFilePath(attachmentPath: string): string {
  if (!attachmentPath || typeof attachmentPath !== 'string') return '';
  const raw = attachmentPath.trim();
  if (!raw || raw.includes('\0')) return '';

  const uploadsDir = getUploadsDir();
  const legacyDistDir = path.resolve(process.cwd(), 'dist', 'uploads');
  const legacyCwdDir = path.resolve(process.cwd(), 'uploads');

  if (path.isAbsolute(raw)) {
    const normalizedAbs = path.resolve(raw);
    if (
      isPathInsideDir(uploadsDir, normalizedAbs) ||
      isPathInsideDir(legacyDistDir, normalizedAbs) ||
      isPathInsideDir(legacyCwdDir, normalizedAbs)
    ) {
      return normalizedAbs;
    }
    return '';
  }

  const clean = raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^uploads\//, '');

  if (!clean || clean.includes('..') || clean.startsWith('.')) return '';

  const primary = path.resolve(uploadsDir, clean);
  if (!isPathInsideDir(uploadsDir, primary)) return '';
  if (fs.existsSync(primary)) return primary;

  // Ancien build : fichiers dans dist/uploads
  const legacyDist = path.resolve(legacyDistDir, clean);
  if (isPathInsideDir(legacyDistDir, legacyDist) && fs.existsSync(legacyDist)) return legacyDist;

  const legacyCwd = path.resolve(legacyCwdDir, clean);
  if (isPathInsideDir(legacyCwdDir, legacyCwd)) return legacyCwd;

  return '';
}

/** Copie dist/uploads → dossier canonique au démarrage (récupère anciennes PJ). */
export function migrateLegacyUploadsToCanonical(): number {
  const targetDir = getUploadsDir();
  const sources = [
    path.resolve(process.cwd(), 'dist', 'uploads'),
    path.resolve(process.cwd(), 'uploads'),
  ];
  let copied = 0;
  for (const src of sources) {
    if (!src || path.resolve(src) === path.resolve(targetDir)) continue;
    if (!fs.existsSync(src)) continue;
    try {
      const names = fs.readdirSync(src);
      for (const name of names) {
        if (!name || name === '.' || name === '..') continue;
        const from = path.join(src, name);
        const to = path.join(targetDir, name);
        if (!fs.statSync(from).isFile()) continue;
        if (fs.existsSync(to)) continue;
        fs.copyFileSync(from, to);
        copied += 1;
      }
    } catch (e) {
      console.warn('[uploads] migration legacy ignorée pour', src, e);
    }
  }
  if (copied > 0) {
    console.log(`[uploads] ${copied} fichier(s) migré(s) vers ${targetDir}`);
  }
  return copied;
}
