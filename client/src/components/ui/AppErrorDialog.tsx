import { useEffect } from "react";
import { toast } from "sonner";

export type ApiRefusalDetail = {
  status?: number;
  message?: string;
  url?: string;
  method?: string;
  body?: any;
};

function isLoginRequest(url: string): boolean {
  return url.includes("/api/auth/login");
}

function isLoginRefusalView(detail: ApiRefusalDetail | null): boolean {
  if (!detail?.status) return false;
  const url = typeof detail.url === "string" ? detail.url : "";
  return isLoginRequest(url) && (detail.status === 401 || detail.status === 403);
}

function isAccessDeniedView(detail: ApiRefusalDetail | null): boolean {
  if (!detail?.status) return false;
  const url = typeof detail.url === "string" ? detail.url : "";
  return detail.status === 403 && !isLoginRequest(url);
}

function isSessionExpiredView(detail: ApiRefusalDetail | null): boolean {
  return detail?.status === 401 && !isLoginRequest(typeof detail.url === "string" ? detail.url : "");
}

/**
 * Écouteur global des erreurs API (`apiRefusal`) unifié sur le modèle Sonner e-CITES :
 * aucune modale bloquante plein-écran, déduplication anti-spam et filtrage strict
 * anti-fuite d'informations de rôles/privilèges.
 */
export default function AppErrorDialog() {
  useEffect(() => {
    const handler = (e: Event) => {
      const ce = e as CustomEvent<ApiRefusalDetail>;
      const d = ce.detail || {};
      const url = typeof d.url === "string" ? d.url : "";

      const isAuthMe = url.includes("/api/auth/me");
      const isBackgroundPoll =
        url.includes("unread-count") || url.includes("/api/auth/heartbeat");
      const isAgentProfileByMatricule = url.includes(
        "/api/users/agent-profile-by-matricule"
      );
      const isActionPolicyCheck =
        url.includes("/api/domaines/action-policies/me") ||
        url.includes("/api/domaines/nav-menu/me");
      const isDuplicateAlert =
        Number(d.status) === 409 && url.includes("/api/alerts");
      const isStaleMessaging404 =
        Number(d.status) === 404 &&
        url.includes("/api/messages/") &&
        (url.includes("/read") ||
          /\/api\/messages\/\d+/.test(url) ||
          url.includes("/delete"));

      const isMessagingOrAlerts = url.includes("/api/messages") || url.includes("/api/alerts");
      const isMapData =
        url.includes("eco-zone") ||
        url.includes(".geojson") ||
        url.includes("region") ||
        url.includes("departement") ||
        url.includes("carte") ||
        url.includes("zone");
      const isOfflineOrNetwork =
        !navigator.onLine ||
        [502, 503, 504].includes(Number(d.status)) ||
        (typeof d.message === "string" &&
          /network|fetch|unreachable|failed|503|502|504|connecter|connexion|unavailable|service|hors ligne|offline/i.test(
            d.message
          ));
      const isIgnoredOffline = (isMessagingOrAlerts || isMapData) && isOfflineOrNetwork;

      if (
        isAuthMe ||
        isBackgroundPoll ||
        isDuplicateAlert ||
        isAgentProfileByMatricule ||
        isActionPolicyCheck ||
        isStaleMessaging404 ||
        isIgnoredOffline
      ) {
        return;
      }

      // Ignorer les 401 hors login (gérés par AuthContext / SessionLockOverlay)
      if (Number(d.status) === 401 && !isLoginRequest(url)) {
        return;
      }

      const loginRefusal = isLoginRefusalView(d);
      const accessDenied = isAccessDeniedView(d);
      const sessionExpired = isSessionExpiredView(d);

      const rawMsgCleaned =
        typeof d.message === "string"
          ? d.message
              .replace(/^\s*(?:Erreur\s*\(?\d{3}\)?|HTTP\s+\d{3}|\d{3})\s*[:\-\u2013]\s*/i, "")
              .trim()
          : "";

      const isConnectionError =
        (typeof navigator !== "undefined" && !navigator.onLine) ||
        d.status === 0 ||
        /pas de connexion|hors[\s-]ligne|offline|failed to fetch|networkerror|network request failed|err_internet_disconnected|impossible de se connecter|vérifiez votre connexion/i.test(
          rawMsgCleaned
        );

      const title = (() => {
        if (isConnectionError) return "Problème de connexion";
        if (loginRefusal) return "Connexion impossible";
        if (accessDenied) return "Accès refusé";
        if (sessionExpired) return "Session expirée";
        if (!d.status) return "Erreur";
        if (d.status === 400 || d.status === 422) return "Requête invalide";
        if (d.status === 404) return "Ressource introuvable";
        if (d.status === 408) return "Délai d'attente dépassé";
        if (d.status === 409) return "Conflit";
        if (d.status === 413) return "Fichier trop volumineux";
        if (d.status === 429) return "Trop de tentatives";
        if (d.status >= 500) return "Incident technique";
        return "Erreur";
      })();

      const bodyText = (() => {
        if (isConnectionError) {
          return "Vérifiez votre connexion Internet puis réessayez.";
        }
        // Par sécurité : aucune précision sur les identifiants, rôles ou fonctions lors d'un refus d'accès/login
        if (loginRefusal || accessDenied) {
          return undefined;
        }
        if (sessionExpired) {
          return "Reconnectez-vous depuis la page de connexion, puis réessayez.";
        }
        if (d.status && d.status >= 500) {
          return "Une difficulté temporaire est survenue. Veuillez réessayer.";
        }
        const hasRoleOrPrivilegeLeak =
          /\b(super[\s_-]*admin(?:istrateur)?|administrateur|admin|r[oô]le|fonction|privil[eè]ge|réserv[eé]e?\s+au(?:x)?|agent|chasseur|guide|observateur|cadre|secteur)\b/i.test(
            rawMsgCleaned
          );
        if (
          rawMsgCleaned &&
          !hasRoleOrPrivilegeLeak &&
          !/<(!doctype|html|head|body|title|h1|p)\b/i.test(rawMsgCleaned)
        ) {
          return rawMsgCleaned;
        }
        if (d.status === 404) {
          return "La ressource demandée est introuvable ou n'est plus disponible.";
        }
        return "Une erreur est survenue lors du traitement de votre requête.";
      })();

      // Déduplication par clé stable (évite l'empilement de 5 toasts identiques lors d'une coupure réseau)
      const dedupeId = isConnectionError
        ? "scodi-network-error"
        : `scodi-api-err-${d.status ?? "err"}-${title}`;

      toast.error(title, {
        id: dedupeId,
        description: bodyText,
        duration: 5000,
      });
    };

    window.addEventListener("apiRefusal", handler as EventListener);
    return () => {
      window.removeEventListener("apiRefusal", handler as EventListener);
    };
  }, []);

  return null;
}
