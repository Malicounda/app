import http from 'k6/http';
import { check, group, sleep } from 'k6';
import {
  BASE_URL,
  API_PREFIX,
  assertNonProductionTarget,
  buildRampingStages,
  buildStandardThresholds,
} from './lib/config.js';
import { loadTestUsers, authenticateUser, authHeaders, vuClientIp } from './lib/auth.js';

/**
 * SCÉNARIO G - Trafic mixte réaliste SYSCoDi (Web + EF Alerte + SN Chasse)
 * Paramètres de charge exacts :
 *   - Pause (think time) : sleep(2 + Math.random() * 2) => moyenne 3,0 s / itération
 *   - Volume par itération : ~3,2 requêtes HTTP en moyenne (http.batch par écran)
 *   - Débit théorique : ~1,0 req/s par VU (50 VUs ≈ 50 RPS, 100 VUs ≈ 100 RPS, 300 VUs ≈ 300 RPS)
 *   - Sessions actives : 1 compte distinct par VU jusqu'à 300 VUs (synth_user_0011..0310)
 *   - Logins bcrypt réels : itérations 0 et 40 (~2 logins/VU/palier <= 10 sur 5 paliers < 20/15m authLimiter)
 *   - Répartition métier :
 *       40 % Permis / chasseurs / catégories (?limit=50)
 *       30 % Alertes reçues (?limit=50) & messagerie (inbox/sent)
 *       15 % Géospatial PostGIS (/eco-zones, /zones, /statuses/regions)
 *       15 % Session & badges (/auth/me, /auth/heartbeat, /alerts/unread-count, /messages/unread-count)
 *
 * Chaque VU porte sa propre IP simulée (10.250.X.Y via X-Forwarded-For) : les rate limiters
 * réels de production (authLimiter 20/15m/IP et apiLimiter 300/min/IP) restent 100 % actifs.
 */

assertNonProductionTarget();

function safeJson(r) {
  try {
    return r.json();
  } catch {
    return null;
  }
}

function isValidJwt(token) {
  return typeof token === 'string' && token.split('.').length === 3 && token.length > 20;
}

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    'http_req_duration{group_type:metier}': ['p(50)<150', 'p(95)<500', 'p(99)<1200'],
    'http_req_duration{group_type:postgis}': ['p(95)<700'],
    'http_req_duration{group_type:auth_login}': ['p(95)<800'],
    'http_req_failed': [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '30s' }],
  }),
};

export function setup() {
  const accounts = loadTestUsers();
  const sessions = [];
  for (let i = 0; i < accounts.length; i++) {
    // IP distincte par compte en setup (slot 2000+i) pour respecter authLimiter 20/15m/IP
    const auth = authenticateUser(accounts[i], 2000 + i + 1);
    if (auth.ok) {
      sessions.push({ ...auth, account: accounts[i] });
    }
  }
  if (sessions.length === 0) {
    throw new Error('Aucun compte synthétique authentifié dans setup().');
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(__VU - 1) % data.sessions.length];
  const uid = session.user?.id;
  const domain = String(session.domain || 'CHASSE').toUpperCase();
  const headers = authHeaders(session.token, domain, {}, __VU);
  const publicHeaders = { Accept: 'application/json', 'X-Forwarded-For': vuClientIp(__VU) };

  // Login réel bcrypt réaliste : itérations 0 et 40 (<= 2 logins/VU/palier => < 20/15m authLimiter)
  if (__ITER === 0 || __ITER === 40) {
    group('auth_login_bcrypt', () => {
      const rLogin = http.post(
        `${BASE_URL}${API_PREFIX}/auth/login`,
        JSON.stringify({
          identifier: session.account.identifier,
          password: session.account.password,
          domain,
        }),
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Domain': domain,
            'X-Forwarded-For': vuClientIp(__VU),
          },
          tags: { group_type: 'auth_login', endpoint: 'auth_login' },
        }
      );
      check(rLogin, {
        'login 200': (r) => r.status === 200,
        'login JSON + JWT valide': (r) => {
          const b = safeJson(r);
          return Boolean(b && isValidJwt(b.token));
        },
        'login user coherent': (r) => {
          const b = safeJson(r);
          return Boolean(
            b &&
              b.user &&
              b.user.id === uid &&
              b.user.username === session.account.identifier
          );
        },
      });
    });
  }

  const roll = Math.random();

  if (roll < 0.40) {
    group('metier_permis_chasseurs', () => {
      const batch = http.batch([
        ['GET', `${BASE_URL}${API_PREFIX}/permits?limit=50&offset=0`, null, { headers: authHeaders(session.token, 'CHASSE', {}, __VU), tags: { group_type: 'metier', endpoint: 'permits_list' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/hunters?limit=50&offset=0`, null, { headers: authHeaders(session.token, 'CHASSE', {}, __VU), tags: { group_type: 'metier', endpoint: 'hunters_list' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/permit-categories?activeOnly=true`, null, { headers: authHeaders(session.token, 'CHASSE', {}, __VU), tags: { group_type: 'metier', endpoint: 'permit_categories' } }],
      ]);
      check(batch[0], {
        'permits 200': (r) => r.status === 200,
        'permits JSON tableau valide': (r) => {
          const b = safeJson(r);
          return Array.isArray(b) && (b.length === 0 || (typeof b[0].id === 'number' && typeof b[0].permitNumber === 'string'));
        },
      });
      check(batch[1], {
        'hunters 200': (r) => r.status === 200,
        'hunters JSON tableau valide': (r) => {
          const b = safeJson(r);
          return Array.isArray(b) && (b.length === 0 || (typeof b[0].id === 'number' && typeof b[0].idNumber === 'string'));
        },
      });
      check(batch[2], {
        'categories 200': (r) => r.status === 200,
        'categories non vide + champs requis': (r) => {
          const b = safeJson(r);
          return Array.isArray(b) && b.length > 0 && typeof b[0].id === 'number' && typeof b[0].key === 'string' && b[0].isActive === true;
        },
      });
    });
  } else if (roll < 0.70) {
    group('alertes_et_messagerie', () => {
      const alerteHeaders = authHeaders(session.token, 'ALERTE', {}, __VU);
      // Chaque compte synth_user_0011..0310 possède CHASSE (domaine_id=1) et ALERTE (domaine_id=4) dans scodi_bench
      const domaineId = domain === 'ALERTE' ? 4 : 1;
      const reqs = [
        ['GET', `${BASE_URL}${API_PREFIX}/messages/inbox?limit=50&offset=0&domaineId=${domaineId}`, null, { headers, tags: { group_type: 'metier', endpoint: 'messages_inbox' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/messages/sent?limit=50&offset=0&domaineId=${domaineId}`, null, { headers, tags: { group_type: 'metier', endpoint: 'messages_sent' } }],
      ];
      if (uid) {
        reqs.push([
          'GET',
          `${BASE_URL}${API_PREFIX}/alerts/received/${uid}?limit=50&offset=0`,
          null,
          { headers: alerteHeaders, tags: { group_type: 'metier', endpoint: 'alerts_received_paginated' } },
        ]);
      }
      const res = http.batch(reqs);
      check(res[0], {
        'messages inbox 200': (r) => r.status === 200,
        'messages inbox structure valide': (r) => {
          const b = safeJson(r);
          return Array.isArray(b) && (b.length === 0 || (typeof b[0].id === 'number' && typeof b[0].content === 'string'));
        },
      });
      check(res[1], {
        'messages sent 200': (r) => r.status === 200,
        'messages sent structure + sender coherent': (r) => {
          const b = safeJson(r);
          return Array.isArray(b) && (b.length === 0 || (typeof b[0].id === 'number' && Number(b[0].senderId) === uid));
        },
      });
      if (res[2]) {
        check(res[2], {
          'alerts received 200': (r) => r.status === 200,
          'alerts received structure + user_id coherent': (r) => {
            const b = safeJson(r);
            return Array.isArray(b) && (b.length === 0 || (typeof b[0].id === 'number' && Number(b[0].user_id) === uid));
          },
        });
      }
    });
  } else if (roll < 0.85) {
    group('geospatial_postgis', () => {
      const res = http.batch([
        ['GET', `${BASE_URL}${API_PREFIX}/eco-zones`, null, { headers, tags: { group_type: 'postgis', endpoint: 'eco_zones' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/zones`, null, { headers, tags: { group_type: 'postgis', endpoint: 'zones' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/statuses/regions`, null, { headers, tags: { group_type: 'postgis', endpoint: 'statuses_regions' } }],
      ]);
      check(res[0], {
        'eco-zones 200': (r) => r.status === 200,
        'eco-zones GeoJSON non vide + geometrie valide': (r) => {
          const b = safeJson(r);
          if (!b || b.type !== 'FeatureCollection' || !Array.isArray(b.features) || b.features.length === 0) return false;
          const f0 = b.features[0];
          return Boolean(
            f0 &&
              f0.type === 'Feature' &&
              f0.geometry &&
              Array.isArray(f0.geometry.coordinates) &&
              typeof f0.properties?.id === 'number' &&
              typeof f0.properties?.nom === 'string' &&
              f0.properties.nom.length > 0
          );
        },
      });
      check(res[1], {
        'zones 200': (r) => r.status === 200,
        'zones GeoJSON non vide + geometrie valide': (r) => {
          const b = safeJson(r);
          if (!b || b.type !== 'FeatureCollection' || !Array.isArray(b.features) || b.features.length === 0) return false;
          const f0 = b.features[0];
          return Boolean(
            f0 &&
              f0.type === 'Feature' &&
              f0.geometry &&
              Array.isArray(f0.geometry.coordinates) &&
              typeof f0.properties?.id === 'number' &&
              typeof f0.properties?.name === 'string' &&
              f0.properties?.source_table === 'zones'
          );
        },
      });
      check(res[2], {
        'statuses regions 200': (r) => r.status === 200,
        'statuses regions carte non vide + schema valide': (r) => {
          const b = safeJson(r);
          if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
          const keys = Object.keys(b);
          if (keys.length === 0) return false;
          const first = b[keys[0]];
          return Boolean(
            first &&
              ['open', 'partial', 'closed', 'unknown'].includes(first.status) &&
              typeof first.color === 'string'
          );
        },
      });
    });
  } else {
    group('session_et_badges', () => {
      const res = http.batch([
        ['GET', `${BASE_URL}${API_PREFIX}/auth/me`, null, { headers, tags: { group_type: 'metier', endpoint: 'auth_me' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/auth/heartbeat`, null, { headers, tags: { group_type: 'metier', endpoint: 'auth_heartbeat' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/alerts/unread-count`, null, { headers, tags: { group_type: 'metier', endpoint: 'alerts_unread' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/messages/unread-count`, null, { headers, tags: { group_type: 'metier', endpoint: 'messages_unread' } }],
      ]);
      check(res[0], {
        'auth/me 200': (r) => r.status === 200,
        'auth/me identite coherente': (r) => {
          const b = safeJson(r);
          return Boolean(b && b.id === uid && b.username === session.account.identifier && typeof b.role === 'string');
        },
      });
      check(res[1], {
        'heartbeat 200': (r) => r.status === 200,
        'heartbeat active=true + expiresAt valide': (r) => {
          const b = safeJson(r);
          return Boolean(b && b.active === true && typeof b.expiresAt === 'number' && b.expiresAt > 0);
        },
      });
      check(res[2], {
        'alerts unread 200': (r) => r.status === 200,
        'alerts unread count entier >= 0': (r) => {
          const b = safeJson(r);
          return Boolean(b && typeof b.count === 'number' && b.count >= 0);
        },
      });
      check(res[3], {
        'messages unread 200': (r) => r.status === 200,
        'messages unread compteurs coherents': (r) => {
          const b = safeJson(r);
          return Boolean(
            b &&
              typeof b.individual === 'number' &&
              typeof b.group === 'number' &&
              typeof b.total === 'number' &&
              b.total === b.individual + b.group
          );
        },
      });
    });
  }

  // Pause moyenne 3,0 s -> ~1,0 req/s par VU (3,2 requêtes/itération en moyenne)
  sleep(2 + Math.random() * 2);
}
