import { jest } from '@jest/globals';

await jest.unstable_mockModule('../db.js', () => ({
  db: { execute: jest.fn(async () => []) },
  pg: {
    query: jest.fn(async () => ({ rows: [] })),
  },
}));

const {
  OPAQUE_BLOCKED_INTERNAL_PATH,
  OPAQUE_ROUTE_PREFIX,
  PROTECTED_CANONICAL_ROUTES,
  buildReverseRouteMap,
  decodeOpaquePath,
  encodeOpaquePath,
  isOpaquePath,
  isPublicRoutePath,
} = await import('../../shared/opaqueRoutes.js');
const { generateSessionRouteMap } = await import('../lib/singleSession.js');

describe('Opaque Session Routes (/c/<uuid>)', () => {
  test('1. Génère une carte d’UUID distincts pour chaque session et toutes les routes protégées', () => {
    const map1 = generateSessionRouteMap();
    const map2 = generateSessionRouteMap();

    for (const route of PROTECTED_CANONICAL_ROUTES) {
      expect(map1[route]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      expect(map2[route]).toBeDefined();
      expect(map1[route]).not.toBe(map2[route]);
    }

    // Aucun doublon d'UUID au sein d'une même session
    const uniqueValues = new Set(Object.values(map1));
    expect(uniqueValues.size).toBe(PROTECTED_CANONICAL_ROUTES.length);
  });

  test('2. Encode et décode fidèlement sans fuite de préfixe ni collision (/superadmin, sous-onglets, query, params)', () => {
    const map = generateSessionRouteMap();
    const reverse = buildReverseRouteMap(map);

    const encodedSuperAdmin = encodeOpaquePath('/superadmin/agents', map);
    expect(encodedSuperAdmin).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/superadmin/agents']}`);
    expect(encodedSuperAdmin).not.toContain('superadmin');
    expect(encodedSuperAdmin).not.toContain('agents');
    expect(isOpaquePath(encodedSuperAdmin)).toBe(true);

    const decodedSuperAdmin = decodeOpaquePath(encodedSuperAdmin, map, reverse);
    expect(decodedSuperAdmin).toEqual({
      canonicalPath: '/superadmin/agents',
      matched: true,
      isOpaque: true,
      isEntryRoute: false,
    });

    // Conservation des query strings
    const encodedQuery = encodeOpaquePath('/permit-request?tab=create', map);
    expect(encodedQuery).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/permit-request']}?tab=create`);
    expect(decodeOpaquePath(encodedQuery, map, reverse)).toEqual({
      canonicalPath: '/permit-request',
      matched: true,
      isOpaque: true,
      isEntryRoute: false,
    });

    // Conservation des paramètres dynamiques (:id)
    const encodedParam = encodeOpaquePath('/permit-request/42', map);
    expect(encodedParam).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/permit-request']}/42`);
    expect(decodeOpaquePath(encodedParam, map, reverse)).toEqual({
      canonicalPath: '/permit-request/42',
      matched: true,
      isOpaque: true,
      isEntryRoute: false,
    });

    // Sous-onglets (/hunter/documents vs /hunter) : aucun segment "documents" exposé
    const encodedHunterDocs = encodeOpaquePath('/hunter/documents', map);
    expect(encodedHunterDocs).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/hunter/documents']}`);
    expect(encodedHunterDocs).not.toContain('documents');
    expect(decodeOpaquePath(encodedHunterDocs, map, reverse).canonicalPath).toBe('/hunter/documents');

    // Aucune collision /reboisement vs /reboisement-login
    expect(isPublicRoutePath('/reboisement-login')).toBe(true);
    expect(encodeOpaquePath('/reboisement-login', map)).toBe('/reboisement-login');
    expect(encodeOpaquePath('/reboisement/admin', map)).toBe(
      `${OPAQUE_ROUTE_PREFIX}/${map['/reboisement/admin']}`
    );

    // Aucune collision /guides vs /guide
    expect(encodeOpaquePath('/guides', map)).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/guides']}`);
    expect(encodeOpaquePath('/guide', map)).toBe(`${OPAQUE_ROUTE_PREFIX}/${map['/guide']}`);
  });

  test('3. Bloque la saisie brute d’une route protégée et rejette les UUID d’une autre session', () => {
    const sessionAMap = generateSessionRouteMap();
    const sessionBMap = generateSessionRouteMap();

    // Saisie manuelle brute de /superadmin/agents -> refusée
    const rawAttempt = decodeOpaquePath('/superadmin/agents', sessionBMap);
    expect(rawAttempt.matched).toBe(false);
    expect(rawAttempt.isEntryRoute).toBe(false);
    expect(rawAttempt.isOpaque).toBe(false);

    // Lien copié depuis la session A ouvert dans la session B -> bloqué
    const linkFromSessionA = encodeOpaquePath('/superadmin/agents', sessionAMap);
    const replayOnB = decodeOpaquePath(linkFromSessionA, sessionBMap);
    expect(replayOnB).toEqual({
      canonicalPath: OPAQUE_BLOCKED_INTERNAL_PATH,
      matched: false,
      isOpaque: true,
      isEntryRoute: false,
    });

    // Routes publiques et d'entrée restent autorisées
    expect(decodeOpaquePath('/', sessionBMap)).toEqual({
      canonicalPath: '/',
      matched: true,
      isOpaque: false,
      isEntryRoute: true,
    });
    expect(decodeOpaquePath('/login', sessionBMap)).toEqual({
      canonicalPath: '/login',
      matched: true,
      isOpaque: false,
      isEntryRoute: true,
    });
  });
});
