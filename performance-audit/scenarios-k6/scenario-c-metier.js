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
 * SCÉNARIO C — Consultation métier (lecture seule sur modules réels)
 * - Alertes : /alerts/received/:userId, /alerts/sent/:userId, /alerts/unread-count
 * - Chasse & permis : /permits/hunter/my-permits (ou /permits), /permit-categories, /hunters/me, /hunting-activities, /taxes
 * - Infractions (si domaine autorisé) : /infractions/codes, /infractions/infractions, /infractions/stats
 * - Reboisement & pépinières (si domaine REBOISEMENT autorisé) : /reboisement/reports, /reboisement/species-catalog, /reboisement/nursery-types
 * - Produits forestiers : page vitrine /produits-forestiers (module API en cours de développement — aucun endpoint API dédié existant)
 */

assertNonProductionTarget();

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    'http_req_duration{module:alertes}': ['p(95)<500'],
    'http_req_duration{module:chasse}': ['p(95)<700'],
    'http_req_duration{module:reboisement}': ['p(95)<600'],
  }),
};

export function setup() {
  const accounts = loadTestUsers();
  const sessions = [];
  for (let i = 0; i < accounts.length; i++) {
    const auth = authenticateUser(accounts[i], 2000 + i + 1);
    if (auth.ok) sessions.push(auth);
  }
  if (sessions.length === 0) {
    throw new Error('Aucun compte de test authentifié dans setup().');
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(__VU - 1) % data.sessions.length];
  const uid = session.user?.id;
  const domain = String(session.domain || 'CHASSE').toUpperCase();
  const headers = authHeaders(session.token, domain);

  group('consultation_alertes', () => {
    const rUnread = http.get(`${BASE_URL}${API_PREFIX}/alerts/unread-count`, {
      headers,
      tags: { module: 'alertes', endpoint: 'alerts_unread' },
    });
    check(rUnread, { 'alerts unread 200': (r) => r.status === 200 });

    if (uid) {
      const rRec = http.get(`${BASE_URL}${API_PREFIX}/alerts/received/${uid}`, {
        headers,
        tags: { module: 'alertes', endpoint: 'alerts_received' },
      });
      check(rRec, { 'alerts received 200': (r) => r.status === 200 });
    }
  });

  sleep(1);

  group('consultation_produits_forestiers', () => {
    // Module Produits Forestiers : actuellement vitrine en développement (aucun endpoint backend dédié)
    const rPf = http.get(`${BASE_URL}/produits-forestiers`, {
      tags: { module: 'produits_forestiers', endpoint: 'page_produits_forestiers' },
    });
    check(rPf, { 'page produits-forestiers 200': (r) => r.status === 200 });
  });

  if (domain === 'CHASSE') {
    group('consultation_chasse_permis', () => {
      const batchRes = http.batch([
        ['GET', `${BASE_URL}${API_PREFIX}/permit-categories?activeOnly=true`, null, { headers, tags: { module: 'chasse', endpoint: 'permit_categories' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/hunting-activities`, null, { headers, tags: { module: 'chasse', endpoint: 'hunting_activities' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/hunting-reports`, null, { headers, tags: { module: 'chasse', endpoint: 'hunting_reports' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/taxes`, null, { headers, tags: { module: 'chasse', endpoint: 'taxes_list' } }],
      ]);
      check(batchRes[0], { 'permit-categories 200': (r) => r.status === 200 });
      check(batchRes[1], { 'hunting-activities 200': (r) => r.status === 200 });
      check(batchRes[2], { 'hunting-reports 200': (r) => r.status === 200 });
      check(batchRes[3], { 'taxes 200': (r) => r.status === 200 });
    });
  } else if (domain === 'REBOISEMENT') {
    group('consultation_reboisement', () => {
      const batchRes = http.batch([
        ['GET', `${BASE_URL}${API_PREFIX}/reboisement/reports`, null, { headers, tags: { module: 'reboisement', endpoint: 'reboisement_reports' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/reboisement/species-catalog`, null, { headers, tags: { module: 'reboisement', endpoint: 'reboisement_species' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/reboisement/nursery-types`, null, { headers, tags: { module: 'reboisement', endpoint: 'reboisement_nursery_types' } }],
        ['GET', `${BASE_URL}${API_PREFIX}/reboisement/localites`, null, { headers, tags: { module: 'reboisement', endpoint: 'reboisement_localites' } }],
      ]);
      check(batchRes[0], { 'reboisement reports 200': (r) => r.status === 200 });
      check(batchRes[1], { 'reboisement species 200': (r) => r.status === 200 });
      check(batchRes[2], { 'reboisement nursery-types 200': (r) => r.status === 200 });
      check(batchRes[3], { 'reboisement localites 200': (r) => r.status === 200 });
    });
  }

  sleep(2 + Math.random() * 2);
}
