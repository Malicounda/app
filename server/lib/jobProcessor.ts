import crypto from 'crypto';
import type { Job } from 'bullmq';
import { getObjectBuffer, headObject } from './objectStorage.js';
import type { BackgroundJobName, BackgroundJobPayloads } from './jobQueue.js';
import { log } from '../utils/logger.js';

/**
 * Processeur réel et testable des tâches asynchrones SCoDi (aucun stub fictif).
 * Aucune déclaration critique ne dépend de ce worker (elles sont déjà persistées en PostgreSQL).
 */
export async function processBackgroundJob(
  job: Pick<Job, 'id' | 'name' | 'data'>
): Promise<Record<string, unknown>> {
  const name = job.name as BackgroundJobName;

  switch (name) {
    case 'media:audit-s3': {
      const data = job.data as BackgroundJobPayloads['media:audit-s3'];
      const head = await headObject(data.s3Key);
      if (!head.exists) {
        throw new Error(`Objet S3 introuvable lors de l'audit: ${data.s3Key}`);
      }
      if (data.expectedSha256) {
        const buf = await getObjectBuffer(data.s3Key);
        if (!buf) {
          throw new Error(`Lecture S3 vide lors de l'audit: ${data.s3Key}`);
        }
        const actual = crypto.createHash('sha256').update(buf).digest('hex');
        if (actual !== data.expectedSha256.toLowerCase()) {
          throw new Error(`SHA-256 non conforme pour ${data.s3Key}`);
        }
      }
      return { verified: true, key: data.s3Key, sizeBytes: head.sizeBytes ?? null };
    }

    case 'maintenance:purge-expired': {
      const [{ PgIdempotencyStore }, sessionHealth] = await Promise.all([
        import('../routes/middlewares/idempotency.middleware.js'),
        import('./sessionHealth.js'),
      ]);
      const purgedIdempotencyKeys = await new PgIdempotencyStore().purgeAllExpired();
      const expiredSessions = await sessionHealth.expireInactiveActiveSessions();
      const purgedSessions = await sessionHealth.purgeStaleInactiveActiveSessions();
      return {
        purgedIdempotencyKeys,
        expiredSessions,
        purgedSessions,
      };
    }

    default:
      log(`⚠️ [Worker] Type de job inconnu ignoré: ${String(job.name)}`, 'worker');
      return { ignored: true };
  }
}
