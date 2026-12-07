/**
 * Migration progressive, idempotente et vérifiée par SHA-256 des médias historiques
 * stockés en PostgreSQL (base64/BYTEA) vers le stockage objet S3 (OVH Object Storage / MinIO).
 *
 * Règle de sécurité :
 *   1. Upload vers S3
 *   2. Relecture S3 + vérification SHA-256 bit-à-bit
 *   3. Remplacement de la colonne PG par le pointeur compact `s3://<key>` UNIQUEMENT si vérification OK
 *
 * Usage :
 *   npx tsx scripts/backfill-media-to-s3.ts --dry-run --batch=50
 *   npx tsx scripts/backfill-media-to-s3.ts --batch=100
 */
import crypto from 'crypto';
import dotenv from 'dotenv';
import { sql } from 'drizzle-orm';
import { db, sqlClient } from '../server/db.js';
import { decodeStoredBinary } from '../server/lib/binaryData.js';
import {
  buildMediaObjectKey,
  formatS3Pointer,
  getObjectBuffer,
  isObjectStorageConfigured,
  isS3Pointer,
  putObjectBuffer,
} from '../server/lib/objectStorage.js';

dotenv.config();

interface BackfillTarget {
  table: string;
  idCol: string;
  dataCol: string;
  mimeCol?: string;
  nameCol?: string;
  namespace: string;
}

const TARGETS: BackfillTarget[] = [
  {
    table: 'hunting_activities',
    idCol: 'id',
    dataCol: 'photo_data',
    mimeCol: 'photo_mime',
    nameCol: 'photo_name',
    namespace: 'harvests',
  },
  {
    table: 'declaration_especes',
    idCol: 'id',
    dataCol: 'photo_data',
    mimeCol: 'photo_mime',
    nameCol: 'photo_name',
    namespace: 'declarations',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'hunter_photo_data',
    mimeCol: 'hunter_photo_mime',
    nameCol: 'hunter_photo_name',
    namespace: 'hunters/hunter_photo',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'id_card_data',
    mimeCol: 'id_card_mime',
    nameCol: 'id_card_name',
    namespace: 'hunters/id_card',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'weapon_permit_data',
    mimeCol: 'weapon_permit_mime',
    nameCol: 'weapon_permit_name',
    namespace: 'hunters/weapon_permit',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'insurance_data',
    mimeCol: 'insurance_mime',
    nameCol: 'insurance_name',
    namespace: 'hunters/insurance',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'treasury_stamp_data',
    mimeCol: 'treasury_stamp_mime',
    nameCol: 'treasury_stamp_name',
    namespace: 'hunters/treasury_stamp',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'weapon_receipt_data',
    mimeCol: 'weapon_receipt_mime',
    nameCol: 'weapon_receipt_name',
    namespace: 'hunters/weapon_receipt',
  },
  {
    table: 'hunter_attachments',
    idCol: 'hunter_id',
    dataCol: 'moral_certificate_data',
    mimeCol: 'moral_certificate_mime',
    nameCol: 'moral_certificate_name',
    namespace: 'hunters/moral_certificate',
  },
];

function parseCliArgs() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const batchArg = args.find((a) => a.startsWith('--batch='));
  const batchSize = Math.max(1, Math.min(500, Number(batchArg?.split('=')[1] || 50) || 50));
  return { dryRun, batchSize };
}

async function migrateTarget(target: BackfillTarget, dryRun: boolean, batchSize: number) {
  let migrated = 0;
  let bytesSaved = 0;
  let errors = 0;

  while (true) {
    const mimeExpr = target.mimeCol ? sql.raw(`"${target.mimeCol}" AS mime`) : sql.raw(`NULL::text AS mime`);
    const nameExpr = target.nameCol ? sql.raw(`"${target.nameCol}" AS name`) : sql.raw(`NULL::text AS name`);

    const rowsRes: any = await db.execute(sql`
      SELECT ${sql.raw(`"${target.idCol}"`)} AS row_id,
             ${sql.raw(`"${target.dataCol}"`)} AS raw_data,
             ${mimeExpr},
             ${nameExpr}
      FROM ${sql.raw(`"${target.table}"`)}
      WHERE ${sql.raw(`"${target.dataCol}"`)} IS NOT NULL
        AND ${sql.raw(`"${target.dataCol}"`)} <> ''
        AND ${sql.raw(`"${target.dataCol}"`)} NOT LIKE 's3://%'
      ORDER BY ${sql.raw(`"${target.idCol}"`)} ASC
      LIMIT ${batchSize}
    `);

    const rows = Array.isArray(rowsRes) ? rowsRes : rowsRes?.rows || [];
    if (rows.length === 0) break;

    for (const row of rows) {
      if (isS3Pointer(row.raw_data)) continue;
      const binary = decodeStoredBinary(row.raw_data);
      if (!binary || binary.length === 0) continue;

      const sha256 = crypto.createHash('sha256').update(binary).digest('hex');
      const key = buildMediaObjectKey({
        namespace: target.namespace,
        mime: row.mime || null,
        originalName: row.name || null,
        sha256,
      });

      if (dryRun) {
        console.log(
          `[DRY-RUN] ${target.table}.${target.dataCol}#${row.row_id} (${binary.length} B) -> s3://${key}`
        );
        migrated++;
        bytesSaved += binary.length;
        continue;
      }

      try {
        await putObjectBuffer(key, binary, row.mime || 'application/octet-stream', {
          sourceTable: target.table,
          sourceId: String(row.row_id),
        });

        // Vérification stricte par relecture SHA-256 avant de modifier PostgreSQL
        const readBack = await getObjectBuffer(key);
        if (!readBack) {
          throw new Error('Relecture S3 vide');
        }
        const readBackHash = crypto.createHash('sha256').update(readBack).digest('hex');
        if (readBackHash !== sha256) {
          throw new Error(`Mismatch SHA-256 (${readBackHash} !== ${sha256})`);
        }

        const pointer = formatS3Pointer(key);
        await db.execute(sql`
          UPDATE ${sql.raw(`"${target.table}"`)}
          SET ${sql.raw(`"${target.dataCol}"`)} = ${pointer}
          WHERE ${sql.raw(`"${target.idCol}"`)} = ${row.row_id}
        `);

        migrated++;
        bytesSaved += binary.length;
      } catch (err: any) {
        errors++;
        console.error(
          `[BACKFILL ERROR] ${target.table}.${target.dataCol}#${row.row_id}: ${err?.message || err}`
        );
      }
    }

    if (dryRun) break;
  }

  return { migrated, bytesSaved, errors };
}

async function main() {
  const { dryRun, batchSize } = parseCliArgs();

  if (!dryRun && !isObjectStorageConfigured()) {
    console.error('❌ S3 non configuré (S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY requis).');
    process.exit(1);
  }

  console.log(`🚀 Backfill médias PG -> S3 (dryRun=${dryRun}, batch=${batchSize})`);
  let totalMigrated = 0;
  let totalBytes = 0;
  let totalErrors = 0;

  for (const target of TARGETS) {
    const res = await migrateTarget(target, dryRun, batchSize);
    totalMigrated += res.migrated;
    totalBytes += res.bytesSaved;
    totalErrors += res.errors;
    console.log(
      `  • ${target.table}.${target.dataCol}: ${res.migrated} migré(s), ${(res.bytesSaved / (1024 * 1024)).toFixed(2)} Mo, ${res.errors} erreur(s)`
    );
  }

  console.log(
    `✅ Terminé : ${totalMigrated} fichier(s), ${(totalBytes / (1024 * 1024)).toFixed(2)} Mo libérables, ${totalErrors} erreur(s).`
  );
  await sqlClient.end({ timeout: 5 });
  process.exit(totalErrors > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Erreur critique backfill:', err);
  process.exit(1);
});
