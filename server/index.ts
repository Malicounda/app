import cors from 'cors';
import compression from 'compression';
import dotenv from 'dotenv';
import { sql } from 'drizzle-orm/sql';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import helmet from 'helmet';
import fs from 'fs';
import { createServer, type Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import cron from 'node-cron';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { db, sqlClient } from './db.js';
import { getSessionMaxAgeMs } from './sessionConfig.js';
import { eq, and, isNull, or } from 'drizzle-orm';
import { users as usersTable, agents as agentsTable } from '../shared/schema.js';
import registerRoutes from './routes/index.js';
import { storage } from './storage.js';
import { ensureAttachmentBlobsTable, logAttachmentStorageStatus } from './lib/messageAttachmentStorage.js';
import { getJwtSecret, getSessionSecret } from './lib/securitySecrets.js';
import { ensureUsersActiveSessionColumn } from './lib/singleSession.js';
import {
  isOriginAllowedInProduction,
  resolveAllowedCorsOrigins,
  resolveSessionCookieSameSite,
  shouldCompressInNode,
} from './lib/productionConfig.js';
import { getUploadsDir, migrateLegacyUploadsToCanonical } from './lib/uploadsPath.js';
import { log } from './utils/logger.js';
import { ensurePortAvailable } from './utils/portGuard.js';
import { CustomPGStore } from './utils/sessionStore.js';
import {
  attachSocketRedisAdapter,
  bindSocketHandlers,
  createSocketAuthMiddleware,
  onlyForSessionHandshake,
} from './lib/socketAuth.js';
import {
  acquireDistributedLock,
  closeRedisConnections,
  createExpressRateLimitStore,
  createSessionStore,
  pingRedis,
} from './lib/redisClient.js';
import { closeTtlCachePubSub, initTtlCachePubSub } from './lib/ttlCache.js';
import { isObjectStorageConfigured } from './lib/objectStorage.js';
import { closeBackgroundQueues } from './lib/jobQueue.js';
import { handleMetricsRequest, metricsMiddleware } from './lib/metrics.js';
import {
  recordCspViolation,
  recordInvalidJwt,
  recordRateLimitHit,
  recordUnhandledServerException,
  securityInspectionMiddleware,
  startSecurityMonitorTimers,
} from './lib/securityMonitor.js';
import { startVpsSnapshotScheduler } from './routes/superadmin-vps.routes.js';

// Configuration des chemins de fichiers pour les modules ES
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Charger les variables d'environnement (privilégier server/.env, sinon fallback racine)
const serverEnvPath = path.resolve(__dirname, '.env');
const rootEnvPath = path.resolve(process.cwd(), '.env');

let usedEnvPath: string | null = null;
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
  usedEnvPath = serverEnvPath;
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
  usedEnvPath = rootEnvPath;
} else {
  // Pas de .env explicite, tenter chargement par défaut
  dotenv.config();
}

if (usedEnvPath) {
  log(`Fichier .env utilisé: ${usedEnvPath}`, 'config');
} else {
  log('Aucun fichier .env trouvé, variables d\'environnement système utilisées', 'config');
}

import { globalEncodingFixer } from './routes/middlewares/global-encoding.middleware.js';

// Initialiser l'application Express
const app: Express = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(metricsMiddleware);

// En-têtes de sécurité HTTP niveau audit (HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy...)
app.use(
  helmet({
    // L'API sert du JSON et des pièces jointes (web même origine + Capacitor)
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginEmbedderPolicy: false,
    hsts: process.env.NODE_ENV === 'production'
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

// CSP active en mode bloquant (Enforcing) après validation 0 faux positif (Web, Desktop, APK Capacitor, SIG, audio blob:)
const SCODI_CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://fonts.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https: http:",
  "connect-src 'self' https: wss: ws: capacitor: scodi:",
  "worker-src 'self' blob:",
  "media-src 'self' data: blob: https:",
  "frame-src 'self' blob: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "report-uri /api/security/csp-report",
].join('; ');

app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', SCODI_CSP_POLICY);
  next();
});

// Appliquer le correctif global d'encodage (fichiers Multer et headers de téléchargement)
app.use(globalEncodingFixer);


// Configuration CORS
const corsOptions: cors.CorsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // En environnement non-production, autoriser toutes les origines pour le dev (inclut 5174)
    if (process.env.NODE_ENV !== 'production') {
      return callback(null, true);
    }

    // En production, on restreint strictement aux origines explicites (CORS_ORIGIN / FRONTEND_URL) + Capacitor
    const allowedOrigins = resolveAllowedCorsOrigins({
      nodeEnv: process.env.NODE_ENV,
      corsOrigin: process.env.CORS_ORIGIN,
      frontendUrl: process.env.FRONTEND_URL,
    });

    if (isOriginAllowedInProduction(origin, allowedOrigins)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'HEAD'],
  allowedHeaders: [
    'Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin',
    'Cache-Control', 'Pragma', 'X-Domain',
    'X-Client-Channel', 'x-client-channel',
    'X-Idempotency-Key', 'x-idempotency-key',
    'X-Outbox-Managed', 'x-outbox-managed',
    'If-None-Match', 'If-Match', 'X-Resource-Version',
    'X-API-Key', 'x-api-key', 'X-User-Token', 'x-user-token',
    'X-Partner-Phone', 'x-partner-phone',
    'X-Partner-Session', 'x-partner-session',
    'X-Partner-Device', 'x-partner-device',
  ],
  exposedHeaders: ['set-cookie', 'Authorization', 'ETag', 'X-Idempotency-Replayed', 'X-API-Version', 'X-Server-Time', 'Date'],
  optionsSuccessStatus: 200, // Pour les navigateurs plus anciens
  maxAge: 600 // Durée de mise en cache des pré-vérifications CORS (en secondes)
};

// Configuration CORS dédiée à la passerelle API partenaires (compatible outils locaux file:// Origin: null et partenaires externes, sans cookies CSRF)
const isPartnerGatewayPath = (reqPath: string): boolean =>
  reqPath === '/api/partner/v1' ||
  reqPath.startsWith('/api/partner/v1/') ||
  reqPath === '/api/v1/partner/v1' ||
  reqPath.startsWith('/api/v1/partner/v1/');

const strictCorsMiddleware = cors(corsOptions);
const partnerCorsMiddleware = cors({
  origin: '*',
  credentials: false,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type', 'Authorization', 'Accept',
    'X-API-Key', 'x-api-key', 'X-User-Token', 'x-user-token',
    'X-Partner-Phone', 'x-partner-phone',
    'X-Partner-Session', 'x-partner-session',
    'X-Partner-Device', 'x-partner-device',
  ],
  exposedHeaders: ['X-API-Version'],
  optionsSuccessStatus: 204,
  maxAge: 600,
});

const corsSelector = (req: express.Request, res: express.Response, next: express.NextFunction) =>
  isPartnerGatewayPath(req.path)
    ? partnerCorsMiddleware(req, res, next)
    : strictCorsMiddleware(req, res, next);

// Appliquer CORS (passerelle partenaire dédiée vs CORS strict global)
app.use(corsSelector);

// Exposer l'horloge serveur de référence (X-Server-Time) sur toutes les réponses API pour l'anti-falsification d'horloge client
app.use((_req, res, next) => {
  res.setHeader('X-Server-Time', String(Date.now()));
  next();
});

// Gérer les requêtes OPTIONS (prévol) avec la même séparation stricte
app.options('*', corsSelector);

/* // Middleware pour ajouter les en-têtes CORS manquants (Probablement redondant avec la configuration ci-dessus)
app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    res.header('Access-Control-Allow-Origin', origin);
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept, Origin');
  res.header('Access-Control-Allow-Credentials', 'true');
  res.header('Access-Control-Expose-Headers', 'set-cookie, Authorization');

  // Répondre immédiatement aux requêtes OPTIONS (prévol)
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  next();
});
*/

// Compression GZIP côté Node.js uniquement si non gérée en amont par Nginx (évite la double compression CPU)
app.use(
  compression({
    filter: (req, res) => {
      if (!shouldCompressInNode(req.headers as Record<string, unknown>)) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);

// Middleware pour parser le JSON et les données de formulaire
app.use(
  ['/api/security/csp-report', '/api/v1/security/csp-report'],
  express.json({
    limit: '32kb',
    type: ['application/csp-report', 'application/reports+json', 'application/json'],
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Middleware pour forcer l'encodage UTF-8 dans les réponses
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  next();
});

// Configuration de la session
const allowInsecure = process.env.ALLOW_INSECURE_COOKIES === 'true';
const isProd = process.env.NODE_ENV === 'production';

if (isProd) {
  if (!process.env.SESSION_SECRET) {
    log('⚠️ [SECURITY AUDIT] SESSION_SECRET non défini en production ! Définissez une clé aléatoire forte dans les variables d\'environnement.', 'security');
  }
  if (!process.env.JWT_SECRET && !process.env.JWT_TOKEN) {
    log('⚠️ [SECURITY AUDIT] JWT_SECRET non défini en production ! Définissez une clé aléatoire forte dans les variables d\'environnement.', 'security');
  }
}

const fallbackSessionStore = process.env.DATABASE_URL
  ? new CustomPGStore()
  : new session.MemoryStore();
const { store: resolvedSessionStore, type: resolvedSessionStoreType } =
  createSessionStore(fallbackSessionStore);

log(
  `🔐 Session store actif: ${resolvedSessionStoreType === 'redis' ? 'Redis (connect-redis v8 / ioredis)' : process.env.DATABASE_URL ? 'PostgreSQL (CustomPGStore)' : 'MemoryStore'}`,
  'config'
);

const sessionConfig: session.SessionOptions = {
  name: 'connect.sid',
  secret: getSessionSecret(),
  resave: false,
  saveUninitialized: false,
  // rolling: false évite un INSERT/UPDATE PostgreSQL sur chaque requête ;
  // express-session appelle CustomPGStore.touch() (throttlé à 5 min) ou Redis TTL.
  rolling: false,
  cookie: {
    httpOnly: isProd, // httpOnly activé en prod
    // En prod, secure=true; si ALLOW_INSECURE_COOKIES=true (tests LAN HTTP), alors secure=false
    secure: isProd && !allowInsecure,
    // Politique SameSite configurable via SESSION_COOKIE_SAMESITE (défaut 'lax' pour même origine OVH)
    sameSite: resolveSessionCookieSameSite(process.env.SESSION_COOKIE_SAMESITE, allowInsecure),
    maxAge: getSessionMaxAgeMs(),
    // Ne pas spécifier de domaine pour permettre l'utilisation avec localhost et IP
    domain: undefined
  },
  store: resolvedSessionStore
};

// Initialiser le middleware de session AVANT les routes (réutilisé pour Socket.io sur handshake cookie)
const sessionMiddleware = session(sessionConfig);
app.use(sessionMiddleware);

// Sonde SOC & WAF applicatif non bloquante (détection SQLi/XSS/Traversal/Scanners/Surcharge/Latence/5xx)
app.use(securityInspectionMiddleware);

// ── Route publique de health-check (pour cron-job.org / UptimeRobot / OVH) ──
// Placée AVANT tout middleware d'authentification pour éviter le 401
app.get(['/api/health', '/api/v1/health'], (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', uptime: process.uptime() });
});

// ── Métriques Prometheus / JSON (accès restreint localhost ou METRICS_TOKEN) ──
app.get(['/api/metrics', '/api/v1/metrics'], handleMetricsRequest);

// ── Readiness probe (vérifie PostgreSQL + Redis optionnel pour CI/CD & LB) ──
app.get(['/api/health/ready', '/api/v1/health/ready'], async (_req: Request, res: Response) => {
  const [dbOk, redisHealth] = await Promise.all([
    Promise.race([
      db.execute(sql`SELECT 1`).then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
    ]).catch(() => false),
    pingRedis(1500),
  ]);

  const storageMode = isObjectStorageConfigured() ? 's3' : 'pg_local';
  if (!dbOk) {
    return res.status(503).json({
      status: 'degraded',
      db: 'error',
      redis: redisHealth.status,
      storage: storageMode,
      uptime: process.uptime(),
    });
  }

  return res.status(200).json({
    status: redisHealth.ok ? 'ok' : 'degraded',
    db: 'ok',
    redis: redisHealth.status,
    storage: storageMode,
    uptime: process.uptime(),
  });
});

// ── Limitation de requêtes (protection anti-bruteforce et anti-scraping, partagée via Redis si actif) ──
const authRateStore = createExpressRateLimitStore('auth');
const apiRateStore = createExpressRateLimitStore('api');

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 25, // 25 échecs de connexion par IP sur 15 min
  skipSuccessfulRequests: true, // Ne jamais bloquer un utilisateur légitime qui change de compte sur le même réseau
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  ...(authRateStore ? { store: authRateStore } : {}),
  handler: (req, res) => {
    recordRateLimitHit(req, 'auth');
    res.status(429).json({ message: 'Trop de tentatives échouées. Veuillez réessayer dans 15 minutes.' });
  },
});

const strictAdminAuthRateStore = createExpressRateLimitStore('auth_admin_strict');
const strictAdminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 échecs maximum par IP sur le portail admin furtif (SYSTEM)
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  ...(strictAdminAuthRateStore ? { store: strictAdminAuthRateStore } : {}),
  skip: (req) => {
    const rawHeader = (req.headers as any)?.['x-domain'];
    const domain = String(
      Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || (req.body as any)?.domain || ''
    )
      .trim()
      .toUpperCase();
    return domain !== 'SYSTEM';
  },
  handler: (req, res) => {
    recordRateLimitHit(req, 'auth');
    res.status(429).json({ message: 'Trop de tentatives échouées. Veuillez réessayer dans 15 minutes.' });
  },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 1000, // 1000 requêtes par IP par minute (confortable pour Wi-Fi/NAT partagé, tout en bloquant le scraping)
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  ...(apiRateStore ? { store: apiRateStore } : {}),
  handler: (req, res) => {
    recordRateLimitHit(req, 'api');
    res.status(429).json({ message: 'Trop de requêtes. Veuillez patienter un instant.' });
  },
});

app.use(['/api/auth/login', '/api/v1/auth/login'], strictAdminLoginLimiter, authLimiter);
app.use(['/api/auth/register', '/api/v1/auth/register'], authLimiter);
app.use(['/api/auth/forgot-password', '/api/v1/auth/forgot-password'], authLimiter);
app.use(['/api/auth/verify-reset-otp', '/api/v1/auth/verify-reset-otp'], authLimiter);
app.use(['/api/auth/reset-password', '/api/v1/auth/reset-password'], authLimiter);
app.use(['/api/auth/check-email', '/api/v1/auth/check-email'], authLimiter);
app.use(['/api/auth/check-username', '/api/v1/auth/check-username'], authLimiter);
app.use(['/api/auth/request-reactivation', '/api/v1/auth/request-reactivation'], authLimiter);
app.use(['/api/auth/public-account-deletion', '/api/v1/auth/public-account-deletion'], authLimiter);
app.use(['/api/users/register', '/api/v1/users/register'], authLimiter);
app.use(
  [
    '/api/public/cites/password-reset/request-otp',
    '/api/v1/public/cites/password-reset/request-otp',
    '/api/public/cites/password-reset/verify-otp',
    '/api/v1/public/cites/password-reset/verify-otp',
    '/api/public/cites/password-reset/confirm',
    '/api/v1/public/cites/password-reset/confirm',
    '/api/public/cites/register',
    '/api/v1/public/cites/register',
    '/api/public/cites/register/request-otp',
    '/api/v1/public/cites/register/request-otp',
    '/api/public/cites/register/verify-otp',
    '/api/v1/public/cites/register/verify-otp',
    '/api/public/cites/otp/resend',
    '/api/v1/public/cites/otp/resend',
  ],
  authLimiter,
);
const cspReportLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: false,
  legacyHeaders: false,
  passOnStoreError: true,
});

app.post(
  ['/api/security/csp-report', '/api/v1/security/csp-report'],
  cspReportLimiter,
  (req: Request, res: Response) => {
    try {
      const body = req.body;
      if (Array.isArray(body)) {
        for (const item of body.slice(0, 10)) {
          if (item && typeof item === 'object' && item.body && typeof item.body === 'object') {
            recordCspViolation(req, item.body as Record<string, unknown>);
          }
        }
      } else if (body && typeof body === 'object') {
        const report =
          (body as Record<string, unknown>)['csp-report'] &&
          typeof (body as Record<string, unknown>)['csp-report'] === 'object'
            ? ((body as Record<string, unknown>)['csp-report'] as Record<string, unknown>)
            : (body as Record<string, unknown>);
        recordCspViolation(req, report);
      }
    } catch {
      // Collecte non bloquante : ne jamais échouer côté navigateur
    }
    return res.status(204).end();
  }
);

app.use('/api', apiLimiter);

// Middleware pour vérifier et gérer la session
app.use((req: Request, res: Response, next: NextFunction) => {
  // Debug optionnel des sessions (activable via DEBUG_SESSIONS=true)
  if (process.env.DEBUG_SESSIONS === 'true') {
    console.log('Session ID:', req.sessionID);
    console.log('Cookies reçus:', req.headers.cookie);
    console.log('Session User (avant traitement route):', req.session?.user);
  }

  // Définir les routes API qui doivent passer par leur propre middleware d'authentification
  const isPublicOrHasOwnAuth = (r: Request): boolean => {
    const rawPath = r.path;
    const p = rawPath.startsWith('/api/v1/')
      ? `/api/${rawPath.slice(8)}`
      : rawPath === '/api/v1'
        ? '/api'
        : rawPath;
    if (p === '/api/health' || p === '/api/health/ready') return true;
    // Auth publiques
    if (
      p === '/api/auth/login' ||
      p === '/api/auth/login/verify-2fa' ||
      p === '/api/auth/login/resend-2fa-otp' ||
      p === '/api/auth/register' ||
      p === '/api/auth/forgot-password' ||
      p === '/api/auth/verify-reset-otp' ||
      p === '/api/auth/reset-password' ||
      p === '/api/auth/verify-password' ||
      p === '/api/auth/request-reactivation' ||
      p === '/api/auth/public-account-deletion'
    ) return true;
    // Paramètre public d'animation OTP pour les pages de connexion (GET seulement)
    if (p === '/api/settings/public/otp-animation' && r.method === 'GET') return true;
    // Public username/email availability checks
    if (p.startsWith('/api/auth/check-username') || p.startsWith('/api/auth/check-email')) return true;
    // Vérification d'identifiant chasseur (utilisée à l'inscription)
    if (p.startsWith('/api/hunters/check-id')) return true;
    // Création du profil chasseur pendant l'inscription
    if (p === '/api/hunters' && r.method === 'POST') return true;
    // Inscription / connexion
    if (p === '/api/users/register' && r.method === 'POST') return true;
    // Données publiques cartographiques (GET seulement)
    if (p.startsWith('/api/eco-zones') && r.method === 'GET') return true;
    if (p.startsWith('/api/protected-zones') && r.method === 'GET') return true;
    if (p.startsWith('/api/zones') && r.method === 'GET') return true; // Rendre les ZICs/Amodiées accessibles publiquement pour la carte
    // Statuts des régions (utilisé pour coloriser la carte sans authentification)
    if (p.startsWith('/api/statuses/regions')) return true;
    // Armes (types, marques, calibres) : lecture GET seule publique pour les formulaires d'inscription
    if (p.startsWith('/api/weapons') && r.method === 'GET') return true;

    // Domaines publics, contact support public et télémétrie crashs APK/client (rate-limitée)
    if (p === '/api/domaines/public/active' && r.method === 'GET') return true;
    if (p === '/api/themes/active' && r.method === 'GET') return true;
    if ((p === '/api/themes/notification-icon' || p === '/api/v1/themes/notification-icon') && r.method === 'GET') return true;
    if ((p === '/api/public/support-contact' || p === '/api/v1/public/support-contact') && r.method === 'POST') return true;
    if (p.startsWith('/api/public/cites/') && (r.method === 'GET' || r.method === 'POST')) return true;
    if ((p === '/api/client-diagnostics/report' || p === '/api/v1/client-diagnostics/report') && r.method === 'POST') return true;

    // Routes qui ont leur propre middleware d'authentification - les laisser passer
    if (p.startsWith('/api/hunters/')) return true;
    if (p.startsWith('/api/permits/')) return true;
    if (p.startsWith('/api/guides/')) return true;
    if (p.startsWith('/api/guide-hunter-associations/')) return true;
    if (p.startsWith('/api/declaration-especes/')) return true;
    if (p.startsWith('/api/users/')) return true;
    if (p.startsWith('/api/messages/')) return true;
    if (p.startsWith('/api/alerts/')) return true;
    if (p.startsWith('/api/history/')) return true;
    // Nouvelles activités de chasse (router dédié avec isAuthenticated)
    if (p.startsWith('/api/hunting-activities/')) return true;
    if (p.startsWith('/api/stats/')) return true;
    if (p.startsWith('/api/permit-requests/')) return true;
    if (p.startsWith('/api/settings/')) return true;
    // Autoriser toutes les routes taxes, avec ou sans slash final
    if (p.startsWith('/api/taxes')) return true;
    if (p.startsWith('/api/species/')) return true;
    if (p.startsWith('/api/regional/')) return true;
    if (p.startsWith('/api/attachments/')) return true;
    if (p.startsWith('/api/infractions/')) return true;
    if (p.startsWith('/api/roles-metier')) return true;
    if (p.startsWith('/api/agent-grades')) return true;
    if (p.startsWith('/api/agents')) return true;
    if (p.startsWith('/api/cites')) return true;
    if (p === '/api/partner/v1' || p.startsWith('/api/partner/v1/')) return true;
    // Endpoint release builds protégé par X-Deploy-Token ou JWT SuperAdmin dans adminBuildsRouter
    if (p === '/api/admin/builds' && r.method === 'POST') return true;

    return false;
  };

  // Fallback JWT global: si aucun user en session, essayer de décoder un Bearer token
  if (!req.session?.user && !req.user) {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const JWT_SECRET = getJwtSecret();
      try {
        const decoded: any = jwt.verify(token, JWT_SECRET);
        (req as any).user = decoded;
        (req as any).__jwtAuth = true;
      } catch (e: any) {
        // Token invalide: ignorer, on laissera la règle suivante gérer le 401
        recordInvalidJwt(req, e?.message || 'JWT verify failed');
        console.warn(`[GLOBAL AUTH] JWT verify failed for ${req.path}:`, e);
      }
    }
  }

  // Si la route est une API, n'a pas sa propre auth, et qu'il n'y a ni session utilisateur ni user issu du JWT
  if (req.path.startsWith('/api') && !isPublicOrHasOwnAuth(req) && !(req.session?.user || req.user)) {
    if (process.env.DEBUG_SESSIONS === 'true') {
      console.log(`[AUTH MIDDLEWARE] Accès non autorisé bloqué pour: ${req.method} ${req.path}`);
    }
    return res.status(401).json({ message: 'Session expirée ou non authentifiée' });
  }

  next();
});

// Middleware pour ajouter l'utilisateur à la requête s'il est connecté
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.session.user) {
    req.user = req.session.user;
  }
  next();
});

// Middleware pour logger les requêtes
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const requestId = Math.random().toString(36).substring(2, 9);

  res.on('finish', () => {
    const duration = Date.now() - start;
    const safeUrl = req.originalUrl.replace(/([?&]token=)[^&]+/gi, '$1[REDACTED]');
    log(`[${requestId}] ${req.method} ${safeUrl} - ${res.statusCode} (${duration}ms)`, 'request');
  });

  next();
});

// Middleware pour désactiver la mise en cache pour les routes API
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api')) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.set('Surrogate-Control', 'no-store');
  }
  next();
});

// Les routeurs API (/api et /api/v1) sont montés de façon unifiée dans registerRoutes(app)
// Le gestionnaire d'erreurs global est monté après toutes les routes dans startServer().

// Fonction pour démarrer le serveur
const startServer = async (): Promise<HttpServer> => {
  try {
    // Vérifier la connexion à la base de données
    try {
      // Vérifier la connexion en effectuant une requête simple
      await db.execute(sql.raw('SELECT 1'));
      log('✅ Connecté à la base de données', 'database');

      // ── Script d'auto-guérison : synchronisation users <-> agents ──────────
      // S'exécute en arrière-plan sans bloquer le démarrage du serveur
      setImmediate(async () => {
        try {
          log('🔄 [sync] Démarrage de la vérification de cohérence users/agents...', 'database');
          const agentRoles = ['agent', 'sub-agent'];

          // Récupérer tous les utilisateurs ayant un rôle d'agent ou sub-agent
          const allAgentUsers = await db
            .select()
            .from(usersTable)
            .where(or(eq(usersTable.role as any, 'agent'), eq(usersTable.role as any, 'sub-agent')));

          log(`🔄 [sync] ${allAgentUsers.length} utilisateurs agents trouvés en base.`, 'database');

          let created = 0;
          let already = 0;
          let errors = 0;

          for (const user of allAgentUsers) {
            try {
              // Vérifier si un profil agent existe déjà pour cet userId
              const existing = await db
                .select()
                .from(agentsTable)
                .where(eq(agentsTable.userId as any, user.id))
                .limit(1);

              if (existing.length === 0) {
                // Créer le profil agent manquant
                const matriculeSol = String(user.matricule || user.username || `SOL_${user.id}`).trim();
                await db.insert(agentsTable).values({
                  userId: user.id,
                  matriculeSol: matriculeSol,
                  nom: user.lastName || null,
                  prenom: user.firstName || null,
                  contact: {
                    telephone: user.phone || null,
                    email: user.email || null,
                  },
                } as any).onConflictDoNothing();
                created++;
                log(`✅ [sync] Profil agent créé pour utilisateur ID=${user.id} (${user.username})`, 'database');
              } else {
                already++;
              }
            } catch (userErr) {
              errors++;
              log(`⚠️ [sync] Impossible de traiter l'utilisateur ID=${user.id}: ${String(userErr)}`, 'database');
            }
          }

          log(`✅ [sync] Synchronisation terminée : ${created} profil(s) créé(s), ${already} déjà synchronisé(s), ${errors} erreur(s).`, 'database');
        } catch (syncErr) {
          log(`⚠️ [sync] Erreur lors de la synchronisation users/agents: ${String(syncErr)}`, 'database');
        }
      });
      // ── Fin script d'auto-guérison ──────────────────────────────────────────

    } catch (error) {
      log('❌ Erreur de connexion à la base de données:', 'database');
      console.error(error);
      process.exit(1);
    }

    // Seed d'un compte admin dédié au module Reboisement en développement
    try {
      if (process.env.SEED_REFOREST_ADMIN === 'true' || process.env.NODE_ENV !== 'production') {
        const existing = await storage.getUserByUsername('reforest_admin');
        let seededUser = existing;
        if (!existing) {
          seededUser = await storage.createUser({
            username: 'reforest_admin',
            email: 'reforest_admin@example.com',
            password: 'rpassword22',
            firstName: 'Reforest',
            lastName: 'Admin',
            role: 'admin',
            serviceLocation: 'Direction Reboisement',
            region: 'national'
          } as any);
          log('👤 Compte admin Reboisement créé: reforest_admin / rpassword22', 'seed');
        } else {
          log('ℹ️ Compte admin Reboisement déjà présent (reforest_admin)', 'seed');
        }

        // S'assurer que le domaine REBOISEMENT est présent pour cet utilisateur
        try {
          const user = seededUser || (await storage.getUserByUsername('reforest_admin'));
          if (user?.id) {
            const existingDomains = await storage.getUserDomainsByUserId(user.id, { skipSuperAdminCheck: true });
            const hasReforestDomain = existingDomains.some(
              (d) => String(d.domain || '').toUpperCase() === 'REBOISEMENT'
            );
            if (!hasReforestDomain) {
              await storage.createUserDomain({ userId: user.id, domain: 'REBOISEMENT', role: 'admin', active: true } as any);
              log('🔗 Domaine REBOISEMENT lié à reforest_admin', 'seed');
            }
          }
        } catch (linkErr) {
          log('⚠️ Impossible de lier le domaine REBOISEMENT à reforest_admin (peut déjà exister)', 'seed');
        }
      }
    } catch (seedErr) {
      log('❌ Échec du seed du compte admin Reboisement', 'seed');
      console.error(seedErr);
    }

    // Créer le serveur HTTP
    const server: HttpServer = createServer(app);

    // Initialiser Socket.io (pingInterval aligné sur les standards v4 pour limiter la charge keep-alive)
    const io = new Server(server, {
      cors: corsOptions,
      pingInterval: 25000,
      pingTimeout: 20000,
    });

    // Hydrater la session Express uniquement sur handshake initial avec cookie connect.sid
    io.engine.use(onlyForSessionHandshake(sessionMiddleware));

    // Authentification obligatoire au handshake (JWT vérifié ou session Express valide)
    io.use(createSocketAuthMiddleware());

    // Stockage des sockets actifs par userId (isolation stricte anti-IDOR + plafond par utilisateur)
    const userSockets = new Map<number, string[]>();
    const socketAdapterInfo = attachSocketRedisAdapter(io, userSockets);
    bindSocketHandlers(io, userSockets);

    // Attacher io à l'app pour y accéder dans les contrôleurs
    (app as any).io = io;
    (app as any).userSockets = userSockets;
    (app as any).socketDistributed = socketAdapterInfo.enabled;

    // Initialiser le service de notification
    const { NotificationService } = await import('./services/notification.service.js');
    const notificationService = new NotificationService(app);
    (app as any).notificationService = notificationService;

    migrateLegacyUploadsToCanonical();
    await ensureAttachmentBlobsTable();
    await ensureUsersActiveSessionColumn();
    try {
      const { loadPersistedSessionPolicy } = await import('./lib/sessionHealth.js');
      await loadPersistedSessionPolicy();
    } catch {}
    logAttachmentStorageStatus();
    const uploadsDir = getUploadsDir();
    log(`Dossier uploads (pièces jointes): ${uploadsDir}`, 'static');

    // Exposer /uploads/* de façon strictement confinée (sans paramètre ?mime= contrôlé par le client)
    const resolvedUploadsDir = path.resolve(uploadsDir);
    const uploadsPrefix = resolvedUploadsDir.endsWith(path.sep) ? resolvedUploadsDir : `${resolvedUploadsDir}${path.sep}`;
    const DANGEROUS_INLINE_EXTS = new Set(['.html', '.htm', '.svg', '.js', '.mjs', '.xml', '.xhtml']);
    app.get('/uploads/*', (req: Request, res: Response) => {
      let decodedRel = '';
      try {
        decodedRel = decodeURIComponent(req.path.replace(/^\/uploads\//, ''));
      } catch {
        return res.status(400).json({ error: 'Chemin de fichier invalide' });
      }
      const rel = decodedRel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel.includes('\0') || rel.includes('..') || rel.split('/').some((seg) => seg.startsWith('.'))) {
        return res.status(400).json({ error: 'Chemin de fichier invalide' });
      }
      const filePath = path.resolve(resolvedUploadsDir, rel);
      if (!filePath.startsWith(uploadsPrefix)) {
        return res.status(403).json({ error: 'Accès fichier interdit' });
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const ext = path.extname(filePath).toLowerCase();
        if (DANGEROUS_INLINE_EXTS.has(ext)) {
          res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath).replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
        }
        return res.sendFile(filePath);
      }
      return res.status(404).json({ error: 'Fichier non trouvé' });
    });

    // Enregistrer les routes API
    registerRoutes(app);

    // Manifeste PWA dynamique (nom et icône des notifications système pilotés par SuperAdmin -> Thème)
    app.get('/manifest.json', async (req: Request, res: Response) => {
      const { getDynamicManifest } = await import('./controllers/themes.controller.js');
      return getDynamicManifest(req, res);
    });

    // Instancier express.static UNE SEULE FOIS au démarrage (évite une recréation par requête)
    const staticClientDir = process.env.NODE_ENV === 'production'
      ? path.join(process.cwd(), 'client', 'dist')
      : path.join(process.cwd(), 'client');
    const staticClientMiddleware = express.static(staticClientDir);

    // Servir les fichiers statiques du client uniquement pour les routes non-API
    app.use((req, res, next) => {
      if (!req.path.startsWith('/api')) {
        staticClientMiddleware(req, res, next);
      } else {
        next();
      }
    });

    // Route catch-all pour le client (seulement si le fichier n'existe pas)
    app.get('*', (req: Request, res: Response, next: any) => {
      // Vérifier si le fichier statique existe
      const clientDir = process.env.NODE_ENV === 'production'
        ? path.join(process.cwd(), 'client', 'dist')
        : path.join(process.cwd(), 'client');

      let fileExists = false;

      // Vérifier dans uploads
      if (req.path.startsWith('/uploads/')) {
        const filePath = path.join(uploadsDir, req.path.replace('/uploads/', ''));
        fileExists = fs.existsSync(filePath);
      }

      if (!fileExists && !req.path.startsWith('/api')) {
        res.sendFile(path.join(clientDir, 'index.html'));
      } else if (!fileExists) {
        next();
      }
    });

    // Handler 404 JSON propre pour toute route /api/* inconnue (évite de renvoyer du HTML brut)
    app.use('/api', (_req: Request, res: Response) => {
      res.status(404).json({ message: 'Ressource API introuvable.' });
    });

    // Gestionnaire global d'erreurs Express (jamais de stack trace exposée en production)
    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = Number(err?.status || err?.statusCode) || 500;
      const isProduction = process.env.NODE_ENV === 'production';
      if (status >= 500) {
        console.error('[GLOBAL ERROR HANDLER]', err);
      }
      res.status(status).json({
        message: isProduction && status >= 500
          ? 'Une erreur interne du serveur est survenue.'
          : (err?.message || 'Erreur lors du traitement de la requête.'),
      });
    });

    // Démarrer le serveur sur le port 3000
    const PORT = parseInt(process.env.PORT || '3000', 10);
    const HOST = process.env.HOST || '0.0.0.0'; // Écouter sur toutes les interfaces

    // En développement uniquement (inactif en production), libérer le port s'il est occupé par une ancienne instance
    await ensurePortAvailable(PORT, HOST);

    // Gérer proprement les erreurs de démarrage du serveur HTTP (ex: EADDRINUSE en prod)
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        log(`❌ Le port ${PORT} est déjà utilisé sur ${HOST}. Arrêtez l'autre instance ou changez PORT.`, 'server');
      } else if (err.code === 'EACCES') {
        log(`❌ Permission refusée pour écouter sur ${HOST}:${PORT}.`, 'server');
      } else {
        log(`❌ Erreur du serveur HTTP: ${err.message}`, 'server');
      }
      process.exit(1);
    });

    server.listen(PORT, HOST, () => {
      log(`🚀 Serveur démarré sur http://localhost:${PORT}`, 'server');
      log(`🌐 Accessible via réseau sur http://${HOST}:${PORT}`, 'server');
      log(`🌍 Environnement: ${process.env.NODE_ENV || 'development'}`, 'server');
      startSecurityMonitorTimers();
      startVpsSnapshotScheduler();
      initTtlCachePubSub();
      import('./lib/adminDivisionsService.js')
        .then((m) => m.warmAdminDivisionsCache())
        .catch(() => {});

      // Démarrer le cron job pour l'auto-validation des déclarations (verrou distribué Redis anti-doublon)
      // Exécuter toutes les 30 minutes (désactivable sur instances secondaires via ENABLE_CRON=false)
      if (process.env.ENABLE_CRON !== 'false') {
        cron.schedule('*/30 * * * *', async () => {
          const lock = await acquireDistributedLock('cron:maintenance-30m', 120_000);
          if (!lock.acquired) {
            log('⏭️ [cron] Cycle déjà pris en charge par une autre instance API', 'cron');
            return;
          }
          log('⏰ Exécution de l\'auto-validation des déclarations...', 'cron');
          try {
            const { autoApproveExpiredGuideDeclarations } = await import('./lib/declarationValidationSettings.js');
            const autoApproved = await autoApproveExpiredGuideDeclarations(app);
            if (autoApproved > 0) {
              log(`✅ [declarations] ${autoApproved} déclaration(s) de guide validée(s) automatiquement`, 'cron');
            }
          } catch (error) {
            log('❌ Erreur lors de l\'auto-validation:', 'cron');
            console.error(error);
          }
          try {
            // Purge des journaux d'accès API partenaires selon auditRetentionDays + jetons OTP expirés (>7j)
            const { getPartnerSecurityPolicy } = await import('./lib/partnerApiControl.js');
            const partnerPolicy = await getPartnerSecurityPolicy();
            const retentionDays = Math.max(7, Math.min(730, Number(partnerPolicy.auditRetentionDays || 90)));
            await db.execute(
              sql`DELETE FROM api_partner_access_logs WHERE created_at < NOW() - (${retentionDays} * INTERVAL '1 day')`
            ).catch(() => {});
            await db.execute(
              sql`DELETE FROM password_reset_tokens WHERE expires_at < NOW() - INTERVAL '7 days'`
            ).catch(() => {});
            await db.execute(
              sql`DELETE FROM email_change_tokens WHERE expires_at < NOW() - INTERVAL '7 days'`
            ).catch(() => {});
          } catch {
            // best-effort retention maintenance
          }
          try {
            const { PgIdempotencyStore } = await import('./routes/middlewares/idempotency.middleware.js');
            const purged = await new PgIdempotencyStore().purgeAllExpired();
            if (purged > 0) {
              log(`🧹 [idempotency] ${purged} clé(s) expirée(s) (>72h) purgée(s)`, 'cron');
            }
          } catch (purgeErr) {
            log('⚠️ [idempotency] Échec purge des clés expirées', 'cron');
          }
          try {
            const {
              expireInactiveActiveSessions,
              purgeStaleInactiveActiveSessions,
              maybeCaptureAutoCampaignSnapshots,
            } = await import('./lib/sessionHealth.js');
            const expiredSessions = await expireInactiveActiveSessions();
            if (expiredSessions > 0) {
              log(`🔒 [sessions] ${expiredSessions} session(s) active(s) expirée(s) par inactivité`, 'cron');
            }
            const purgedSessions = await purgeStaleInactiveActiveSessions();
            if (purgedSessions > 0) {
              log(`🧹 [sessions] ${purgedSessions} session(s) inactive(s) (>30j) purgée(s)`, 'cron');
            }
            const autoSummary = await maybeCaptureAutoCampaignSnapshots();
            if (autoSummary.beforeCampaignIds.length > 0) {
              log(
                `📸 [campaign-health] Instantané auto "before" enregistré (campagne(s): ${autoSummary.beforeCampaignIds.join(', ')})`,
                'cron'
              );
            }
            if (autoSummary.afterCampaignIds.length > 0) {
              log(
                `📸 [campaign-health] Instantané auto "after" enregistré (campagne(s): ${autoSummary.afterCampaignIds.join(', ')})`,
                'cron'
              );
            }
          } catch {
            log('⚠️ [sessions] Échec maintenance sessions/instantané campagne', 'cron');
          } finally {
            await lock.release();
          }
        });

        log('⏰ Cron job d\'auto-validation configuré (toutes les 30 minutes, verrou distribué actif)', 'cron');
      } else {
        log('ℹ️ Cron job désactivé sur cette instance (ENABLE_CRON=false)', 'cron');
      }
    });

    // Gestion propre de l'arrêt du serveur
    const shutdown = async () => {
      log('\n🛑 Arrêt du serveur en cours...', 'server');

      // Fermer le serveur
      server.close(async () => {
        log('✅ Serveur arrêté', 'server');

        // Fermer proprement les files BullMQ, Pub/Sub cache, Redis et la base de données
        try {
          await closeBackgroundQueues();
          await closeTtlCachePubSub();
          await closeRedisConnections();
          if (typeof (storage as any).shutdown === 'function') {
            await (storage as any).shutdown();
          }
          await sqlClient.end({ timeout: 5 });
          log('✅ Déconnecté de Redis et de la base de données', 'database');
        } catch (error) {
          log('❌ Erreur lors de la déconnexion de la base de données:', 'database');
          console.error(error);
        }

        process.exit(0);
      });

      // Forcer l'arrêt après 5 secondes
      setTimeout(() => {
        log('❌ Forçage de l\'arrêt du serveur...', 'server');
        process.exit(1);
      }, 5000);
    };

    // Gérer les signaux d'arrêt
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);

    return server;
  } catch (error) {
    log('❌ Erreur lors du démarrage du serveur:', 'server');
    console.error(error);
    process.exit(1);
    throw error; // Pour satisfaire le type de retour
  }
};

// Démarrer le serveur
startServer().catch((error: Error) => {
  console.error('Erreur critique lors du démarrage du serveur:', error);
  process.exit(1);
});

// Gestion des erreurs non capturées
process.on('uncaughtException', (error: Error) => {
  log(`🚨 Erreur non capturée: ${error.message}`, 'uncaught');
  console.error(error.stack);
  recordUnhandledServerException('uncaughtException', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason: any, promise) => {
  log(`🚨 Rejet de promesse non géré: ${reason}`, 'unhandled');
  console.error('Promesse rejetée:', promise);
  recordUnhandledServerException('unhandledRejection', reason);
});
