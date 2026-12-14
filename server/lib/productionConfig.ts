export interface CorsEnvConfig {
  nodeEnv?: string;
  corsOrigin?: string;
  frontendUrl?: string;
}

export type SameSitePolicy = 'lax' | 'strict' | 'none';

const CAPACITOR_ALLOWED_ORIGINS = [
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'scodi://app',
];

const DEV_LOCAL_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function parseOriginList(raw?: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s.length > 0);
}

/**
 * Construit la liste stricte des origines CORS autorisées en production.
 * Aucune origine Render ou Cloudflare Pages n'est codée en dur.
 */
export function resolveAllowedCorsOrigins(config: CorsEnvConfig = {
  nodeEnv: process.env.NODE_ENV,
  corsOrigin: process.env.CORS_ORIGIN,
  frontendUrl: process.env.FRONTEND_URL,
}): string[] {
  const origins = new Set<string>([
    ...CAPACITOR_ALLOWED_ORIGINS,
    ...parseOriginList(config.corsOrigin),
    ...parseOriginList(config.frontendUrl),
  ]);

  if (config.nodeEnv !== 'production') {
    for (const devOrigin of DEV_LOCAL_ORIGINS) {
      origins.add(devOrigin);
    }
  }

  return Array.from(origins);
}

export function isOriginAllowedInProduction(
  origin: string | undefined,
  allowedOrigins: readonly string[]
): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  return allowedOrigins.includes(normalized);
}

/**
 * Résout la politique SameSite du cookie de session.
 * Par défaut 'lax' (architecture cible PWA + API sur la même origine OVH).
 */
export function resolveSessionCookieSameSite(
  rawSameSite: string | undefined = process.env.SESSION_COOKIE_SAMESITE,
  allowInsecure = false
): SameSitePolicy {
  const normalized = typeof rawSameSite === 'string' ? rawSameSite.trim().toLowerCase() : '';
  if (normalized === 'strict') return 'strict';
  if (normalized === 'none') {
    return allowInsecure ? 'lax' : 'none';
  }
  return 'lax';
}

/**
 * Détermine si Express doit compresser la réponse HTTP en GZIP.
 * Évite la double compression CPU côté Node.js lorsque Nginx assure déjà la compression en amont.
 * - DISABLE_APP_COMPRESSION=true  => toujours désactivé côté Node.js
 * - ENABLE_APP_COMPRESSION=true   => toujours activé côté Node.js
 * - En production derrière un reverse proxy (X-Forwarded-For / X-Forwarded-Proto présent) => délégué à Nginx
 */
export function shouldCompressInNode(
  headers: Record<string, unknown> | undefined,
  env: {
    nodeEnv?: string;
    disableAppCompression?: string;
    enableAppCompression?: string;
  } = {
    nodeEnv: process.env.NODE_ENV,
    disableAppCompression: process.env.DISABLE_APP_COMPRESSION,
    enableAppCompression: process.env.ENABLE_APP_COMPRESSION,
  }
): boolean {
  if (String(env.disableAppCompression || '').toLowerCase() === 'true') return false;
  if (String(env.enableAppCompression || '').toLowerCase() === 'true') return true;
  if (env.nodeEnv === 'production') {
    const h = headers || {};
    const behindProxy = Boolean(h['x-forwarded-for'] || h['x-forwarded-proto'] || h['x-real-ip']);
    if (behindProxy) return false;
  }
  return true;
}
