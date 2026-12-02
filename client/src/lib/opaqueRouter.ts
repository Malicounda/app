import { useCallback, useSyncExternalStore } from "react";
import type { BaseLocationHook } from "wouter";
import { useBrowserLocation } from "wouter/use-browser-location";
import {
  buildReverseRouteMap,
  decodeOpaquePath,
  encodeOpaquePath,
  OPAQUE_BLOCKED_INTERNAL_PATH,
  PROTECTED_CANONICAL_ROUTES,
  stripLegacyPublicIdPrefix,
  type SessionRouteMap,
} from "@shared/opaqueRoutes";
import { getPreference, removePreference, setPreference } from "@/utils/preferences";

const ROUTE_MAP_STORAGE_KEY = "scodi_route_map";
const ROUTE_MAP_EVENT = "scodi-route-map-updated";

type StoredRouteMapPayload = {
  userId: number;
  routeMap: SessionRouteMap;
};

let currentUserId: number | null = null;
let currentRouteMap: SessionRouteMap | null = null;
let currentReverseMap: Map<string, string> = new Map();
let storeVersion = 0;

function notifyListeners(): void {
  storeVersion += 1;
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(ROUTE_MAP_EVENT));
    } catch {
      // ignore
    }
  }
}

function parseStoredPayload(raw: string | null): StoredRouteMapPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      Number.isInteger(Number(parsed.userId)) &&
      parsed.routeMap &&
      typeof parsed.routeMap === "object" &&
      !Array.isArray(parsed.routeMap)
    ) {
      return {
        userId: Number(parsed.userId),
        routeMap: parsed.routeMap as SessionRouteMap,
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

function fallbackUuid(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function ensureCompleteRouteMap(routeMap: SessionRouteMap): {
  routeMap: SessionRouteMap;
  changed: boolean;
} {
  let changed = false;
  const next: SessionRouteMap = { ...routeMap };
  for (const route of PROTECTED_CANONICAL_ROUTES) {
    if (!next[route]) {
      next[route] = fallbackUuid();
      changed = true;
    }
  }
  return { routeMap: next, changed };
}

function applyInMemory(userId: number | null, routeMap: SessionRouteMap | null): void {
  const completed = routeMap ? ensureCompleteRouteMap(routeMap).routeMap : null;
  currentUserId = userId;
  currentRouteMap = completed;
  currentReverseMap = completed ? buildReverseRouteMap(completed) : new Map();
  notifyListeners();
}

// Chargement synchrone initial au démarrage pour supporter F5 / nouveaux onglets sans flash
(function loadSyncInitialRouteMap() {
  if (typeof window === "undefined") return;
  try {
    const hasToken = !!localStorage.getItem("token");
    const hasSession = !!localStorage.getItem("scodi_session");
    const isOpaqueUrl = window.location.pathname.startsWith("/c/");
    if (!hasToken && !hasSession && !isOpaqueUrl) {
      localStorage.removeItem(ROUTE_MAP_STORAGE_KEY);
      return;
    }
    const parsed = parseStoredPayload(localStorage.getItem(ROUTE_MAP_STORAGE_KEY));
    if (parsed) {
      const { routeMap: completed, changed } = ensureCompleteRouteMap(parsed.routeMap);
      currentUserId = parsed.userId;
      currentRouteMap = completed;
      currentReverseMap = buildReverseRouteMap(completed);
      if (changed) {
        localStorage.setItem(
          ROUTE_MAP_STORAGE_KEY,
          JSON.stringify({ userId: parsed.userId, routeMap: completed })
        );
      }
    }
  } catch {
    // ignore
  }
})();

export async function setOpaqueRouteMap(
  userId: number,
  routeMap: SessionRouteMap | null | undefined
): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0 || !routeMap || typeof routeMap !== "object") {
    return;
  }
  const { routeMap: completed } = ensureCompleteRouteMap(routeMap);
  const payload: StoredRouteMapPayload = { userId, routeMap: completed };
  const serialized = JSON.stringify(payload);
  applyInMemory(userId, completed);
  try {
    localStorage.setItem(ROUTE_MAP_STORAGE_KEY, serialized);
  } catch {
    // ignore
  }
  try {
    await setPreference(ROUTE_MAP_STORAGE_KEY, serialized);
  } catch {
    // ignore
  }
}

export async function clearOpaqueRouteMap(): Promise<void> {
  applyInMemory(null, null);
  try {
    localStorage.removeItem(ROUTE_MAP_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    await removePreference(ROUTE_MAP_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function hydrateOpaqueRouteMapFromPreferences(): Promise<void> {
  if (currentRouteMap) return;
  try {
    const raw = await getPreference(ROUTE_MAP_STORAGE_KEY);
    const parsed = parseStoredPayload(raw);
    if (parsed) {
      applyInMemory(parsed.userId, parsed.routeMap);
      try {
        localStorage.setItem(ROUTE_MAP_STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export function getOpaqueRouteMap(): SessionRouteMap | null {
  return currentRouteMap;
}

export function hasOpaqueRouteMap(): boolean {
  return Boolean(currentRouteMap && currentUserId);
}

export function toOpaqueUrl(target: string): string {
  if (!currentRouteMap) return target;
  return encodeOpaquePath(target, currentRouteMap);
}

export function formatOpaqueHref(href: string): string {
  if (!currentRouteMap) return href;
  return encodeOpaquePath(href, currentRouteMap);
}

function subscribeRouteMap(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === ROUTE_MAP_STORAGE_KEY) {
      const parsed = parseStoredPayload(e.newValue);
      applyInMemory(parsed?.userId ?? null, parsed?.routeMap ?? null);
      onStoreChange();
    }
  };
  window.addEventListener(ROUTE_MAP_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ROUTE_MAP_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

function getRouteMapSnapshot(): number {
  return storeVersion;
}

/**
 * Hook Wouter personnalisé :
 * - Lit l'URL réelle du navigateur (/c/<uuid>) et la décode en route interne canonique
 *   pour <Switch>, <Route>, Sidebar, GlobalThemeLoader et les gardes de rôles.
 * - Bloque toute saisie manuelle d'une route protégée brute ou d'un ancien /c/<uuid> expiré.
 * - Encode automatiquement toute navigation interne (setLocation / <Link>) vers /c/<uuid>.
 */
export const useOpaqueBrowserLocation: BaseLocationHook & {
  hrefs?: (href: string) => string;
} = (() => {
  const hook: BaseLocationHook & { hrefs?: (href: string) => string } = () => {
    useSyncExternalStore(subscribeRouteMap, getRouteMapSnapshot, getRouteMapSnapshot);
    const [browserPath, browserNavigate] = useBrowserLocation();

    const navigateOpaque = useCallback(
      (to: string, opts?: { replace?: boolean; state?: unknown }) => {
        const target = currentRouteMap ? encodeOpaquePath(to, currentRouteMap) : to;
        browserNavigate(target, opts as any);
      },
      [browserNavigate]
    );

    if (!currentRouteMap) {
      return [stripLegacyPublicIdPrefix(browserPath), navigateOpaque];
    }

    const decoded = decodeOpaquePath(browserPath, currentRouteMap, currentReverseMap);
    if (decoded.isOpaque) {
      return [
        decoded.matched ? decoded.canonicalPath : OPAQUE_BLOCKED_INTERNAL_PATH,
        navigateOpaque,
      ];
    }

    if (decoded.isEntryRoute) {
      return [decoded.canonicalPath, navigateOpaque];
    }

    // URL protégée brute tapée manuellement (ex: /superadmin/agents) pendant une session active
    return [OPAQUE_BLOCKED_INTERNAL_PATH, navigateOpaque];
  };

  hook.hrefs = formatOpaqueHref;
  return hook;
})();
