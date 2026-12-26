import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import { createRedisConnection, getRedisClient, isRedisConfigured } from './redisClient.js';

const INVALIDATION_CHANNEL = 'scodi:cache:invalidate';
const INSTANCE_ID = crypto.randomUUID();

type InvalidationMessage = {
  src: string;
  cache: string;
  op: 'delete' | 'clear';
  key?: string;
};

type MinimalPublisher = {
  call: (...args: any[]) => Promise<any>;
};

const namedCaches = new Map<string, Set<TtlCache<any>>>();
let subscriberClient: Redis | null = null;
let subscriberInitStarted = false;
let publisherOverrideForTest: MinimalPublisher | null = null;

function registerNamedCache(name: string, instance: TtlCache<any>): void {
  let set = namedCaches.get(name);
  if (!set) {
    set = new Set();
    namedCaches.set(name, set);
  }
  set.add(instance);
}

function applyRemoteInvalidation(rawMessage: string): void {
  let msg: InvalidationMessage;
  try {
    msg = JSON.parse(rawMessage) as InvalidationMessage;
  } catch {
    return;
  }
  if (!msg || typeof msg.cache !== 'string' || msg.src === INSTANCE_ID) {
    return;
  }
  const targets = namedCaches.get(msg.cache);
  if (!targets || targets.size === 0) return;

  for (const cache of targets) {
    if (msg.op === 'clear') {
      cache.clearLocal();
    } else if (msg.op === 'delete' && typeof msg.key === 'string') {
      cache.deleteLocal(msg.key);
    }
  }
}

function publishInvalidation(msg: InvalidationMessage): void {
  if (process.env.NODE_ENV === 'test' && !publisherOverrideForTest) return;
  const pub: MinimalPublisher | null = publisherOverrideForTest ?? getRedisClient();
  if (!pub || typeof pub.call !== 'function') return;

  // Publication asynchrone non bloquante : un incident Redis ne doit jamais bloquer une mutation HTTP
  Promise.resolve(pub.call('PUBLISH', INVALIDATION_CHANNEL, JSON.stringify(msg))).catch(() => {
    // Fallback local silencieux (le TTL finira par expirer l'entrée sur les autres instances)
  });
}

/**
 * Active la souscription Redis Pub/Sub pour invalider les TtlCache nommés
 * entre les différentes instances API (scodi-api@3000/3002/3003).
 * No-op sûr si REDIS_URL est absent ou en environnement de test.
 */
export function initTtlCachePubSub(): void {
  if (subscriberInitStarted) return;
  if (process.env.NODE_ENV === 'test' || !isRedisConfigured()) return;

  subscriberInitStarted = true;
  const sub = createRedisConnection('ttl-cache-sub');
  if (!sub) {
    subscriberInitStarted = false;
    return;
  }
  subscriberClient = sub;

  sub.on('message', (channel: string, message: string) => {
    if (channel === INVALIDATION_CHANNEL) {
      applyRemoteInvalidation(message);
    }
  });

  sub.subscribe(INVALIDATION_CHANNEL).catch(() => {
    // ioredis réessaiera à la reconnexion ; fallback local actif entre-temps
  });
}

/** Ferme proprement la connexion Pub/Sub dédiée lors de l'arrêt du serveur. */
export async function closeTtlCachePubSub(): Promise<void> {
  const sub = subscriberClient;
  subscriberClient = null;
  subscriberInitStarted = false;
  if (!sub) return;
  try {
    await sub.quit();
  } catch {
    try {
      sub.disconnect();
    } catch {
      // ignore
    }
  }
}

/**
 * Cache LRU/TTL léger en mémoire pour référentiels et autorisations domaine.
 * Borné en nombre d'entrées pour éviter toute fuite mémoire.
 * Lorsqu'un `cacheName` est fourni, les appels à `delete` et `clear` sont
 * diffusés via Redis Pub/Sub aux autres instances du cluster.
 */
export class TtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly defaultTtlMs: number,
    private readonly maxEntries: number = 2000,
    private readonly cacheName?: string
  ) {
    if (cacheName) {
      registerNamedCache(cacheName, this);
    }
  }

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Rafraîchir l'ordre LRU
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs?: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + (ttlMs ?? this.defaultTtlMs),
    });
  }

  deleteLocal(key: string): void {
    this.store.delete(key);
  }

  clearLocal(): void {
    this.store.clear();
  }

  delete(key: string): void {
    this.deleteLocal(key);
    if (this.cacheName) {
      publishInvalidation({ src: INSTANCE_ID, cache: this.cacheName, op: 'delete', key });
    }
  }

  clear(): void {
    this.clearLocal();
    if (this.cacheName) {
      publishInvalidation({ src: INSTANCE_ID, cache: this.cacheName, op: 'clear' });
    }
  }
}

/** Hooks strictement réservés aux tests automatisés. */
export const _ttlCacheTestHooks = {
  instanceId: INSTANCE_ID,
  channel: INVALIDATION_CHANNEL,
  dispatchRemote: applyRemoteInvalidation,
  setPublisher: (pub: MinimalPublisher | null) => {
    publisherOverrideForTest = pub;
  },
};
