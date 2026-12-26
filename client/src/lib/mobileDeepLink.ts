import { App as CapacitorApp } from "@capacitor/app";
import { isCapacitorNative } from "@/utils/environment";

const PENDING_DEEP_LINK_KEY = "scodi_pending_deep_link_v1";
const PENDING_DEEP_LINK_TTL_MS = 10 * 60 * 1000; // 10 minutes max

interface StoredPendingDeepLink {
  route: string;
  storedAt: number;
}

/**
 * Normalise une URL (Universal Link https://syscodi.org/alert/{id}, schéma natif scodi://alert/{id}
 * ou route interne /alert/{id}, /alerts?alertId={id}, /sms, /cites) vers une route applicative interne sûre.
 */
export function normalizeDeepLinkUrl(rawInput: string | null | undefined): string | null {
  if (!rawInput || typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let pathAndQuery = trimmed;

  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      if (host !== "syscodi.org" && host !== "www.syscodi.org" && host !== "localhost") {
        return null;
      }
      pathAndQuery = `${parsed.pathname}${parsed.search}`;
    } else if (/^scodi:\/\//i.test(trimmed)) {
      // scodi://alert/42 -> /alert/42
      const withoutScheme = trimmed.replace(/^scodi:\/\//i, "").replace(/^\/+/, "");
      pathAndQuery = `/${withoutScheme}`;
    }
  } catch {
    return null;
  }

  if (!pathAndQuery.startsWith("/") || pathAndQuery.startsWith("//")) {
    return null;
  }

  // Mapper /alert/:id -> /alerts?alertId=:id (route native de la page Alertes SCODI)
  const alertMatch = /^\/alert\/([^/?#]+)(?:\/)?(?:\?(.*))?$/i.exec(pathAndQuery);
  if (alertMatch && alertMatch[1]) {
    const id = decodeURIComponent(alertMatch[1]).trim();
    if (id) {
      return `/alerts?alertId=${encodeURIComponent(id)}`;
    }
  }

  return pathAndQuery;
}

/**
 * Résout un payload data FCM (format hybride plat ou objet JSON imbriqué legacy) en route interne.
 */
export function resolveFcmDataToRoute(rawData: Record<string, any> | null | undefined): string {
  if (!rawData || typeof rawData !== "object") return "/sms";

  // 1. Priorité aux champs explicites du contrat hybride (route / url / nativeUrl)
  const explicitRoute =
    normalizeDeepLinkUrl(typeof rawData.route === "string" ? rawData.route : null) ||
    normalizeDeepLinkUrl(typeof rawData.url === "string" ? rawData.url : null) ||
    normalizeDeepLinkUrl(typeof rawData.nativeUrl === "string" ? rawData.nativeUrl : null);
  if (explicitRoute) return explicitRoute;

  // 2. Déduction à partir de type + targetId / alertId / entityId
  const typeStr = String(rawData.type || "").trim().toUpperCase();
  const targetId = rawData.targetId ?? rawData.alertId ?? rawData.entityId ?? rawData.id;
  const cleanId = targetId !== undefined && targetId !== null ? String(targetId).trim() : "";

  if (typeStr === "ALERT") {
    return cleanId ? `/alerts?alertId=${encodeURIComponent(cleanId)}` : "/alerts";
  }
  if (typeStr === "GUIDE_DECLARATION") {
    return "/hunting-declarations";
  }
  if (typeStr === "CITES" || typeStr.startsWith("CITES_")) {
    return "/cites";
  }
  return "/sms";
}

export function setPendingDeepLink(route: string): void {
  const normalized = normalizeDeepLinkUrl(route);
  if (!normalized || typeof window === "undefined") return;
  try {
    const record: StoredPendingDeepLink = {
      route: normalized,
      storedAt: Date.now(),
    };
    sessionStorage.setItem(PENDING_DEEP_LINK_KEY, JSON.stringify(record));
  } catch {
    // ignore storage errors
  }
}

export function consumePendingDeepLink(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PENDING_DEEP_LINK_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_DEEP_LINK_KEY);
    const parsed = JSON.parse(raw) as Partial<StoredPendingDeepLink>;
    if (!parsed?.route || typeof parsed.storedAt !== "number") return null;
    if (Date.now() - parsed.storedAt > PENDING_DEEP_LINK_TTL_MS) return null;
    return normalizeDeepLinkUrl(parsed.route);
  } catch {
    return null;
  }
}

export function triggerDeepLinkNavigation(route: string): void {
  const normalized = normalizeDeepLinkUrl(route);
  if (!normalized || typeof window === "undefined") return;
  setPendingDeepLink(normalized);
  window.dispatchEvent(new CustomEvent("scodi:navigate", { detail: normalized }));
}

let nativeListenersInitialized = false;

/**
 * Initialise les écouteurs natifs Capacitor pour Universal Links (https://syscodi.org/alert/{id})
 * et le schéma de repli (scodi://alert/{id}), en premier plan comme en cold start.
 */
export function initNativeDeepLinkListeners(): void {
  if (nativeListenersInitialized || !isCapacitorNative()) return;
  nativeListenersInitialized = true;

  try {
    CapacitorApp.addListener("appUrlOpen", (event) => {
      const targetRoute = normalizeDeepLinkUrl(event?.url);
      if (targetRoute) {
        triggerDeepLinkNavigation(targetRoute);
      }
    }).catch(() => {});

    CapacitorApp.getLaunchUrl()
      .then((launch) => {
        const targetRoute = normalizeDeepLinkUrl(launch?.url);
        if (targetRoute) {
          triggerDeepLinkNavigation(targetRoute);
        }
      })
      .catch(() => {});
  } catch {
    // Silencieux hors contexte natif Capacitor
  }
}
