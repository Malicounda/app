export const OPAQUE_ROUTE_PREFIX = "/c";
export const OPAQUE_BLOCKED_INTERNAL_PATH = "/__opaque_blocked__";

/**
 * Routes publiques / d'entrée / de connexion qui restent lisibles dans l'URL
 * (indexation SEO, liens de connexion directe, redirections publiques).
 */
export const PUBLIC_ROUTE_PATHS: readonly string[] = [
  "/",
  "/chasse",
  "/alertes",
  "/login",
  "/connexion",
  "/register",
  "/permit-simple",
  "/select-profile",
  "/produits-forestiers",
  "/reboisement-pepinieres",
  "/reboisement-login",
  "/cites-login",
  "/verify/cites",
  "/alerte",
  "/alerte-login",
  "/a-propos",
  "/suppression-compte",
  "/agent-dashboard",
];

/**
 * Liste canonique de toutes les routes internes protégées (Web & APK).
 * Ordonnées ou résolues par correspondance du préfixe le plus long afin que
 * même les sous-onglets statiques (/hunter/documents, /reboisement/admin, etc.)
 * obtiennent un UUID opaque propre et unique par session.
 */
export const PROTECTED_CANONICAL_ROUTES: readonly string[] = [
  // Reboisement
  "/reboisement/catalogue-especes",
  "/reboisement/departement",
  "/reboisement/localisation",
  "/reboisement/communautes",
  "/reboisement/messagerie",
  "/reboisement/regional",
  "/reboisement/demandes",
  "/reboisement/reports",
  "/reboisement/profile",
  "/reboisement/admin",
  "/reboisement/suivi",
  "/reboisement",

  // e-CITES Sénégal
  "/cites",

  // SuperAdmin
  "/superadmin/affectations",
  "/superadmin/roles-metier",
  "/superadmin/apk-history",
  "/superadmin/api-center",
  "/superadmin/database",
  "/superadmin/messagerie",
  "/superadmin/domaines",
  "/superadmin/devices",
  "/superadmin/ia-especes",
  "/superadmin/mises-a-jour",
  "/superadmin/agents",
  "/superadmin/theme",
  "/superadmin/profil",

  // Admin & Configuration
  "/admin/gestion-des-agents",
  "/admin/create-agent",
  "/admin/history",
  "/admin",
  "/agents",
  "/dashboard-admin",
  "/especes-fauniques",
  "/regions-zones",
  "/changeprofil",
  "/accounts",
  "/settings",

  // Sous-rôles secteur
  "/sous-secteur/statistiques",
  "/sous-secteur/infractions",
  "/sous-secteur/profile",
  "/sous-secteur/alertes",
  "/sous-secteur/carte",
  "/sous-secteur/sms",
  "/sous-secteur",
  "/brigade/infractions",
  "/brigade/profile",
  "/brigade/sms",
  "/brigade",
  "/triage/infractions",
  "/triage/profile",
  "/triage/sms",
  "/triage",
  "/poste-control/infractions",
  "/poste-control/profile",
  "/poste-control/sms",
  "/poste-control",

  // Secteur & Régional
  "/sector-agent/dashboard",
  "/sector-dashboard",
  "/sector-requests",
  "/sector-permits",
  "/sector-hunters",
  "/sector-guides",
  "/sector-agents",
  "/sector-sms",
  "/sector",
  "/regional-guides",
  "/regional-stats",
  "/regional-sms",
  "/subaccounts",
  "/regional",

  // Chasseurs & Guides (sous-onglets inclus pour ne rien exposer dans l'URL)
  "/hunter/documents",
  "/hunter/permits",
  "/hunter-dashboard",
  "/hunter-permits",
  "/hunter",
  "/guide/declarations",
  "/guide-dashboard",
  "/guides/associate-hunters",
  "/guides",
  "/guide",
  "/amodiataires",
  "/amodiataire",

  // Permis, Activités, Stats, Messagerie, Alerte, Pilotage
  "/permit-requests-reception",
  "/permit-requests",
  "/permit-request",
  "/gestion-permis",
  "/mypermits",
  "/permits",
  "/historiquehunterscomptes",
  "/hunting-declarations",
  "/hunting-activities",
  "/hunting-reports",
  "/hunters",
  "/infractions",
  "/statistics",
  "/archives",
  "/history",
  "/taxes",
  "/sms",
  "/alerts",
  "/alert",
  "/geojson-test",
  "/map",
  "/supervisor",
  "/default-home",
  "/pilotage",
  "/profile",
  "/dashboard",
];

export type SessionRouteMap = Record<string, string>;

const SORTED_CANONICAL_ROUTES = [...PROTECTED_CANONICAL_ROUTES].sort(
  (a, b) => b.length - a.length
);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function splitPathSuffix(rawTarget: string): {
  pathname: string;
  search: string;
  hash: string;
} {
  const input = String(rawTarget || "/");
  let rest = input;
  let hash = "";
  let search = "";

  const hashIdx = rest.indexOf("#");
  if (hashIdx !== -1) {
    hash = rest.slice(hashIdx);
    rest = rest.slice(0, hashIdx);
  }

  const queryIdx = rest.indexOf("?");
  if (queryIdx !== -1) {
    search = rest.slice(queryIdx);
    rest = rest.slice(0, queryIdx);
  }

  let pathname = rest || "/";
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }

  return { pathname, search, hash };
}

export function stripLegacyPublicIdPrefix(pathname: string): string {
  const parts = pathname.split("/");
  if (parts.length > 1 && UUID_REGEX.test(parts[1])) {
    const rest = "/" + parts.slice(2).join("/");
    return rest === "/" ? "/" : rest.replace(/\/+$/, "") || "/";
  }
  return pathname;
}

export function isPublicRoutePath(rawPath: string): boolean {
  const { pathname } = splitPathSuffix(rawPath);
  const clean = stripLegacyPublicIdPrefix(pathname);
  return PUBLIC_ROUTE_PATHS.some((pub) =>
    pub === "/"
      ? clean === "/"
      : clean === pub || clean.startsWith(`${pub}/`)
  );
}

export function isOpaquePath(rawPath: string): boolean {
  const { pathname } = splitPathSuffix(rawPath);
  return (
    pathname === OPAQUE_ROUTE_PREFIX ||
    pathname.startsWith(`${OPAQUE_ROUTE_PREFIX}/`)
  );
}

export function buildReverseRouteMap(
  routeMap: SessionRouteMap | null | undefined
): Map<string, string> {
  const reverse = new Map<string, string>();
  if (!routeMap || typeof routeMap !== "object") return reverse;
  for (const [canonical, uuid] of Object.entries(routeMap)) {
    if (typeof uuid === "string" && uuid.trim().length > 0) {
      reverse.set(uuid.trim().toLowerCase(), canonical);
    }
  }
  return reverse;
}

export function findMatchingCanonicalBase(
  pathname: string,
  routeMap: SessionRouteMap
): string | null {
  for (const candidate of SORTED_CANONICAL_ROUTES) {
    if (
      routeMap[candidate] &&
      (pathname === candidate || pathname.startsWith(`${candidate}/`))
    ) {
      return candidate;
    }
  }
  // Fallback sur d'éventuelles clés supplémentaires présentes dans routeMap
  const extraKeys = Object.keys(routeMap)
    .filter((k) => !PROTECTED_CANONICAL_ROUTES.includes(k))
    .sort((a, b) => b.length - a.length);
  for (const key of extraKeys) {
    if (pathname === key || pathname.startsWith(`${key}/`)) {
      return key;
    }
  }
  return null;
}

export function encodeOpaquePath(
  target: string,
  routeMap: SessionRouteMap | null | undefined
): string {
  if (!routeMap) return target;
  const { pathname: rawPathname, search, hash } = splitPathSuffix(target);
  const pathname = stripLegacyPublicIdPrefix(rawPathname);

  if (isOpaquePath(pathname) || isPublicRoutePath(pathname)) {
    return `${pathname}${search}${hash}`;
  }

  const matchedBase = findMatchingCanonicalBase(pathname, routeMap);
  if (!matchedBase) {
    return target;
  }

  const uuid = routeMap[matchedBase];
  const suffix = pathname.slice(matchedBase.length);
  return `${OPAQUE_ROUTE_PREFIX}/${uuid}${suffix}${search}${hash}`;
}

export interface DecodedOpaqueResult {
  canonicalPath: string;
  matched: boolean;
  isOpaque: boolean;
  isEntryRoute: boolean;
}

export function decodeOpaquePath(
  browserPath: string,
  routeMap: SessionRouteMap | null | undefined,
  reverseMap?: Map<string, string>
): DecodedOpaqueResult {
  const { pathname: rawPathname } = splitPathSuffix(browserPath);
  const pathname = stripLegacyPublicIdPrefix(rawPathname);

  if (!isOpaquePath(pathname)) {
    const isEntry = isPublicRoutePath(pathname) || pathname === "/dashboard";
    return {
      canonicalPath: pathname,
      matched: isEntry,
      isOpaque: false,
      isEntryRoute: isEntry,
    };
  }

  if (!routeMap) {
    return {
      canonicalPath: OPAQUE_BLOCKED_INTERNAL_PATH,
      matched: false,
      isOpaque: true,
      isEntryRoute: false,
    };
  }

  const parts = pathname.slice(OPAQUE_ROUTE_PREFIX.length).split("/").filter(Boolean);
  const tokenSegment = parts[0]?.toLowerCase() || "";
  if (!tokenSegment) {
    return {
      canonicalPath: OPAQUE_BLOCKED_INTERNAL_PATH,
      matched: false,
      isOpaque: true,
      isEntryRoute: false,
    };
  }

  const rev = reverseMap ?? buildReverseRouteMap(routeMap);
  const canonicalBase = rev.get(tokenSegment);
  if (!canonicalBase) {
    return {
      canonicalPath: OPAQUE_BLOCKED_INTERNAL_PATH,
      matched: false,
      isOpaque: true,
      isEntryRoute: false,
    };
  }

  const suffix = parts.length > 1 ? `/${parts.slice(1).join("/")}` : "";
  return {
    canonicalPath: `${canonicalBase}${suffix}`,
    matched: true,
    isOpaque: true,
    isEntryRoute: false,
  };
}
