import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import type { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { getJwtSecret } from './securitySecrets.js';
import { log } from '../utils/logger.js';
import {
  verifyActiveSessionForUser,
  verifyActiveSessionSyncFromCache,
} from './singleSession.js';
import { getUserTokenVersion } from './deviceSecurity.js';
import {
  createRedisConnection,
  getRedisClient,
  isRedisConfigured,
} from './redisClient.js';

export const DEFAULT_MAX_SOCKETS_PER_USER = 10;
export const SOCKET_CONTROL_CHANNEL = 'scodi:socket:control';
const INSTANCE_ID = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

/**
 * Nom canonique de la room Socket.IO dédiée à un utilisateur.
 * Permet de diffuser sur toutes les instances Express via @socket.io/redis-adapter
 * sans dépendre du Map local `userSockets`.
 */
export function getUserSocketRoom(userId: number): string {
  return `user:${userId}`;
}

export interface SocketHandshakeLike {
  auth?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}

export interface SocketAuthMiddlewareOptions {
  verifyJwt?: (token: string) => unknown;
  verifyActiveSession?: boolean;
  logger?: (message: string, source?: string) => void;
}

export interface BindSocketHandlersOptions {
  maxSocketsPerUser?: number;
  logger?: (message: string, source?: string) => void;
}

function stripBearerPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (/^bearer\s+/i.test(trimmed)) {
    return trimmed.replace(/^bearer\s+/i, '').trim();
  }
  return trimmed;
}

/**
 * Extrait le JWT depuis le handshake Socket.IO (auth.token, Authorization: Bearer, ou query.token).
 */
export function extractSocketToken(handshake?: SocketHandshakeLike | null): string | null {
  if (!handshake) return null;

  const authToken = handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return stripBearerPrefix(authToken);
  }

  const authHeader = handshake.headers?.authorization;
  const headerStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof headerStr === 'string' && /^bearer\s+\S+/i.test(headerStr.trim())) {
    return stripBearerPrefix(headerStr);
  }

  const queryToken = handshake.query?.token;
  const queryStr = Array.isArray(queryToken) ? queryToken[0] : queryToken;
  if (typeof queryStr === 'string' && queryStr.trim().length > 0) {
    return stripBearerPrefix(queryStr);
  }

  return null;
}

/**
 * Exécute le middleware de session Express sur le moteur Engine.IO uniquement :
 * - lors du handshake initial (req._query?.sid === undefined), pas sur les paquets polling suivants ;
 * - lorsqu'un cookie connect.sid est effectivement présent (0 requête SQL pour les clients mobiles JWT).
 */
export function onlyForSessionHandshake(sessionMiddleware: RequestHandler): RequestHandler {
  return (req: any, res: any, next: any) => {
    const isInitialHandshake = req?._query?.sid === undefined;
    const cookieHeader = req?.headers?.cookie;
    const hasSessionCookie =
      typeof cookieHeader === 'string' && cookieHeader.includes('connect.sid=');

    if (isInitialHandshake && hasSessionCookie) {
      return sessionMiddleware(req, res, next);
    }
    return next();
  };
}

function parsePositiveUserId(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

/**
 * Middleware d'authentification Socket.IO (JWT ou session Express vérifiée).
 * Rejette toute connexion anonyme ou munie d'un jeton invalide/expiré sans session valide.
 */
export function createSocketAuthMiddleware(options: SocketAuthMiddlewareOptions = {}) {
  const verifyJwt = options.verifyJwt ?? ((token: string) => jwt.verify(token, getJwtSecret()));
  const shouldVerifyDb = options.verifyActiveSession ?? (process.env.NODE_ENV !== 'test');
  const logger = options.logger ?? log;

  const finalizeWithSessionCheck = (
    socket: Socket,
    userId: number,
    sid: string | null,
    next: (err?: Error) => void
  ) => {
    const syncCheck = verifyActiveSessionSyncFromCache(userId, sid);
    if (syncCheck !== null) {
      if (!syncCheck.valid) {
        const errCode = syncCheck.code || 'SESSION_REPLACED';
        logger(`[Socket.io] Handshake rejeté (${socket.id}): ${errCode}`, 'security');
        return next(new Error(errCode));
      }
      return next();
    }

    if (sid || shouldVerifyDb) {
      verifyActiveSessionForUser(userId, sid)
        .then((check) => {
          if (!check.valid) {
            const errCode = check.code || 'SESSION_REPLACED';
            logger(`[Socket.io] Handshake rejeté (${socket.id}): ${errCode}`, 'security');
            return next(new Error(errCode));
          }
          return next();
        })
        .catch(() => next());
      return;
    }

    return next();
  };

  return (socket: Socket, next: (err?: Error) => void) => {
    const token = extractSocketToken(socket.handshake as SocketHandshakeLike);
    let jwtError: string | null = null;

    if (token) {
      try {
        const decoded = verifyJwt(token) as Record<string, unknown> | null;
        const jwtUserId = parsePositiveUserId(decoded?.id);
        if (jwtUserId) {
          const jwtSid =
            typeof decoded?.sid === 'string' && decoded.sid.trim().length > 0
              ? decoded.sid.trim()
              : null;
          socket.data = socket.data || {};
          socket.data.userId = jwtUserId;
          socket.data.authSource = 'jwt';
          socket.data.sessionId = jwtSid;
          (socket as any).userId = jwtUserId;

          const runSessionAndVersionCheck = async () => {
            if (process.env.NODE_ENV !== 'test') {
              const claimedVersion = (decoded as any)?.token_version;
              const hasVersion =
                typeof claimedVersion === 'number' &&
                Number.isInteger(claimedVersion) &&
                claimedVersion > 0;
              if (!hasVersion) {
                return next(new Error('TOKEN_OUTDATED'));
              }
              try {
                const currentVersion = await getUserTokenVersion(jwtUserId);
                if (claimedVersion !== currentVersion) {
                  return next(new Error('TOKEN_OUTDATED'));
                }
              } catch {
                // Erreur transitoire DB/Redis
              }
            }
            return finalizeWithSessionCheck(socket, jwtUserId, jwtSid, next);
          };
          void runSessionAndVersionCheck();
          return;
        }
        jwtError = 'Token Socket.IO sans identifiant utilisateur valide';
      } catch (err) {
        jwtError = err instanceof Error ? err.message : 'Token Socket.IO invalide ou expiré';
      }
    }

    // Fallback sécurisé : session Express vérifiée côté serveur (cookie connect.sid signé)
    const req = socket.request as any;
    const sessionUser = req?.session?.user;
    const sessionUserId = parsePositiveUserId(sessionUser?.id);
    if (sessionUserId) {
      const expressSid = typeof req?.sessionID === 'string' ? req.sessionID : null;
      const explicitSid =
        typeof sessionUser?.sid === 'string' && sessionUser.sid.trim().length > 0
          ? sessionUser.sid.trim()
          : null;
      const sessionSid = explicitSid || expressSid;
      socket.data = socket.data || {};
      socket.data.userId = sessionUserId;
      socket.data.authSource = 'session';
      socket.data.sessionId = sessionSid;
      socket.data.expressSessionId = expressSid;
      (socket as any).userId = sessionUserId;
      return finalizeWithSessionCheck(socket, sessionUserId, explicitSid, next);
    }

    const reason = jwtError
      ? 'Token Socket.IO invalide ou expiré'
      : 'Authentification Socket.IO requise';
    logger(`[Socket.io] Handshake rejeté (${socket.id}): ${reason}`, 'security');
    return next(new Error(reason));
  };
}

/**
 * Enregistre un socket vérifié pour son propriétaire avec plafond anti-fuite/anti-DoS.
 */
function registerSocketForUser(
  io: Server,
  userSockets: Map<number, string[]>,
  userId: number,
  socketId: string,
  maxSocketsPerUser: number
): void {
  const sockets = userSockets.get(userId) || [];
  if (!sockets.includes(socketId)) {
    sockets.push(socketId);
  }
  while (sockets.length > maxSocketsPerUser) {
    const evictedId = sockets.shift();
    if (evictedId && evictedId !== socketId) {
      const evictedSocket = io?.sockets?.sockets?.get?.(evictedId);
      if (evictedSocket) {
        try {
          evictedSocket.disconnect(true);
        } catch {
          // ignore
        }
      }
    }
  }
  userSockets.set(userId, sockets);
}

/**
 * Supprime un socket de la table userSockets lors de sa déconnexion.
 */
function unregisterSocketForUser(
  userSockets: Map<number, string[]>,
  userId: number,
  socketId: string
): void {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const idx = sockets.indexOf(socketId);
  if (idx !== -1) {
    sockets.splice(idx, 1);
    if (sockets.length === 0) {
      userSockets.delete(userId);
    } else {
      userSockets.set(userId, sockets);
    }
  }
}

/**
 * Lie les événements Socket.IO avec contrôle strict d'identité :
 * - enregistrement automatique du socket sous l'userId authentifié au handshake ;
 * - compatibilité ascendante avec l'événement client `authenticate`, tout en bloquant
 *   toute tentative de s'abonner au userId d'un autre utilisateur (anti-IDOR) ;
 * - nettoyage fiable sur `disconnect`.
 */
export function bindSocketHandlers(
  io: Server,
  userSockets: Map<number, string[]>,
  options: BindSocketHandlersOptions = {}
): void {
  const maxSocketsPerUser = Math.max(1, options.maxSocketsPerUser ?? DEFAULT_MAX_SOCKETS_PER_USER);
  const logger = options.logger ?? log;

  io.on('connection', (socket: Socket) => {
    const authenticatedUserId = parsePositiveUserId(
      socket.data?.userId ?? (socket as any).userId
    );

    if (!authenticatedUserId) {
      logger(`[Socket.io] Connexion non authentifiée déconnectée (${socket.id})`, 'security');
      socket.disconnect(true);
      return;
    }

    (socket as any).userId = authenticatedUserId;
    if (typeof socket.join === 'function') {
      void socket.join(getUserSocketRoom(authenticatedUserId));
    }
    registerSocketForUser(io, userSockets, authenticatedUserId, socket.id, maxSocketsPerUser);
    logger(
      `Client Socket.io connecté et authentifié (${socket.data?.authSource || 'unknown'}): ${socket.id} -> user=${authenticatedUserId}`,
      'socket'
    );

    // Compatibilité avec les clients existants (Web + APK EF Alerte / SN Chasse) qui émettent `authenticate(uid)`
    socket.on('authenticate', (requestedUserId?: unknown) => {
      if (requestedUserId !== undefined && requestedUserId !== null && requestedUserId !== '') {
        const requested = parsePositiveUserId(requestedUserId);
        if (!requested || requested !== authenticatedUserId) {
          logger(
            `[Socket.io] Tentative d'usurpation bloquée: socket=${socket.id} authUser=${authenticatedUserId} requestedUser=${String(requestedUserId)}`,
            'security'
          );
          socket.emit('auth_error', {
            code: 'SOCKET_USER_MISMATCH',
            message: 'Identifiant utilisateur non autorisé pour cette connexion',
          });
          return;
        }
      }

      if (typeof socket.join === 'function') {
        void socket.join(getUserSocketRoom(authenticatedUserId));
      }
      registerSocketForUser(io, userSockets, authenticatedUserId, socket.id, maxSocketsPerUser);
      socket.emit('authenticated', { userId: authenticatedUserId });
    });

    socket.on('disconnect', () => {
      unregisterSocketForUser(userSockets, authenticatedUserId, socket.id);
      logger(`Client déconnecté: ${socket.id} (user=${authenticatedUserId})`, 'socket');
    });
  });
}

type SocketControlMessage =
  | {
      type: 'disconnect_session';
      originInstanceId: string;
      sessionId: string;
    }
  | {
      type: 'force_logout_user';
      originInstanceId: string;
      userId: number;
      keepSessionId: string;
      payload: { code: string; reason: string; message: string };
    };

function publishSocketControl(message: SocketControlMessage): void {
  const client = getRedisClient();
  if (!client) return;
  void client
    .call('PUBLISH', SOCKET_CONTROL_CHANNEL, JSON.stringify(message))
    .catch(() => {
      // Déconnexion locale déjà effectuée ; la vérification DB/Redis reste autoritaire
    });
}

/**
 * Active @socket.io/redis-adapter + le canal de contrôle multi-instances
 * (pour que logout et session unique expulsent les sockets sur API 1, API 2 et API 3).
 * No-op propre lorsque REDIS_URL n'est pas configuré.
 */
export function attachSocketRedisAdapter(
  io: Server,
  userSockets: Map<number, string[]>
): { enabled: boolean; mode: 'redis-adapter' | 'single-instance' } {
  if (!isRedisConfigured()) {
    return { enabled: false, mode: 'single-instance' };
  }

  const pubClient = createRedisConnection('socket-pub');
  const subClient = createRedisConnection('socket-sub');
  const ctrlSubClient = createRedisConnection('socket-ctrl-sub');

  if (!pubClient || !subClient || !ctrlSubClient) {
    return { enabled: false, mode: 'single-instance' };
  }

  io.adapter(createAdapter(pubClient, subClient));

  void ctrlSubClient.subscribe(SOCKET_CONTROL_CHANNEL).catch((err) => {
    log(`⚠️ [Socket.io] Abonnement canal contrôle Redis échoué: ${err?.message || err}`, 'socket');
  });

  ctrlSubClient.on('message', (channel: string, raw: string) => {
    if (channel !== SOCKET_CONTROL_CHANNEL) return;
    try {
      const msg = JSON.parse(raw) as SocketControlMessage;
      if (!msg || msg.originInstanceId === INSTANCE_ID) return;
      if (msg.type === 'disconnect_session' && msg.sessionId) {
        disconnectSessionSocketsLocal(io, userSockets, msg.sessionId);
      } else if (msg.type === 'force_logout_user' && msg.userId && msg.keepSessionId) {
        disconnectReplacedUserSocketsLocal(io, userSockets, msg.userId, msg.keepSessionId, msg.payload);
      }
    } catch {
      // ignore malformed control frame
    }
  });

  log('✅ [Socket.io] Adaptateur Redis multi-instances + bus de contrôle actifs', 'socket');
  return { enabled: true, mode: 'redis-adapter' };
}

function disconnectSessionSocketsLocal(
  io: Server | undefined,
  userSockets: Map<number, string[]> | undefined,
  sessionId: string | undefined
): number {
  if (!io || !sessionId) return 0;
  let disconnected = 0;
  const allSockets = io.sockets?.sockets;
  if (!allSockets) return 0;

  for (const [, socket] of allSockets) {
    if (
      socket.data?.sessionId === sessionId ||
      socket.data?.expressSessionId === sessionId
    ) {
      const uid = parsePositiveUserId(socket.data?.userId ?? (socket as any).userId);
      try {
        socket.disconnect(true);
      } catch {
        // ignore
      }
      if (uid && userSockets) {
        unregisterSocketForUser(userSockets, uid, socket.id);
      }
      disconnected++;
    }
  }
  return disconnected;
}

/**
 * Déconnecte immédiatement les sockets associés à une session Express révoquée (logout),
 * localement ET sur les autres instances Express via Redis.
 */
export function disconnectSessionSockets(
  io: Server | undefined,
  userSockets: Map<number, string[]> | undefined,
  sessionId: string | undefined
): number {
  const disconnected = disconnectSessionSocketsLocal(io, userSockets, sessionId);
  if (sessionId && isRedisConfigured()) {
    publishSocketControl({
      type: 'disconnect_session',
      originInstanceId: INSTANCE_ID,
      sessionId,
    });
  }
  return disconnected;
}

function disconnectReplacedUserSocketsLocal(
  io: Server | undefined,
  userSockets: Map<number, string[]> | undefined,
  userId: number,
  keepSessionId: string,
  payload: { code: string; reason: string; message: string }
): number {
  if (!io || !Number.isInteger(userId) || userId <= 0) return 0;
  let disconnected = 0;
  const allSockets = io.sockets?.sockets;
  if (!allSockets) return 0;

  for (const [, socket] of allSockets) {
    const uid = parsePositiveUserId(socket.data?.userId ?? (socket as any).userId);
    if (uid !== userId) continue;
    if (socket.data?.sessionId === keepSessionId) continue;

    try {
      socket.emit('force_logout', payload);
    } catch {
      // ignore
    }
    try {
      socket.disconnect(true);
    } catch {
      // ignore
    }
    if (userSockets) {
      unregisterSocketForUser(userSockets, userId, socket.id);
    }
    disconnected++;
  }

  return disconnected;
}

/**
 * Notifie (`force_logout`) et déconnecte immédiatement tous les sockets d'un utilisateur
 * dont la session a été remplacée par une nouvelle connexion (Option A : session unique),
 * localement ET sur les autres instances Express via Redis.
 */
export function disconnectReplacedUserSockets(
  io: Server | undefined,
  userSockets: Map<number, string[]> | undefined,
  userId: number,
  keepSessionId: string,
  payload: { code: string; reason: string; message: string }
): number {
  const disconnected = disconnectReplacedUserSocketsLocal(
    io,
    userSockets,
    userId,
    keepSessionId,
    payload
  );
  if (Number.isInteger(userId) && userId > 0 && keepSessionId && isRedisConfigured()) {
    publishSocketControl({
      type: 'force_logout_user',
      originInstanceId: INSTANCE_ID,
      userId,
      keepSessionId,
      payload,
    });
  }
  return disconnected;
}
