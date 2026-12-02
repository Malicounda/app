import session from 'express-session';
import { pg } from '../db.js';
import {
  clampPruneIntervalMs,
  getSessionPruneIntervalMs,
  registerPruneIntervalListener,
} from '../sessionConfig.js';

export interface CustomPGStoreOptions {
  /** Intervalle minimal (ms) entre deux écritures `touch` en base pour un même SID (défaut : 5 min). */
  touchThrottleMs?: number;
  /** Intervalle de purge des sessions expirées en base (ms, défaut : dynamique / 60 min). */
  pruneIntervalMs?: number;
  /** Active la création de table et la purge automatique au démarrage (false en tests unitaires). */
  enableBackgroundTasks?: boolean;
}

const DEFAULT_TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const MAX_TOUCH_CACHE_ENTRIES = 10_000;

export class CustomPGStore extends session.Store {
  private readonly touchThrottleMs: number;
  private readonly lastTouchBySid = new Map<string, number>();
  private pruneTimer: NodeJS.Timeout | null = null;
  private unregisterPolicyListener: (() => void) | null = null;

  constructor(options: CustomPGStoreOptions = {}) {
    super();
    this.touchThrottleMs = Math.max(0, options.touchThrottleMs ?? DEFAULT_TOUCH_THROTTLE_MS);
    const enableBg = options.enableBackgroundTasks ?? process.env.NODE_ENV !== 'test';

    if (enableBg) {
      // Créer la table des sessions si elle n'existe pas
      this.initTable().catch(err => {
        console.error('[SessionStore] Erreur lors de l\'initialisation de la table:', err);
      });

      const initialPruneMs =
        options.pruneIntervalMs !== undefined
          ? Math.max(60_000, options.pruneIntervalMs)
          : getSessionPruneIntervalMs();
      this.schedulePruneTimer(initialPruneMs);

      if (options.pruneIntervalMs === undefined) {
        this.unregisterPolicyListener = registerPruneIntervalListener((nextMs) => {
          this.updatePruneInterval(nextMs);
        });
      }
    }
  }

  private schedulePruneTimer(intervalMs: number): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    const safeMs = clampPruneIntervalMs(intervalMs);
    this.pruneTimer = setInterval(() => {
      void this.pruneExpired().catch((err) => {
        console.warn('[SessionStore] Erreur purge sessions expirées:', err);
      });
    }, safeMs);
    this.pruneTimer.unref?.();
  }

  updatePruneInterval(intervalMs: number): void {
    if (!this.pruneTimer) return;
    this.schedulePruneTimer(intervalMs);
  }

  private async initTable() {
    await pg.query(`
      CREATE TABLE IF NOT EXISTS session (
        sid varchar NOT NULL COLLATE "default",
        sess json NOT NULL,
        expire timestamp(6) NOT NULL,
        CONSTRAINT session_pkey PRIMARY KEY (sid)
      );
    `);
    await pg.query(`
      CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON session (expire);
    `);
    console.log('✅ Table de sessions initialisée avec succès');
  }

  async pruneExpired(): Promise<void> {
    await pg.query('DELETE FROM session WHERE expire <= CURRENT_TIMESTAMP');
  }

  stop(): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.unregisterPolicyListener) {
      this.unregisterPolicyListener();
      this.unregisterPolicyListener = null;
    }
  }

  private recordTouch(sid: string, now: number): void {
    if (this.lastTouchBySid.size >= MAX_TOUCH_CACHE_ENTRIES && !this.lastTouchBySid.has(sid)) {
      const oldestKey = this.lastTouchBySid.keys().next().value;
      if (oldestKey !== undefined) this.lastTouchBySid.delete(oldestKey);
    }
    this.lastTouchBySid.set(sid, now);
  }

  async get(sid: string, callback: (err: any, session?: session.SessionData | null) => void): Promise<void> {
    try {
      const res = await pg.query(
        'SELECT sess FROM session WHERE sid = $1 AND expire > CURRENT_TIMESTAMP',
        [sid]
      );
      if (res.rows.length === 0) {
        this.lastTouchBySid.delete(sid);
        return callback(null, null);
      }
      const sess = typeof res.rows[0].sess === 'string'
        ? JSON.parse(res.rows[0].sess)
        : res.rows[0].sess;
      callback(null, sess);
    } catch (err) {
      console.error('[SessionStore] get error:', err);
      callback(err);
    }
  }

  async set(sid: string, sessionData: session.SessionData, callback?: (err?: any) => void): Promise<void> {
    try {
      const expire = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires)
        : new Date(Date.now() + 86400 * 1000);

      const sessJson = JSON.stringify(sessionData);

      await pg.query(
        `INSERT INTO session (sid, sess, expire)
         VALUES ($1, $2, $3)
         ON CONFLICT (sid)
         DO UPDATE SET sess = $2, expire = $3`,
        [sid, sessJson, expire.toISOString()]
      );
      this.recordTouch(sid, Date.now());
      if (callback) callback(null);
    } catch (err) {
      console.error('[SessionStore] set error:', err);
      if (callback) callback(err);
    }
  }

  async destroy(sid: string, callback?: (err?: any) => void): Promise<void> {
    try {
      this.lastTouchBySid.delete(sid);
      await pg.query('DELETE FROM session WHERE sid = $1', [sid]);
      if (callback) callback(null);
    } catch (err) {
      console.error('[SessionStore] destroy error:', err);
      if (callback) callback(err);
    }
  }

  async touch(sid: string, sessionData: session.SessionData, callback?: (err?: any) => void): Promise<void> {
    try {
      const now = Date.now();
      const last = this.lastTouchBySid.get(sid);
      // Throttle adaptatif : jamais supérieur à 25 % de la durée de vie de session (évite toute expiration prématurée)
      const originalMaxAge = Number(sessionData?.cookie?.originalMaxAge);
      const effectiveThrottleMs =
        Number.isFinite(originalMaxAge) && originalMaxAge > 0
          ? Math.min(this.touchThrottleMs, Math.floor(originalMaxAge / 4))
          : this.touchThrottleMs;

      if (effectiveThrottleMs > 0 && last !== undefined && now - last < effectiveThrottleMs) {
        if (callback) callback(null);
        return;
      }

      const expire = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires)
        : new Date(now + (Number.isFinite(originalMaxAge) && originalMaxAge > 0 ? originalMaxAge : 86400 * 1000));

      await pg.query('UPDATE session SET expire = $1 WHERE sid = $2', [expire.toISOString(), sid]);
      this.recordTouch(sid, now);
      if (callback) callback(null);
    } catch (err) {
      console.error('[SessionStore] touch error:', err);
      if (callback) callback(err);
    }
  }
}
