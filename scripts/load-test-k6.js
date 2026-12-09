/**
 * SCODI Scale 5000+ - Script de montée en charge k6 par paliers
 * Paliers conformes au plan de validation :
 *   100 -> 500 -> 1 000 -> pic 2 500 -> cible 5 000 utilisateurs virtuels
 *
 * Usage (en staging ou fenêtre isolée - NE PAS lancer sur prod sans autorisation) :
 *   k6 run -e BASE_URL=https://staging.scodi.sn -e MAX_VUS=1000 scripts/load-test-k6.js
 *   k6 run -e BASE_URL=https://staging.scodi.sn -e MAX_VUS=5000 -e AUTH_TOKEN=... scripts/load-test-k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const MAX_VUS = Number(__ENV.MAX_VUS || 1000);
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';

const server5xxRate = new Rate('scodi_5xx_rate');
const healthLatency = new Trend('scodi_health_latency_ms');
const apiReadLatency = new Trend('scodi_api_read_latency_ms');

function buildStages(maxVus) {
  if (maxVus <= 100) {
    return [
      { duration: '20s', target: 100 },
      { duration: '40s', target: 100 },
      { duration: '15s', target: 0 },
    ];
  }
  if (maxVus <= 1000) {
    return [
      { duration: '30s', target: 100 },
      { duration: '45s', target: 500 },
      { duration: '60s', target: 1000 },
      { duration: '60s', target: 1000 },
      { duration: '20s', target: 0 },
    ];
  }
  return [
    { duration: '30s', target: 100 },
    { duration: '45s', target: 500 },
    { duration: '60s', target: 1000 },
    { duration: '90s', target: 2500 },
    { duration: '120s', target: maxVus },
    { duration: '120s', target: maxVus },
    { duration: '30s', target: 0 },
  ];
}

export const options = {
  stages: buildStages(MAX_VUS),
  thresholds: {
    http_req_duration: ['p(95)<500', 'p(99)<1500'],
    scodi_5xx_rate: ['rate<0.005'], // < 0.5% d'erreurs 5xx
  },
};

export default function () {
  const headers = AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {};

  // 1. Sonde de disponibilité légère (simule heartbeat / health LB)
  const hRes = http.get(`${BASE_URL}/api/health`);
  healthLatency.add(hRes.timings.duration);
  server5xxRate.add(hRes.status >= 500);
  check(hRes, {
    'health 200': (r) => r.status === 200,
  });

  // 2. Sonde de lecture API (espèces chassables sans photos inline si authentifié)
  if (AUTH_TOKEN) {
    const spRes = http.get(`${BASE_URL}/api/settings/species/huntable?includePhotos=false`, { headers });
    apiReadLatency.add(spRes.timings.duration);
    server5xxRate.add(spRes.status >= 500);
    check(spRes, {
      'species read 200/304': (r) => r.status === 200 || r.status === 304,
    });
  } else {
    const readyRes = http.get(`${BASE_URL}/api/health/ready`);
    apiReadLatency.add(readyRes.timings.duration);
    server5xxRate.add(readyRes.status >= 500);
    check(readyRes, {
      'ready 200': (r) => r.status === 200,
    });
  }

  sleep(1);
}
