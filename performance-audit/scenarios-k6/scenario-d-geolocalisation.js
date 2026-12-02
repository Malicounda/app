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
 * SCÉNARIO D — Géolocalisation & Requêtes PostGIS
 * Évalue les routes cartographiques / SIG réelles de SYSCoDi :
 * - GET /zones (GeoJSON PostGIS + ST_Area/ST_Perimeter/ST_SimplifyPreserveTopology)
 * - GET /protected-zones (GeoJSON PostGIS + LEFT JOIN LATERAL regions/departements + bbox)
 * - GET /regions & GET /departements (ST_AsGeoJSON(ST_Transform(...)))
 * - GET /statuses/regions & GET /statuses/departements
 * - GET /alerts/map (alertes géolocalisées)
 * - GET /regions/detect-from-point & GET /departements/detect-from-point (point-in-polygon Sénégal)
 */

assertNonProductionTarget();

// Coordonnées représentatives du Sénégal (Dakar, Thiès, Saint-Louis, Tambacounda, Ziguinchor, Kédougou)
const SENEGAL_POINTS = [
  { name: 'Dakar', lat: 14.7167, lon: -17.4677 },
  { name: 'Thies', lat: 14.7886, lon: -16.9260 },
  { name: 'Saint-Louis', lat: 16.0179, lon: -16.4896 },
  { name: 'Tambacounda', lat: 13.7707, lon: -13.6673 },
  { name: 'Ziguinchor', lat: 12.5681, lon: -16.2719 },
  { name: 'Kedougou', lat: 12.5556, lon: -12.1808 },
];

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    // Objectifs adaptés aux requêtes PostGIS lourdes
    'http_req_duration{endpoint:geo_detect_point}': ['p(95)<400'],
    'http_req_duration{endpoint:geo_alerts_map}': ['p(95)<600'],
    'http_req_duration{endpoint:geo_zones_full}': ['p(95)<1500'],
    'http_req_duration{endpoint:geo_protected_zones}': ['p(95)<2000'],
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
  const headers = authHeaders(session.token, session.domain);
  const pt = SENEGAL_POINTS[Math.floor(Math.random() * SENEGAL_POINTS.length)];

  group('postgis_point_in_polygon', () => {
    const res = http.batch([
      ['GET', `${BASE_URL}${API_PREFIX}/regions/detect-from-point?lat=${pt.lat}&lon=${pt.lon}`, null, { headers, tags: { endpoint: 'geo_detect_point' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/departements/detect-from-point?lat=${pt.lat}&lon=${pt.lon}`, null, { headers, tags: { endpoint: 'geo_detect_point' } }],
    ]);
    check(res[0], { 'detect region 200': (r) => r.status === 200 });
    check(res[1], { 'detect departement 200': (r) => r.status === 200 });
  });

  sleep(1);

  group('postgis_couches_cartographiques', () => {
    const rAlerts = http.get(`${BASE_URL}${API_PREFIX}/alerts/map`, {
      headers,
      tags: { endpoint: 'geo_alerts_map' },
    });
    check(rAlerts, { 'alerts/map 200': (r) => r.status === 200 });

    const rStatuses = http.get(`${BASE_URL}${API_PREFIX}/statuses/regions`, {
      headers,
      tags: { endpoint: 'geo_statuses_regions' },
    });
    check(rStatuses, { 'statuses/regions 200': (r) => r.status === 200 });

    // Requête GeoJSON complète (coût élevé identifié en audit statique)
    const rZones = http.get(`${BASE_URL}${API_PREFIX}/zones`, {
      headers,
      tags: { endpoint: 'geo_zones_full' },
    });
    check(rZones, { 'zones GeoJSON 200': (r) => r.status === 200 });

    // Requête protected-zones avec viewport BBOX Sénégal
    const rPz = http.get(
      `${BASE_URL}${API_PREFIX}/protected-zones?bbox=-17.6,12.2,-11.3,16.7`,
      { headers, tags: { endpoint: 'geo_protected_zones' } }
    );
    check(rPz, { 'protected-zones bbox 200': (r) => r.status === 200 });
  });

  sleep(3 + Math.random() * 3);
}
