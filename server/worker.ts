import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'bullmq';
import { sqlClient } from './db.js';
import {
  closeRedisConnections,
  createRedisConnection,
  isRedisConfigured,
} from './lib/redisClient.js';
import { SCODI_BACKGROUND_QUEUE } from './lib/jobQueue.js';
import { processBackgroundJob } from './lib/jobProcessor.js';
import { log } from './utils/logger.js';

export { processBackgroundJob } from './lib/jobProcessor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const serverEnvPath = path.resolve(__dirname, '.env');
const rootEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

const WORKER_CONCURRENCY = Math.max(
  1,
  Math.min(16, Number.parseInt(process.env.WORKER_CONCURRENCY || '4', 10) || 4)
);

async function startWorker(): Promise<void> {
  if (!isRedisConfigured()) {
    log('❌ [Worker] REDIS_URL est requis pour démarrer le processus worker BullMQ.', 'worker');
    process.exit(1);
  }

  const connection = createRedisConnection('bullmq-worker', {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  if (!connection) {
    log('❌ [Worker] Impossible de créer la connexion Redis.', 'worker');
    process.exit(1);
  }

  const worker = new Worker(
    SCODI_BACKGROUND_QUEUE,
    async (job) => processBackgroundJob(job),
    {
      connection: connection as any,
      concurrency: WORKER_CONCURRENCY,
    }
  );

  worker.on('completed', (job) => {
    log(`✅ [Worker] Job terminé: ${job.name}#${job.id}`, 'worker');
  });

  worker.on('failed', (job, err) => {
    log(`❌ [Worker] Job échoué: ${job?.name}#${job?.id} -> ${err.message}`, 'worker');
  });

  worker.on('error', (err) => {
    log(`⚠️ [Worker] Erreur moteur BullMQ: ${err.message}`, 'worker');
  });

  log(
    `🚀 [Worker] SCoDi BullMQ démarré (queue=${SCODI_BACKGROUND_QUEUE}, concurrency=${WORKER_CONCURRENCY})`,
    'worker'
  );

  const shutdown = async (signal: string) => {
    log(`🛑 [Worker] Signal ${signal} reçu, arrêt propre...`, 'worker');
    try {
      await worker.close();
      await closeRedisConnections();
      await sqlClient.end({ timeout: 5 });
      log('✅ [Worker] Arrêt propre terminé', 'worker');
      process.exit(0);
    } catch (err) {
      console.error('[Worker] Erreur lors de l\'arrêt:', err);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

const argv1 = process.argv[1] ? path.resolve(process.argv[1]).replace(/\\/g, '/') : '';
const isDirectRun = argv1.endsWith('/worker.ts') || argv1.endsWith('/worker.js');

if (isDirectRun) {
  startWorker().catch((err) => {
    console.error('Erreur critique Worker:', err);
    process.exit(1);
  });
}
