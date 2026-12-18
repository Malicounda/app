import fs from 'fs';
import path from 'path';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { resolveStoredBinary } from './objectStorage.js';
import { getUploadsDir } from './uploadsPath.js';

export interface ResolvedSpeciesPhoto {
  binary: Buffer;
  mime: string;
  filename: string | null;
  etagPrefix: string;
}

function guessImageMime(buf: Buffer, fallbackMime?: string | null, fileNameOrUrl?: string | null): string {
  if (buf.length >= 4) {
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
  }
  const cleanFallback = String(fallbackMime || '').trim();
  if (cleanFallback) return cleanFallback;
  const lower = String(fileNameOrUrl || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

export async function resolveSpeciesPhotoBinary(row: {
  id?: unknown;
  photo_data?: unknown;
  photo_url?: unknown;
  photo_mime?: unknown;
  photo_name?: unknown;
}): Promise<{ binary: Buffer; mime: string; filename: string | null } | null> {
  if (row?.photo_data) {
    const binary = await resolveStoredBinary(row.photo_data);
    if (binary && binary.length > 0) {
      return {
        binary,
        mime: guessImageMime(binary, row.photo_mime as string | null, row.photo_name as string | null),
        filename: row.photo_name ? String(row.photo_name) : null,
      };
    }
  }

  const rawUrl = typeof row?.photo_url === 'string' ? row.photo_url.trim() : '';
  if (!rawUrl) return null;

  if (rawUrl.startsWith('data:') || rawUrl.startsWith('s3://')) {
    const binary = await resolveStoredBinary(rawUrl);
    if (binary && binary.length > 0) {
      return {
        binary,
        mime: guessImageMime(binary, row.photo_mime as string | null, row.photo_name as string | null),
        filename: row.photo_name ? String(row.photo_name) : null,
      };
    }
  }

  // Chemin relatif local (/uploads/... ou uploads/... ou /images/...)
  if (!/^https?:\/\//i.test(rawUrl) && !rawUrl.startsWith('/api/')) {
    const cleaned = rawUrl.replace(/^\/+/, '');
    if (cleaned && !cleaned.includes('..')) {
      const candidates: Array<{ root: string; rel: string }> = [
        { root: path.resolve(getUploadsDir()), rel: cleaned.replace(/^uploads\//i, '') },
        { root: path.resolve(process.cwd(), 'uploads'), rel: cleaned.replace(/^uploads\//i, '') },
        { root: path.resolve(process.cwd(), 'client', 'public'), rel: cleaned },
      ];
      for (const c of candidates) {
        const full = path.resolve(c.root, c.rel);
        if (full.startsWith(c.root + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          const binary = fs.readFileSync(full);
          if (binary.length > 0) {
            return {
              binary,
              mime: guessImageMime(binary, row.photo_mime as string | null, path.basename(full)),
              filename: row.photo_name ? String(row.photo_name) : path.basename(full),
            };
          }
        }
      }
    }
  }

  return null;
}

/**
 * Résout la photo d'illustration par défaut d'une espèce depuis la table `especes`
 * (par `id` numérique, sinon par `nom` ou `nom_scientifique`), afin que le Carnet de Chasse
 * et la Carte affichent toujours l'image de l'espèce lorsque le chasseur/guide n'a pas pris
 * de photo caméra personnalisée.
 */
export async function resolveSpeciesDefaultPhoto(params: {
  speciesId?: unknown;
  speciesName?: string | null;
  scientificName?: string | null;
}): Promise<ResolvedSpeciesPhoto | null> {
  const numericId = Number(params.speciesId);
  const cleanName = typeof params.speciesName === 'string' ? params.speciesName.trim() : '';
  const cleanSci = typeof params.scientificName === 'string' ? params.scientificName.trim() : '';

  let row: any = null;

  if (Number.isInteger(numericId) && numericId > 0) {
    const res = await db.execute(sql`
      SELECT id, photo_data, photo_url, photo_mime, photo_name
      FROM especes
      WHERE id = ${numericId}
        AND (
          (photo_data IS NOT NULL AND photo_data <> '')
          OR (photo_url IS NOT NULL AND photo_url <> '')
        )
      LIMIT 1
    `);
    row = Array.isArray(res) ? res[0] : (res as any)?.rows?.[0];
  }

  if (!row && (cleanName || cleanSci)) {
    const res = await db.execute(sql`
      SELECT id, photo_data, photo_url, photo_mime, photo_name
      FROM especes
      WHERE (
          (photo_data IS NOT NULL AND photo_data <> '')
          OR (photo_url IS NOT NULL AND photo_url <> '')
        )
        AND (
          (${cleanName} <> '' AND LOWER(TRIM(nom)) = LOWER(TRIM(${cleanName})))
          OR (${cleanSci} <> '' AND LOWER(TRIM(COALESCE(nom_scientifique, ''))) = LOWER(TRIM(${cleanSci})))
        )
      ORDER BY id ASC
      LIMIT 1
    `);
    row = Array.isArray(res) ? res[0] : (res as any)?.rows?.[0];
  }

  if (!row) return null;

  const resolved = await resolveSpeciesPhotoBinary(row);
  if (!resolved) return null;

  return {
    binary: resolved.binary,
    mime: resolved.mime,
    filename: resolved.filename,
    etagPrefix: `sp-fallback-${row.id}`,
  };
}
