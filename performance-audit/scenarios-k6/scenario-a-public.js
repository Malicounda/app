import http from 'k6/http';
import { check, group, sleep } from 'k6';
import {
  BASE_URL,
  API_PREFIX,
  assertNonProductionTarget,
  buildRampingStages,
  buildStandardThresholds,
} from './lib/config.js';

/**
 * SCÉNARIO A — Consultation publique (sans authentification)
 * Cibles réelles vérifiées dans server/index.ts, client/src/App.tsx et deploy/nginx/scodi.conf.example :
 * - Pages publiques vitrine : /, /chasse, /alertes, /reboisement-pepinieres, /produits-forestiers
 * - Ressources statiques / SEO / OTA : /robots.txt, /sitemap.xml, /ota/alerte/manifest.json, /ota/chasse/manifest.json
 * - Endpoints API publics (lecture seule) : /health, /domaines/public/active, /themes/active,
 *   /zones?lite=1, /zones/counts, /protected-zones/counts, /weapons/types|brands|calibers
 */

assertNonProductionTarget();

export const options = {
  stages: buildRampingStages(),
  thresholds: buildStandardThresholds({
    'http_req_duration{group:::vitrine_statique}': ['p(95)<250'],
    'http_req_duration{group:::api_publique}': ['p(95)<500'],
  }),
  discardResponseBodies: true,
};

export default function () {
  group('vitrine_statique', () => {
    const pages = ['/', '/chasse', '/alertes', '/reboisement-pepinieres', '/produits-forestiers'];
    const page = pages[Math.floor(Math.random() * pages.length)];

    const rPage = http.get(`${BASE_URL}${page}`, { tags: { endpoint: 'public_page' } });
    check(rPage, { 'vitrine 200': (r) => r.status === 200 });

    const rStatic = http.batch([
      ['GET', `${BASE_URL}/robots.txt`, null, { tags: { endpoint: 'static_robots' } }],
      ['GET', `${BASE_URL}/sitemap.xml`, null, { tags: { endpoint: 'static_sitemap' } }],
    ]);
    check(rStatic[0], { 'robots.txt 200/404': (r) => r.status === 200 || r.status === 404 });
  });

  sleep(0.5 + Math.random());

  group('api_publique', () => {
    const responses = http.batch([
      ['GET', `${BASE_URL}${API_PREFIX}/health`, null, { tags: { endpoint: 'api_health' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/domaines/public/active`, null, { tags: { endpoint: 'api_domaines_public' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/themes/active`, null, { tags: { endpoint: 'api_themes_active' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/zones?lite=1`, null, { tags: { endpoint: 'api_zones_lite' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/zones/counts`, null, { tags: { endpoint: 'api_zones_counts' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/protected-zones/counts`, null, { tags: { endpoint: 'api_pzones_counts' } }],
      ['GET', `${BASE_URL}${API_PREFIX}/weapons/types`, null, { tags: { endpoint: 'api_weapons_types' } }],
    ]);

    check(responses[0], { 'health 200': (r) => r.status === 200 });
    check(responses[1], { 'domaines public 200': (r) => r.status === 200 });
    check(responses[2], { 'themes active 200': (r) => r.status === 200 });
    check(responses[3], { 'zones lite 200': (r) => r.status === 200 });
    check(responses[4], { 'zones counts 200': (r) => r.status === 200 });
    check(responses[5], { 'protected-zones counts 200': (r) => r.status === 200 });
    check(responses[6], { 'weapons types 200': (r) => r.status === 200 });
  });

  sleep(1 + Math.random() * 2);
}
