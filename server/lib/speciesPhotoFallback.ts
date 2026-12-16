import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { resolveStoredBinary } from './objectStorage.js';

export interface ResolvedSpeciesPhoto {
  binary: Buffer;
  mime: string;
  filename: string | null;
  etagPrefix: string;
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
      SELECT id, photo_data, photo_mime, photo_name
      FROM especes
      WHERE id = ${numericId} AND photo_data IS NOT NULL AND photo_data <> ''
      LIMIT 1
    `);
    row = Array.isArray(res) ? res[0] : (res as any)?.rows?.[0];
  }

  if (!row && (cleanName || cleanSci)) {
    const res = await db.execute(sql`
      SELECT id, photo_data, photo_mime, photo_name
      FROM especes
      WHERE photo_data IS NOT NULL AND photo_data <> ''
        AND (
          (${cleanName} <> '' AND LOWER(TRIM(nom)) = LOWER(TRIM(${cleanName})))
          OR (${cleanSci} <> '' AND LOWER(TRIM(COALESCE(nom_scientifique, ''))) = LOWER(TRIM(${cleanSci})))
        )
      ORDER BY id ASC
      LIMIT 1
    `);
    row = Array.isArray(res) ? res[0] : (res as any)?.rows?.[0];
  }

  if (!row?.photo_data) return null;

  const binary = await resolveStoredBinary(row.photo_data);
  if (!binary || binary.length === 0) return null;

  return {
    binary,
    mime: String(row.photo_mime || 'image/webp'),
    filename: row.photo_name ? String(row.photo_name) : null,
    etagPrefix: `sp-fallback-${row.id}`,
  };
}
