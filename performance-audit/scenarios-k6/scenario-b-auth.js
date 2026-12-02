import http from 'k6/http';
import { check, group, sleep } from 'k6';
import {
  BASE_URL,
  API_PREFIX,
  assertNonProductionTarget,
  buildRampingStages,
  buildStandardThresholds,
} from './lib/config.js';
import { loadTestUsers, authenticateUser, authHeaders } from './lib/auth.js';

/**
 * SCÉNARIO B — Utilisateurs authentifiés (parcours nominal sans écriture destructive)
 * Simule la connexion (en setup pour respecter authLimiter 20 req/15min/IP ou par VU si rate-limit adapté en préprod),
 * puis la consultation du profil, du heartbeat, des badges non-lus et la navigation entre modules autorisés.
 */

assertNonProductionTarget();

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    'http_req_duration{endpoint:auth_me}': ['p(95)<400'],
    'http_req_duration{endpoint:auth_heartbeat}': ['p(95)<300'],
    'http_req_duration{endpoint:alerts_unread}': ['p(95)<300'],
    'http_req_duration{endpoint:messages_unread}': ['p(95)<300'],
  }),
};

export function setup() {
  const accounts = loadTestUsers();
  const sessions = [];
  for (const acc of accounts) {
    const auth = authenticateUser(acc);
    if (auth.ok) sessions.push(auth);
  }
  if (sessions.length === 0) {
    throw new Error('Échec d\'authentification de tous les comptes de test dans setup().');
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(__VU - 1) % data.sessions.length];
  const headers = authHeaders(session.token, session.domain);

  group('profil_et_session', () => {
    const rMe = http.get(`${BASE_URL}${API_PREFIX}/auth/me`, {
      headers,
      tags: { endpoint: 'auth_me' },
    });
    check(rMe, { 'GET /auth/me 200': (r) => r.status === 200 });

    const rPolicies = http.get(`${BASE_URL}${API_PREFIX}/domaines/action-policies/me`, {
      headers,
      tags: { endpoint: 'domaines_action_policies_me' },
    });
    check(rPolicies, { 'GET /domaines/action-policies/me 200': (r) => r.status === 200 });

    const rHb = http.get(`${BASE_URL}${API_PREFIX}/auth/heartbeat`, {
      headers,
      tags: { endpoint: 'auth_heartbeat' },
    });
    check(rHb, { 'GET /auth/heartbeat 200': (r) => r.status === 200 });
  });

  sleep(1 + Math.random());

  group('badges_et_navigation_modules', () => {
    const responses = http.batch([
      ['GET', `${BASE_URL}${API_PREFIX}/alerts/unread-count`, null, { headers, tags: { endpoint: 'alerts_unread' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/messages/unread-count`, null, { headers, tags: { endpoint: 'messages_unread' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/messages/inbox`, null, { headers, tags: { endpoint: 'messages_inbox' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/settings/campaign`, null, { headers, tags: { endpoint: 'settings_campaign' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/species`, null, { headers, tags: { endpoint: 'species_list' } }],
    ]);

    check(responses[0], { 'alerts unread-count 200': (r) => r.status === 200 });
    check(responses[1], { 'messages unread-count 200': (r) => r.status === 200 });
    check(responses[2], { 'messages inbox 200': (r) => r.status === 200 });
    check(responses[3], { 'settings campaign 200': (r) => r.status === 200 });
    check(responses[4], { 'species list 200': (r) => r.status === 200 });
  });

  sleep(2 + Math.random() * 3);
}
