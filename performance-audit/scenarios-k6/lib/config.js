/**
 * Configuration commune et garde-fous de sécurité pour les tests k6 SYSCoDi.
 * RÈGLE ABSOLUE : interdit toute exécution accidentelle contre la production (syscodi.org / 51.161.161.181).
 */

export const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
export const API_PREFIX = __ENV.API_PREFIX || '/api/v1';
export const TARGET_STAGE = Number(__ENV.STAGE || 1);
export const ALLOW_WRITE_TESTS = String(__ENV.ALLOW_WRITE_TESTS || 'false').toLowerCase() === 'true';

const FORBIDDEN_PROD_PATTERNS = [
  /syscodi\.org/i,
  /51\.161\.161\.181/,
  /malicounda-api\.onrender\.com/i,
  /eforets\.pages\.dev/i,
];

export function assertNonProductionTarget() {
  const explicitlyAuthorized = String(__ENV.I_HAVE_EXPLICIT_PROD_APPROVAL || 'false') === 'true';
  for (const pattern of FORBIDDEN_PROD_PATTERNS) {
    if (pattern.test(BASE_URL) && !explicitlyAuthorized) {
      throw new Error(
        `[GARDE-FOU PRODUCTION] Exécution k6 BLOQUÉE contre "${BASE_URL}". ` +
        `Utilisez un environnement de préproduction isolé (ex: BASE_URL=https://preprod.syscodi.local).`
      );
    }
  }
}

/**
 * Définition des 8 paliers progressifs (Mission P1 Étape 5 : 10 -> 50 -> 100 -> 200 -> 300,
 * puis montée évolutive 500 -> 1 000 -> 2 000 uniquement après validation complète des étapes précédentes) :
 * Montée progressive -> stabilisation -> maintien -> descente progressive -> récupération.
 */
export const STAGE_PROFILES = {
  1: { name: 'Etape_1_10_VUs', targetVUs: 10, rampUp: '30s', hold: '2m', rampDown: '30s' },
  2: { name: 'Etape_2_50_VUs', targetVUs: 50, rampUp: '1m', hold: '3m', rampDown: '30s' },
  3: { name: 'Etape_3_100_VUs', targetVUs: 100, rampUp: '1m', hold: '4m', rampDown: '1m' },
  4: { name: 'Etape_4_200_VUs', targetVUs: 200, rampUp: '2m', hold: '5m', rampDown: '1m' },
  5: { name: 'Etape_5_300_VUs', targetVUs: 300, rampUp: '2m', hold: '5m', rampDown: '1m' },
  6: { name: 'Etape_6_500_VUs', targetVUs: 500, rampUp: '3m', hold: '5m', rampDown: '1m' },
  7: { name: 'Etape_7_1000_VUs', targetVUs: 1000, rampUp: '4m', hold: '5m', rampDown: '2m' },
  8: { name: 'Etape_8_2000_VUs', targetVUs: 2000, rampUp: '5m', hold: '5m', rampDown: '2m' },
};

export function buildRampingStages(stageNumber = TARGET_STAGE) {
  const profile = STAGE_PROFILES[stageNumber] || STAGE_PROFILES[1];
  const half = Math.max(1, Math.floor(profile.targetVUs / 2));
  return [
    { duration: profile.rampUp, target: half },       // Montée progressive (50 %)
    { duration: '30s', target: profile.targetVUs },    // Stabilisation vers la cible
    { duration: profile.hold, target: profile.targetVUs }, // Maintien de charge
    { duration: profile.rampDown, target: 0 },         // Descente progressive
  ];
}

export function buildStandardThresholds(overrides = {}) {
  return {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '30s' }],
    http_req_duration: ['p(50)<150', 'p(90)<350', 'p(95)<500', 'p(99)<1200'],
    checks: ['rate>0.99'],
    ...overrides,
  };
}
