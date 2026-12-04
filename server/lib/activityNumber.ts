import { sql } from 'drizzle-orm';
import { db } from '../db.js';

let warnedSequenceMissing = false;

/**
 * Génère un numéro d'activité unique via la SEQUENCE PostgreSQL `hunting_activities_seq`
 * (atomique, sans race condition). Retombe sur l'ancien COUNT(*) uniquement si la migration
 * SQL n'a pas encore été jouée sur l'instance PostgreSQL.
 */
export async function generateUniqueActivityNumber(hunterId: number): Promise<string> {
  const year = new Date().getFullYear();

  try {
    const seqRes: any = await db.execute(sql`
      SELECT nextval('public.hunting_activities_seq') AS seq
    ` as any);
    const seqRow = Array.isArray(seqRes) ? seqRes[0] : seqRes?.rows?.[0];
    const seqVal = Number(seqRow?.seq);
    if (Number.isFinite(seqVal) && seqVal > 0) {
      const suffix = String(seqVal).padStart(4, '0');
      return `H${hunterId}-${year}-${suffix}`;
    }
  } catch (err: any) {
    if (!warnedSequenceMissing) {
      warnedSequenceMissing = true;
      console.warn(
        '[activityNumber] Séquence hunting_activities_seq absente, fallback temporaire sur COUNT(*):',
        err?.message || err
      );
    }
  }

  const countRows: any = await db.execute(sql`
    SELECT COUNT(*) AS count
    FROM hunting_activities
    WHERE hunter_id = ${hunterId}
      AND EXTRACT(YEAR FROM created_at) = ${year}
  ` as any);
  const countRow = Array.isArray(countRows) ? countRows[0] : countRows?.rows?.[0];
  const count = Number(countRow?.count || 0);
  const nextNumber = (count + 1).toString().padStart(3, '0');
  return `H${hunterId}-${year}-${nextNumber}`;
}
