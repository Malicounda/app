import { resolveApiUrl } from "@/utils/environment";
import { clearAllOfflineSnapshots } from "@/lib/offlineSnapshotCache";
import { inspectResponseUpdateHeader } from "@/lib/deviceSecurityClient";
import { syncTrustedClockFromResponse } from "@/lib/trustedClock";
import { QueryClient, QueryFunction } from "@tanstack/react-query";

function getFriendlyErrorMessage(error: any): string {
  if (
    (typeof navigator !== "undefined" && !navigator.onLine) ||
    error?.message === "Failed to fetch" ||
    (error instanceof TypeError && error.message.includes("Failed to fetch"))
  ) {
    return "Vérifiez votre connexion Internet puis réessayez.";
  }
  return error?.message || "Une erreur s'est produite lors de la requête.";
}

function getHumanHttpErrorMessage(status: number): string {
  switch (status) {
    case 400:
      return "La requête envoyée est invalide.";
    case 401:
      return "Votre session a expiré. Veuillez vous reconnecter.";
    case 403:
      return "Vous n'avez pas les droits nécessaires pour effectuer cette action.";
    case 404:
      return "La ressource demandée est introuvable ou n'est plus disponible.";
    case 408:
      return "Le délai d'attente de la requête a expiré. Veuillez réessayer.";
    case 409:
      return "Un conflit a été détecté avec les données existantes.";
    case 429:
      return "Trop de requêtes effectuées. Veuillez patienter quelques instants.";
    case 502:
    case 503:
    case 504:
      return "Une difficulté temporaire est survenue. Veuillez contacter l'équipe support.";
    default:
      return status >= 500
        ? "Une difficulté temporaire est survenue. Veuillez contacter l'équipe support."
        : "Une erreur est survenue lors du traitement de votre requête.";
  }
}

function isHtmlPayload(text: string): boolean {
  return /<(!doctype|html|head|body|title|h1|div|p)\b/i.test(text);
}

async function throwIfResNotOk(res: Response, ctx?: { url?: string; method?: string; silent?: boolean }) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    let body: any = undefined;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch (_) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', _);
      body = undefined;
    }

    const serverMessage =
      typeof body?.message === "string" ? body.message.trim() : (typeof body?.error === "string" ? body.error.trim() : "");
    let baseMessage = serverMessage;

    if (body?.debug && import.meta.env.DEV) {
      console.error('[API Error Debug]', body.debug);
      if (body?.stack) console.error('[API Error Stack]', body.stack);
      baseMessage += ` (Debug: ${body.debug})`;
    }

    if (!baseMessage) {
      if (res.status >= 500 || !text || isHtmlPayload(text)) {
        baseMessage = getHumanHttpErrorMessage(res.status);
      } else {
        baseMessage = text.length > 220 ? getHumanHttpErrorMessage(res.status) : text;
      }
    } else if (isHtmlPayload(baseMessage)) {
      baseMessage = getHumanHttpErrorMessage(res.status);
    }

    const error: any = new Error(baseMessage);
    error.status = res.status;
    error.response = res;
    error.body = body;

    try {
      const detail = {
        status: res.status,
        message: baseMessage,
        url: ctx?.url,
        method: ctx?.method,
      } as any;
      // Ne pas afficher la boîte globale pour les doublons d'alerte (409) gérés localement
      const isAlertsEndpoint = typeof detail.url === 'string' && /\/api(?:\/v1)?\/alerts/.test(detail.url);
      const isDuplicateAlert = res.status === 409 && (body?.code === 'ALERT_DUPLICATE' || isAlertsEndpoint);
      const isMessagingEndpoint =
        typeof detail.url === 'string' && /\/api(?:\/v1)?\/messages/.test(detail.url);
      const isStaleMessaging404 = res.status === 404 && isMessagingEndpoint;

      // Détecter si la requête a échoué en mode hors ligne ou à cause d'une erreur réseau
      const isOfflineOrNetworkError =
        !navigator.onLine ||
        [502, 503, 504].includes(res.status) ||
        (typeof baseMessage === 'string' &&
          /network|fetch|unreachable|failed|503|502|504|connecter|connexion|unavailable|service|hors ligne|offline/i.test(baseMessage)
        );

      const isIgnoredOfflineEndpoint = isOfflineOrNetworkError && (isMessagingEndpoint || isAlertsEndpoint);

      const isAlertsDeleteTimeout = res.status === 403 && isAlertsEndpoint && ctx?.method === 'DELETE';
      const isVerifyPasswordEndpoint = typeof detail.url === 'string' && /\/api(?:\/v1)?\/auth\/verify-password/.test(detail.url);
      const isReplacedSession =
        res.status === 401 && (body?.code === 'SESSION_REPLACED' || body?.code === 'SESSION_REVOKED');
      const isAccountDeletionPending =
        res.status === 403 && body?.code === 'ACCOUNT_DELETION_PENDING';

      if (!ctx?.silent && !isDuplicateAlert && !isStaleMessaging404 && !isIgnoredOfflineEndpoint && !isAlertsDeleteTimeout && !isVerifyPasswordEndpoint && !isReplacedSession && !isAccountDeletionPending) {
        window.dispatchEvent(new CustomEvent('apiRefusal', { detail }));
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }

    const isVerifyPasswordCall = typeof ctx?.url === 'string' && /\/api(?:\/v1)?\/auth\/verify-password/.test(ctx.url);
    if (res.status === 401 && !isVerifyPasswordCall) {
      // Émettre un événement global pour que AuthContext gère le logout proprement
      console.log("Session expirée - Déclenchement du logout propre...");
      try {
        window.dispatchEvent(
          new CustomEvent('sessionExpired', {
            detail: { code: body?.code, message: baseMessage },
          })
        );
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
    }

    throw error;
  }
}

// Parse la réponse en toute sécurité (JSON si possible), gère 204 / corps vide / non-JSON
async function safeParseResponse<T = any>(res: Response): Promise<T | undefined> {
  if (res.status === 204) return undefined as any;
  const contentType = res.headers.get("content-type") || "";

  // Lire en texte d'abord pour éviter les erreurs de JSON sur corps vide
  const raw = await res.text();
  if (!raw) return undefined as any;

  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(raw) as T;
    } catch (_) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', _);
      // Si JSON invalide, fallback undefined
      return undefined as any;
    }
  }

  // Non-JSON, retourner le texte brut si besoin
  return raw as any;
}

export async function apiRequest<T>({
  url,
  method,
  data,
  silent,
}: {
  url: string;
  method: string;
  data?: unknown;
  silent?: boolean;
}): Promise<T> {
  const fullUrl = resolveApiUrl(url);

  console.log(`[API Request] ${method} ${fullUrl}`, data);

  try {
    const headers = new Headers();
    headers.append("Accept", "application/json");

    // Ajout du token JWT si présent dans localStorage
    const token = localStorage.getItem('token');
    if (token && token !== "null" && token !== "undefined") {
      headers.append('Authorization', `Bearer ${token}`);
      // Only log in dev to avoid noise, but keep it available
      if (process.env.NODE_ENV === 'development') {
        console.log('[API Auth] Token found in localStorage, adding to request');
      }
    } else {
      // Ne pas afficher d'avertissement pour les routes publiques ou d'authentification
      const isPublicRoute = /\/api(?:\/v1)?\/auth\/(login|register)/.test(fullUrl) || fullUrl.includes('/public/');
      if (!isPublicRoute && process.env.NODE_ENV === 'development') {
        console.warn('[API Auth] ⚠️ No token in localStorage for', method, fullUrl);
      }
    }

    // Propager le domaine courant si défini
    try {
      const domain = localStorage.getItem('domain');
      if (domain) {
        headers.append('X-Domain', domain);
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }

    let body: BodyInit | undefined;

    if (data instanceof FormData) {
      // Pour FormData, ne pas définir Content-Type, le navigateur s'en charge avec la bonne boundary
      body = data;
    } else if (data) {
      headers.append('Content-Type', 'application/json');
      body = JSON.stringify(data);
    }

    const res = await fetch(fullUrl, {
      method,
      headers,
      body,
      credentials: "include", // Toujours envoyer les cookies de session
    });

    inspectResponseUpdateHeader(res);
    syncTrustedClockFromResponse(res);
    console.log(`[API Response] ${res.status} ${res.statusText}`);

    await throwIfResNotOk(res, { url: fullUrl, method, silent });
    const parsed = await safeParseResponse<T>(res);
    return parsed as T;
  } catch (error: any) {
    if (error?.status !== 401) {
      console.error("Erreur lors de la requête:", error);
    }
    // Préserver les informations structurées d'erreur si disponibles
    if (error?.response) {
      throw error; // contient status, response, body
    }
    const errorMessage = getFriendlyErrorMessage(error);
    throw new Error(errorMessage);
  }
}

// helper wrapper to treat missing hunter as null for endpoints like /api/hunters/me
export async function apiRequestFallback<T = any>(options: { url: string; method?: string; data?: any }): Promise<T | null> {
  try {
    // assume apiRequest is defined earlier in this file
    // @ts-ignore
    return await apiRequest(options) as T;
  } catch (err: any) {
    if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
    const msg = String(err?.message || '').toLowerCase();
    const url = String(options?.url || '').toLowerCase();
    if (/\/api(?:\/v1)?\/hunters\/me(?:\b|\/|$)/.test(url) && (msg.includes('chasseur non trouv') || err?.status === 404)) {
      return null;
    }
    throw err;
  }
}

type UnauthorizedBehavior = "returnNull" | "throw";

export function getQueryFn<T = any>(options: {
  on401: UnauthorizedBehavior;
}): QueryFunction<T> {
  const { on401: unauthorizedBehavior } = options;
  return async ({ queryKey }) => {
    const url = queryKey[0] as string;
    const fullUrl = resolveApiUrl(url);

    console.log(`[Query Request] GET ${fullUrl}`);

    try {
      // Ajouter le token Authorization pour les requêtes GET également
      const token = localStorage.getItem('token');
      const headers: HeadersInit = {
        Accept: "application/json",
      };
      if (token) {
        (headers as any)['Authorization'] = `Bearer ${token}`;
      }
      // Propager le domaine courant si défini
      try {
        const domain = localStorage.getItem('domain');
        if (domain) {
          (headers as any)['X-Domain'] = domain;
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
      const res = await fetch(fullUrl, {
        credentials: "include", // Toujours envoyer les cookies de session
        headers,
      });

      console.log(`[Query Response] ${res.status} ${res.statusText}`);

      if (res.status === 401) {
        console.log("Session expirée - 401 reçu");
        let errBody: any = null;
        try {
          errBody = await res.clone().json();
        } catch {
          errBody = null;
        }
        // Émettre l'événement de session expirée pour logout propre
        try {
          window.dispatchEvent(
            new CustomEvent('sessionExpired', {
              detail: { code: errBody?.code, message: errBody?.message },
            })
          );
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
        if (unauthorizedBehavior === "returnNull") return null as any;
        const err: any = new Error(errBody?.message || "Unauthorized");
        err.status = 401;
        err.body = errBody;
        throw err;
      }

      await throwIfResNotOk(res, { url: fullUrl, method: 'GET' });
      const parsed = await safeParseResponse<T>(res);
      return parsed as T;
    } catch (error: any) {
      console.error("Erreur lors de la requête:", error);
      if (error?.response) {
        throw error;
      }
      const errorMessage = getFriendlyErrorMessage(error);
      throw new Error(errorMessage);
    }
  };
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      // Toujours exécuter queryFn même hors-ligne afin que createOfflineFetch serve IndexedDB immédiatement (zéro état 'paused' bloquant)
      networkMode: "always",
      // Auto-refresh global: toujours rafraîchir au montage, au focus, et à la reconnexion
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      // Stale court pour favoriser des données fraîches partout
      staleTime: 5 * 60 * 1000,
      refetchInterval: false,
      gcTime: 30 * 60 * 1000,
      // Retry intelligent : 1 tentative automatique sur erreur réseau/5xx, jamais sur 401/403/404 ni hors-ligne
      retry: (failureCount, error: any) => {
        if (failureCount >= 1) return false;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
        const status = Number(error?.status);
        if ([400, 401, 403, 404, 409, 422, 503].includes(status)) return false;
        return true;
      },
      retryDelay: 800,
    },
    mutations: {
      retry: false,
      onError: (error: any) => {
        if (error?.status === 401) {
          console.log("Mutation: 401 détecté (pas de redirection automatique)");
        } else {
          console.error("Erreur de mutation:", error);
        }
      },
    },
  },
});

const queryCache = queryClient.getQueryCache();

queryCache.subscribe((event) => {
  if (event && "error" in event) {
    const error = (event as any).error;
    if (error) {
      console.error("Erreur de requête détectée dans le cache:", error);
      if (error.status === 401) {
        console.log("Erreur 401 détectée dans le cache des requêtes");
      }
    }
  }
});

export { queryClient };

// Petites utilitaires globales pour déclencher/vider les caches lors du login/logout
export async function afterLoginRefreshAll() {
  try {
    await queryClient.invalidateQueries();
    // Déclencher immédiatement les requêtes actives
    await queryClient.refetchQueries({ type: 'active' });
  } catch (e) {
    console.warn('afterLoginRefreshAll error:', e);
  }
}

export async function afterLogoutClearAll() {
  try {
    // Conserver la configuration publique des domaines en cache pour éviter tout flash de redirection au logout
    const portalDomainsKey = ["/api/domaines/public/active"];
    const cachedDomains = queryClient.getQueryData(portalDomainsKey);
    queryClient.clear();
    if (cachedDomains !== undefined) {
      queryClient.setQueryData(portalDomainsKey, cachedDomains);
    }
    clearAllOfflineSnapshots();
    const { clearOfflineApiCaches } = await import('@/lib/pwaUtils');
    await clearOfflineApiCaches();
  } catch (e) {
    console.warn('afterLogoutClearAll error:', e);
  }
}
