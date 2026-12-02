import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, API_PREFIX } from './config.js';

/**
 * Chargement optionnel des comptes synthétiques depuis un fichier JSON en contexte init k6
 * (TEST_USERS_FILE=/dev/shm/...json, jamais exposé dans la ligne de commande ni les logs).
 */
const USERS_FROM_FILE = __ENV.TEST_USERS_FILE
  ? JSON.parse(open(__ENV.TEST_USERS_FILE))
  : null;

/**
 * Génère une IP client RFC 1918 déterministe et distincte par VU (10.250.<hi>.<lo>).
 * Utilise le mécanisme réel Express `app.set('trust proxy', 1)` déjà actif en production :
 * - Aucun contournement ni désactivation d'authLimiter (20/15m/IP) ou d'apiLimiter (300/min/IP).
 * - Chaque utilisateur virtuel est soumis individuellement aux mêmes limites réelles qu'un
 *   utilisateur distinct en production.
 */
export function vuClientIp(slotIndex = 1) {
  const n = Math.max(1, Number(slotIndex) || 1);
  const hi = Math.floor((n - 1) / 250) % 250;
  const lo = ((n - 1) % 250) + 1;
  return `10.250.${hi}.${lo}`;
}

/**
 * Authentification de comptes de test dédiés (jamais de comptes réels de production).
 * Sources supportées :
 *   1. TEST_USERS_FILE (recommandé : fichier JSON 0600 en tmpfs)
 *   2. TEST_USERS_JSON
 *   3. TEST_USER_IDENTIFIER / TEST_USER_PASSWORD / TEST_USER_DOMAIN
 */
export function loadTestUsers() {
  if (Array.isArray(USERS_FROM_FILE) && USERS_FROM_FILE.length > 0) {
    return USERS_FROM_FILE;
  }
  if (__ENV.TEST_USERS_JSON) {
    try {
      const parsed = JSON.parse(__ENV.TEST_USERS_JSON);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (e) {
      throw new Error(`TEST_USERS_JSON invalide: ${e.message}`);
    }
  }
  if (__ENV.TEST_USER_IDENTIFIER && __ENV.TEST_USER_PASSWORD) {
    return [
      {
        identifier: __ENV.TEST_USER_IDENTIFIER,
        password: __ENV.TEST_USER_PASSWORD,
        domain: __ENV.TEST_USER_DOMAIN || 'CHASSE',
      },
    ];
  }
  throw new Error(
    'Aucun compte de test configuré. Définissez TEST_USERS_FILE, TEST_USERS_JSON ou TEST_USER_IDENTIFIER + TEST_USER_PASSWORD.'
  );
}

export function authenticateUser(account, ipSlot = 1) {
  const domain = account.domain || 'CHASSE';
  const clientIp = vuClientIp(ipSlot);
  const payload = JSON.stringify({
    identifier: account.identifier,
    password: account.password,
    domain,
  });

  const res = http.post(`${BASE_URL}${API_PREFIX}/auth/login`, payload, {
    headers: {
      'Content-Type': 'application/json',
      'X-Domain': domain,
      'X-Forwarded-For': clientIp,
    },
    tags: { endpoint: 'auth_login', domain },
  });

  const ok = check(res, {
    'login status 200': (r) => r.status === 200,
    'login returns JWT token': (r) => {
      try {
        return Boolean(r.json('token'));
      } catch {
        return false;
      }
    },
  });

  if (!ok) {
    return { ok: false, status: res.status, token: null, user: null, domain, clientIp };
  }

  const body = res.json();
  return {
    ok: true,
    status: res.status,
    token: body.token,
    user: body.user || null,
    domain,
    clientIp,
  };
}

export function authHeaders(token, domain = 'CHASSE', extra = {}, vuSlot = null) {
  const resolvedSlot = vuSlot !== null ? vuSlot : (typeof __VU === 'number' && __VU > 0 ? __VU : 1);
  return {
    Authorization: `Bearer ${token}`,
    'X-Domain': domain,
    Accept: 'application/json',
    'X-Forwarded-For': vuClientIp(resolvedSlot),
    ...extra,
  };
}
