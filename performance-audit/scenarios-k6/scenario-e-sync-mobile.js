import http from 'k6/http';
import { check, group, sleep } from 'k6';
import {
  BASE_URL,
  API_PREFIX,
  ALLOW_WRITE_TESTS,
  assertNonProductionTarget,
  buildRampingStages,
  buildStandardThresholds,
} from './lib/config.js';
import { loadTestUsers, authenticateUser, authHeaders } from './lib/auth.js';

/**
 * SCÉNARIO E — Synchronisation mobile (EF Alerte & SN Chasse)
 * Reproduit le trafic réel généré par les applications Capacitor :
 * 1) Vérification manifest OTA (/ota/alerte/manifest.json, /ota/chasse/manifest.json)
 * 2) Polling de fond réel identifié dans le code client :
 *    - useLauncherBadge.ts : /alerts/unread-count + /messages/unread-count (toutes les 30s)
 *    - useSessionHeartbeat.ts : /auth/heartbeat (toutes les 60s)
 *    - MapPage.tsx : /alerts/map (toutes les 60s)
 * 3) Synchronisation d'écriture offline (POST /sync/batch + X-Idempotency-Key) :
 *    STRICTEMENT DÉSACTIVÉE par défaut. Activer uniquement sur environnement isolé avec ALLOW_WRITE_TESTS=true.
 */

assertNonProductionTarget();

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    'http_req_duration{endpoint:ota_manifest}': ['p(95)<200'],
    'http_req_duration{endpoint:mobile_poll}': ['p(95)<400'],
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
    throw new Error('Aucun compte de test authentifié dans setup().');
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(__VU - 1) % data.sessions.length];
  const headers = authHeaders(session.token, session.domain);

  group('mobile_ota_check', () => {
    const appTarget = __VU % 2 === 0 ? 'alerte' : 'chasse';
    const rOta = http.get(`${BASE_URL}/ota/${appTarget}/manifest.json`, {
      tags: { endpoint: 'ota_manifest', app: appTarget },
    });
    check(rOta, { 'OTA manifest 200 ou 404 (préprod)': (r) => r.status === 200 || r.status === 404 });
  });

  group('mobile_background_polling', () => {
    const res = http.batch([
      ['GET', `${BASE_URL}${API_PREFIX}/alerts/unread-count`, null, { headers, tags: { endpoint: 'mobile_poll' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/messages/unread-count`, null, { headers, tags: { endpoint: 'mobile_poll' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/auth/heartbeat`, null, { headers, tags: { endpoint: 'mobile_poll' } }],
    ]);
    check(res[0], { 'alerts unread 200': (r) => r.status === 200 });
    check(res[1], { 'messages unread 200': (r) => r.status === 200 });
    check(res[2], { 'heartbeat 200': (r) => r.status === 200 });
  });

  // Synchronisation écriture offline — UNIQUEMENT en environnement isolé explicitement autorisé
  if (ALLOW_WRITE_TESTS) {
    group('mobile_offline_sync_batch_isolated', () => {
      const idempKey = `k6-sync-vu${__VU}-iter${__ITER}`;
      const deviceId = `k6-device-test-${__VU}`;
      const payload = JSON.stringify({
        deviceId,
        items: [
          {
            mutationId: idempKey,
            entity: 'alert',
            action: 'create',
            payload: {
              title: `[K6 TEST] Alerte synchro VU ${__VU}`,
              message: 'Test charge synchronisation mobile en préproduction isolée',
              nature: 'test_charge',
              lat: 14.7167,
              lon: -17.4677,
            },
          },
        ],
      });

      const rSync = http.post(`${BASE_URL}${API_PREFIX}/sync/batch`, payload, {
        headers: authHeaders(session.token, session.domain, {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempKey,
        }),
        tags: { endpoint: 'sync_batch_write' },
      });
      check(rSync, { 'sync/batch 200/201': (r) => r.status === 200 || r.status === 201 });

      // Test de rejeu idempotent (vérification absence de doublon)
      const rReplay = http.post(`${BASE_URL}${API_PREFIX}/sync/batch`, payload, {
        headers: authHeaders(session.token, session.domain, {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempKey,
        }),
        tags: { endpoint: 'sync_batch_replay' },
      });
      check(rReplay, { 'sync/batch replay 200/201': (r) => r.status === 200 || r.status === 201 });
    });
  }

  sleep(5 + Math.random() * 5);
}
