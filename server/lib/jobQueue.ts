import { Queue, type JobsOptions } from 'bullmq';
import { createRedisConnection, isRedisConfigured } from './redisClient.js';
import { log } from '../utils/logger.js';

export const SCODI_BACKGROUND_QUEUE = 'scodi-background';

export type BackgroundJobName =
  | 'media:audit-s3'
  | 'maintenance:purge-expired';

export interface BackgroundJobPayloads {
  'media:audit-s3': {
    table: string;
    recordId: number | null;
    s3Key: string;
    expectedSha256?: string | null;
  };
  'maintenance:purge-expired': {
    triggeredBy: string;
    triggeredAt: number;
  };
}

export interface EnqueueResult {
  queued: boolean;
  jobId?: string;
  reason?: string;
}

type QueueLike = {
  add: (name: string, data: any, opts?: JobsOptions) => Promise<{ id?: string }>;
  close: () => Promise<void>;
};

let queueInstance: Queue | null = null;
let queueConnection: ReturnType<typeof createRedisConnection> = null;
let testQueueOverride: QueueLike | null = null;

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 4,
  backoff: {
    type: 'exponential',
    delay: 2_000,
  },
  removeOnComplete: {
    count: 500,
    age: 24 * 3600,
  },
  removeOnFail: {
    count: 1_000,
    age: 7 * 24 * 3600,
  },
};

export function isBackgroundQueueEnabled(): boolean {
  return Boolean(testQueueOverride || isRedisConfigured());
}

export function getBackgroundQueue(): QueueLike | null {
  if (testQueueOverride) return testQueueOverride;
  if (!isRedisConfigured()) return null;

  if (!queueInstance) {
    queueConnection = createRedisConnection('bullmq-producer', {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    if (!queueConnection) return null;

    queueInstance = new Queue(SCODI_BACKGROUND_QUEUE, {
      connection: queueConnection as any,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queueInstance.on('error', (err) => {
      log(`⚠️ [BullMQ:producer] ${err.message}`, 'worker');
    });
  }

  return queueInstance;
}

/**
 * Empile un traitement secondaire dans BullMQ (Redis).
 * - Si REDIS_URL n'est pas activé : retourne `{ queued: false, reason: 'redis_disabled' }` sans erreur.
 * - Ne bloque jamais le flux critique HTTP (les déclarations sont déjà enregistrées en PostgreSQL).
 */
export async function enqueueBackgroundJob<T extends BackgroundJobName>(
  name: T,
  payload: BackgroundJobPayloads[T],
  opts: Partial<JobsOptions> = {}
): Promise<EnqueueResult> {
  const queue = getBackgroundQueue();
  if (!queue) {
    return { queued: false, reason: 'redis_disabled' };
  }

  try {
    const job = await queue.add(name, payload, {
      ...DEFAULT_JOB_OPTIONS,
      ...opts,
    });
    return { queued: true, jobId: job?.id ? String(job.id) : undefined };
  } catch (err: any) {
    log(`⚠️ [BullMQ] Impossible d'empiler ${name}: ${err?.message || err}`, 'worker');
    return { queued: false, reason: err?.message || 'enqueue_error' };
  }
}

export async function closeBackgroundQueues(): Promise<void> {
  if (queueInstance) {
    try {
      await queueInstance.close();
    } catch {
      // ignore
    }
    queueInstance = null;
  }
  if (queueConnection) {
    try {
      await queueConnection.quit();
    } catch {
      // ignore
    }
    queueConnection = null;
  }
}

/** Hook strictement réservé aux tests automatisés. */
export function _setBackgroundQueueForTest(mock: QueueLike | null): void {
  testQueueOverride = mock;
}
