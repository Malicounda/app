import {
  afterLoginRefreshAll,
  afterLogoutClearAll,
  apiRequest,
} from "@/lib/queryClient";
import { getHomePage, isUserSuperAdmin } from "@/utils/navigation";
import React from "react";
import { useLocation } from "wouter";
import {
  setPreference,
  getPreference,
  removePreference,
  clearAllPreferences,
} from "@/utils/preferences";
import { resolveApiUrl } from "@/utils/environment";
import { getLoginRoute, resolveLogoutRedirectRoute } from "@/utils/getLoginRoute";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import {
  clearOpaqueRouteMap,
  hasOpaqueRouteMap,
  hydrateOpaqueRouteMapFromPreferences,
  setOpaqueRouteMap,
} from "@/lib/opaqueRouter";
import { getPendingHarvestCount, wipeCarnetOfflineData } from "@/lib/carnetOfflineDb";
import { clearAllOfflineSnapshots } from "@/lib/offlineSnapshotCache";
import {
  clearOfflineUnlockVerifier,
  isOfflineSessionUnlockSupported,
  saveOfflineUnlockVerifier,
} from "@/lib/offlineSessionUnlock";
import {
  collectClientDeviceInfo,
  notifyUpdateRecommended,
  syncClientScreenProtection,
} from "@/lib/deviceSecurityClient";
import type { SessionRouteMap } from "@shared/opaqueRoutes";

/* =========================
   USER TYPE (FIX BUILD ERROR)
========================= */
interface User {
  id: number;
  username: string;
  firstName: string;
  lastName: string;
  role: string;

  isSuperAdmin?: boolean;
  isDefaultRole?: boolean;
  isSupervisorRole?: boolean;

  type?: "regional" | "secteur";

  email: string;
  phone: string;

  grade?: string | null;
  genre?: string | null;
  matricule?: string | null;

  roleMetierCode?: string | null;
  roleMetierLabel?: string | null;
  territorialScope?: "national" | "regional" | "departemental" | "arrondissement" | null;
  pilotageDomains?: string[];

  region?: string;

  zone?: string;
  departement?: string;
  commune?: string;
  arrondissement?: string;

  hunterId?: number;
  guideId?: number;

  licenseNumber?: string;
  experience?: number;

  hunter?: {
    id: number;
    firstName: string;
    lastName: string;
    idNumber: string;
    dateOfBirth: string;
    phone: string;
    address: string;
    region: string;
    experience: number;
    profession: string;
    category: string;
    weaponType?: string;
    weaponBrand?: string;
    weaponReference?: string;
    weaponCaliber?: string;
    weaponOtherDetails?: string;
  };
}

export interface PendingTwoFactorState {
  challengeToken: string;
  method: "totp" | "email";
  maskedEmail: string | null;
  expiresInSeconds: number;
  message?: string;
}

/* ========================= */
interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  authInitialized: boolean;
  serverUnavailable: boolean;
  lastSuccessfulAuthSync: string | null;
  pendingTwoFactor: PendingTwoFactorState | null;

  login: (
    identifier: string,
    password?: string
  ) => Promise<{ requiresTwoFactor?: boolean } | void>;
  verifyTwoFactor: (code: string) => Promise<{ usedBackupCode?: boolean }>;
  resendTwoFactorOtp: () => Promise<string>;
  cancelTwoFactor: () => void;

  logout: () => Promise<void>;
  forceLogout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  error: string | null;
}

/* ========================= */
const defaultContext: AuthContextType = {
  user: null,
  isAuthenticated: false,
  isLoading: true,
  authInitialized: false,
  serverUnavailable: false,
  lastSuccessfulAuthSync: null,
  pendingTwoFactor: null,
  login: async () => { },
  verifyTwoFactor: async () => ({ usedBackupCode: false }),
  resendTwoFactorOtp: async () => "",
  cancelTwoFactor: () => { },
  logout: async () => { },
  forceLogout: async () => { },
  refreshUser: async () => { },
  error: null,
};

const AuthContext = React.createContext<AuthContextType>(defaultContext);

export function useAuth() {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

/* ========================= */
const SESSION_KEY = "scodi_session";
const SYNC_KEY = "lastSuccessfulAuthSync";

/* ========================= */
async function saveSession(u: User) {
  try {
    await setPreference(
      SESSION_KEY,
      JSON.stringify({
        id: u.id,
        role: u.role,
        type: u.type,
        isSuperAdmin: u.isSuperAdmin,
        isSupervisorRole: u.isSupervisorRole,
        isDefaultRole: u.isDefaultRole,
        firstName: u.firstName,
        lastName: u.lastName,
        username: u.username,
        email: u.email,
        phone: u.phone,
        guideId: u.guideId,
        hunterId: u.hunterId,
        region: u.region,
        departement: u.departement,
        commune: u.commune,
        arrondissement: u.arrondissement,
        roleMetierCode: u.roleMetierCode,
        roleMetierLabel: u.roleMetierLabel,
        territorialScope: u.territorialScope,
        pilotageDomains: u.pilotageDomains,
        grade: u.grade,
        matricule: u.matricule,
      })
    );
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);   }
}

async function clearSession() {
  try {
    clearOfflineUnlockVerifier();
    localStorage.removeItem("scodi_session_lock_state");
    localStorage.removeItem("scodi_last_activity_at");
    await clearOpaqueRouteMap();
    await clearAllPreferences([
      SESSION_KEY,
      "token",
      "userRole",
      "userRegion",
      SYNC_KEY,
    ]);
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);   }
}

/* ========================= */
export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [user, setUser] = React.useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [authInitialized, setAuthInitialized] = React.useState(false);
  const [serverUnavailable, setServerUnavailable] = React.useState(false);
  const [lastSuccessfulAuthSync, setLastSuccessfulAuthSync] =
    React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pendingTwoFactor, setPendingTwoFactor] =
    React.useState<PendingTwoFactorState | null>(null);

  const isLoggingOutRef = React.useRef(false);
  const pendingTwoFactorPasswordRef = React.useRef<string | undefined>(undefined);

  const [, setLocation] = useLocation();
  const { subscribe: subscribePush } = usePushNotifications();

  /* ========================= */
  const refreshUser = async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }
    try {
      const response = await apiRequest<User & { routeMap?: SessionRouteMap }>({
        url: "/api/auth/me",
        method: "GET",
        silent: true,
      });

      if (response && response.id && response.role) {
        if (response.routeMap) {
          await setOpaqueRouteMap(response.id, response.routeMap);
        }
        // Ne jamais écraser un SuperAdmin en admin classique sur une réponse partielle/transitoire
        setUser((prev) => {
          const merged: User =
            prev && prev.id === response.id && isUserSuperAdmin(prev) && typeof response.isSuperAdmin !== "boolean"
              ? { ...response, isSuperAdmin: true }
              : response;
          void saveSession(merged);
          return merged;
        });
        setIsAuthenticated(true);
        import("@/lib/pwaUtils").then(({ syncPendingRequests }) => {
          syncPendingRequests().catch(err => {
            if (import.meta.env.DEV) console.warn('[AuthContext] syncPendingRequests background run error:', err);
          });
        }).catch(() => {});
      }
    } catch (e) {
      if (import.meta.env.DEV) console.warn("[AuthContext] Erreur lors du refreshUser (ex: token expiré)", e);
    }
  };

  /* ========================= */
  const finalizeAuthenticatedLogin = async (
    response: {
      user?: User;
      token?: string;
      routeMap?: SessionRouteMap;
      update_recommended?: boolean;
    },
    password?: string
  ) => {
    if (response?.update_recommended) {
      notifyUpdateRecommended(true);
    }

    if (import.meta.env.DEV) console.log("[AuthContext] Backend Response:", { status: 200, data: { ...response, token: "[REDACTED]" } });
    if (response?.token) {
      if (import.meta.env.DEV) console.log("[AuthContext] Token reçu: (redacted)");
    }

    if (!response?.user) throw new Error("Utilisateur invalide");

    if (response.token) {
      localStorage.setItem("token", response.token);
      await setPreference("token", response.token);
    }

    if (response.routeMap && response.user?.id) {
      await setOpaqueRouteMap(response.user.id, response.routeMap);
    }

    try {
      localStorage.removeItem("scodi_session_lock_state");
      localStorage.setItem("scodi_last_activity_at", String(Date.now()));
    } catch {}

    // Changement de compte sur le même appareil : purger les données carnet et pièces sensibles du compte précédent
    try {
      const prevSessionStr = await getPreference(SESSION_KEY);
      if (prevSessionStr) {
        const prevUser = JSON.parse(prevSessionStr);
        if (prevUser?.id && Number(prevUser.id) !== Number(response.user.id)) {
          clearOfflineUnlockVerifier();
          await wipeCarnetOfflineData();
          clearAllOfflineSnapshots();
        }
      }
    } catch {}

    // Desktop Chasse : enregistrer une empreinte PBKDF2 salée (jamais en clair) pour autoriser
    // le déverrouillage de l'écran de verrouillage si la connexion Internet est coupée.
    if (isOfflineSessionUnlockSupported()) {
      const unlockSecret =
        (password && password.trim()) ||
        ((response.user.isDefaultRole || response.user.isSupervisorRole)
          ? String(response.user.matricule || "").trim()
          : "");
      if (unlockSecret) {
        void saveOfflineUnlockVerifier(response.user.id, unlockSecret);
      }
    }

    const isSuperAdmin = isUserSuperAdmin(response.user);

    let homePage: string;

    if (isSuperAdmin) {
      await removePreference("domain");
      homePage = "/superadmin/agents";
    } else {
      homePage = getHomePage(
        response.user.role,
        response.user.type,
        (response.user as any)?.isSuperAdmin,
        (response.user as any)?.isDefaultRole,
        (response.user as any)?.isSupervisorRole,
        response.user
      );
    }

    // Positionner l'URL cible AVANT de publier l'état utilisateur pour éviter tout flash 404
    // lorsqu'une ancienne URL opaque (/c/<uuid-expiré>) était encore dans la barre d'adresse.
    setLocation(homePage, { replace: true });
    setUser(response.user);
    setIsAuthenticated(true);
    setAuthInitialized(true);

    // Appliquer immédiatement la politique anti-capture native (Electron / APK)
    void syncClientScreenProtection(Boolean((response.user as any)?.allow_screenshots));

    await saveSession(response.user);

    import("@/lib/pwaUtils").then(({ syncPendingRequests }) => {
      syncPendingRequests().catch(err => {
        if (import.meta.env.DEV) console.warn('[AuthContext] syncPendingRequests background run error:', err);
      });
    }).catch(() => {});

    // Reprendre l'outbox carnet si elle était en pause sur 401
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('carnet-auth-resumed'));
    }

    // S'abonner aux notifications push silencieusement
    subscribePush().catch(err => console.warn('Erreur push auth:', err));

    setLocation(homePage, { replace: true });
  };

  /* ========================= */
  const login = async (
    identifier: string,
    password?: string
  ): Promise<{ requiresTwoFactor?: boolean } | void> => {
    setError(null);
    setIsLoading(true);

    try {
      if (import.meta.env.DEV) console.log(`[AuthContext] Envoi POST /api/auth/login, identifier=${identifier}, domain=${localStorage.getItem("domain")}`);
      const deviceInfo = await collectClientDeviceInfo().catch(() => null);
      const response = await apiRequest<{
        requiresTwoFactor?: boolean;
        method?: "totp" | "email";
        challengeToken?: string;
        maskedEmail?: string | null;
        expiresInSeconds?: number;
        message?: string;
        user?: User;
        token?: string;
        routeMap?: SessionRouteMap;
        update_recommended?: boolean;
      }>({
        url: "/api/auth/login",
        method: "POST",
        data: {
          identifier,
          password,
          domain: localStorage.getItem("domain") || undefined,
          ...(deviceInfo ? { device_info: deviceInfo } : {}),
        },
      });

      if (response?.requiresTwoFactor && response?.challengeToken) {
        pendingTwoFactorPasswordRef.current = password;
        setPendingTwoFactor({
          challengeToken: response.challengeToken,
          method: response.method === "email" ? "email" : "totp",
          maskedEmail: response.maskedEmail ?? null,
          expiresInSeconds: Number(response.expiresInSeconds || 300),
          message: response.message,
        });
        return { requiresTwoFactor: true };
      }

      await finalizeAuthenticatedLogin(response, password);
    } catch (err: any) {
      if (import.meta.env.DEV) console.error("[AuthContext] Erreur détaillée backend:", err);
      if (err.response) {
        if (import.meta.env.DEV) console.error("[AuthContext] Status HTTP:", err.response.status, err.response.data);
      }
      setError(err.message || "Erreur connexion");
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  /* ========================= */
  const verifyTwoFactor = async (code: string): Promise<{ usedBackupCode?: boolean }> => {
    if (!pendingTwoFactor?.challengeToken) {
      throw new Error("Session de vérification 2FA introuvable. Veuillez vous reconnecter.");
    }
    const deviceInfo = await collectClientDeviceInfo().catch(() => null);
    const response = await apiRequest<{
      user: User;
      token: string;
      routeMap?: SessionRouteMap;
      update_recommended?: boolean;
      usedBackupCode?: boolean;
    }>({
      url: "/api/auth/login/verify-2fa",
      method: "POST",
      silent: true,
      data: {
        challengeToken: pendingTwoFactor.challengeToken,
        code: String(code || "").trim(),
        ...(deviceInfo ? { device_info: deviceInfo } : {}),
      },
    });

    const savedPassword = pendingTwoFactorPasswordRef.current;
    pendingTwoFactorPasswordRef.current = undefined;
    setPendingTwoFactor(null);
    await finalizeAuthenticatedLogin(response, savedPassword);
    return { usedBackupCode: Boolean(response?.usedBackupCode) };
  };

  const resendTwoFactorOtp = async (): Promise<string> => {
    if (!pendingTwoFactor?.challengeToken) {
      throw new Error("Session de vérification 2FA introuvable.");
    }
    const response = await apiRequest<{ message?: string }>({
      url: "/api/auth/login/resend-2fa-otp",
      method: "POST",
      silent: true,
      data: { challengeToken: pendingTwoFactor.challengeToken },
    });
    return response?.message || "Un nouveau code de vérification a été envoyé.";
  };

  const cancelTwoFactor = () => {
    pendingTwoFactorPasswordRef.current = undefined;
    setPendingTwoFactor(null);
  };

  /* ========================= */
  const performLogout = async (force: boolean) => {
    if (isLoggingOutRef.current) return;

    // Bloquer et avertir si des prélèvements hors-ligne ne sont pas encore synchronisés
    if (!force) {
      try {
        const pendingCount = await getPendingHarvestCount();
        if (pendingCount > 0) {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('carnet-logout-blocked', { detail: { pendingCount } })
            );
          }
          return;
        }
      } catch {}
    }

    isLoggingOutRef.current = true;
    setIsLoading(true);

    try {
      // Vider les tables locales du carnet et le cache /api/attachments des documents sensibles
      await wipeCarnetOfflineData().catch(() => {});

      // Résoudre la route exacte selon l'état des domaines (1 domaine visible => sa page login)
      // AVANT de vider le cache React Query et la session locale.
      const targetRoute = await resolveLogoutRedirectRoute().catch(() => getLoginRoute());

      const controller = new AbortController();
      const timerId = window.setTimeout(() => controller.abort(), 2000);
      try {
        let token: string | null = null;
        try {
          token = localStorage.getItem("token") || sessionStorage.getItem("token");
        } catch {
          token = null;
        }
        await fetch(resolveApiUrl("/api/auth/logout"), {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: controller.signal,
        });
      } catch (e) {
        if (import.meta.env.DEV) console.warn("Logout API failed (ignored)", e);
      } finally {
        window.clearTimeout(timerId);
      }

      // Basculer SYNCHRONEMENT sur la route publique AVANT de vider la table d'itinéraires opaques (/c/<uuid>)
      // pour empêcher tout flash 404 intermédiaire dans Wouter (Web & APK).
      try {
        if (typeof window !== "undefined") {
          window.history.replaceState(null, "", targetRoute);
        }
      } catch {}
      setLocation(targetRoute, { replace: true });
      await clearSession();
      await afterLogoutClearAll();

      setUser(null);
      setIsAuthenticated(false);
      // Réactiver la protection anti-capture par défaut à la déconnexion
      void syncClientScreenProtection(false);
      try {
        if (typeof window !== "undefined") {
          window.history.replaceState(null, "", targetRoute);
        }
      } catch {}
      setLocation(targetRoute, { replace: true });
      if (typeof window !== "undefined") {
        window.setTimeout(() => {
          const cur = window.location.pathname + window.location.search;
          if (cur !== targetRoute) {
            window.location.replace(targetRoute);
          }
        }, 60);
      }
    } finally {
      isLoggingOutRef.current = false;
      setIsLoading(false);
    }
  };

  const logout = () => performLogout(false);
  const forceLogout = () => performLogout(true);

  /* ========================= */
  React.useEffect(() => {
    const init = async () => {
      try {
        const token = await getPreference("token");
        const savedSessionStr = await getPreference(SESSION_KEY);
        const hasLocalAuth = Boolean(token || savedSessionStr);

        if (hasLocalAuth) {
          await hydrateOpaqueRouteMapFromPreferences();

          let savedUser: User | null = null;
          if (savedSessionStr) {
            try {
              savedUser = JSON.parse(savedSessionStr);
            } catch (e) {
              if (import.meta.env.DEV) console.warn("Optimistic session load failed", e);
            }
          }

          const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;

          if (!isOnline) {
            // Hors-ligne : hydratation locale immédiate pour préserver le carnet hors-ligne
            if (savedUser) {
              setUser(savedUser);
              setIsAuthenticated(true);
              void syncClientScreenProtection(Boolean((savedUser as any)?.allow_screenshots));
            }
          } else {
            // En ligne : vérifier la session avant d'afficher le tableau de bord pour éviter tout flash d'écran expiré
            let verifiedStatus: "ok" | "expired" | "unreachable" = "unreachable";
            let expiredCode: string | undefined;
            let expiredMessage: string | undefined;

            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 2500);
              try {
                const headers = new Headers();
                headers.append("Accept", "application/json");
                const localToken =
                  token ||
                  (typeof window !== "undefined" ? localStorage.getItem("token") : null);
                if (localToken && localToken !== "null" && localToken !== "undefined") {
                  headers.append("Authorization", `Bearer ${localToken}`);
                }
                try {
                  const domain = localStorage.getItem("domain");
                  if (domain) headers.append("X-Domain", domain);
                } catch {}

                const res = await fetch(resolveApiUrl("/api/auth/me"), {
                  method: "GET",
                  headers,
                  credentials: "include",
                  signal: controller.signal,
                });

                if (res.status === 401) {
                  verifiedStatus = "expired";
                  try {
                    const body = await res.json();
                    expiredCode = body?.code;
                    expiredMessage = body?.message;
                  } catch {}
                } else if (res.ok) {
                  const meData = (await res.json()) as User & { routeMap?: SessionRouteMap };
                  if (meData && meData.id && meData.role) {
                    verifiedStatus = "ok";
                    if (meData.routeMap) {
                      await setOpaqueRouteMap(meData.id, meData.routeMap);
                    }
                    const merged: User =
                      savedUser &&
                      savedUser.id === meData.id &&
                      isUserSuperAdmin(savedUser) &&
                      typeof meData.isSuperAdmin !== "boolean"
                        ? { ...meData, isSuperAdmin: true }
                        : meData;
                    void saveSession(merged);
                    void syncClientScreenProtection(Boolean((merged as any)?.allow_screenshots));
                    setUser(merged);
                    setIsAuthenticated(true);
                    import("@/lib/pwaUtils")
                      .then(({ syncPendingRequests }) => {
                        syncPendingRequests().catch(() => {});
                      })
                      .catch(() => {});
                  }
                }
              } finally {
                clearTimeout(timeoutId);
              }
            } catch {
              verifiedStatus = "unreachable";
            }

            if (verifiedStatus === "expired") {
              // Session expirée ou révoquée : nettoyer immédiatement sans jamais afficher l'écran précédent
              try {
                localStorage.removeItem("token");
                localStorage.removeItem("scodi_session_lock_state");
                localStorage.removeItem("scodi_session_lock_user_id");
                localStorage.removeItem("scodi_last_activity_at");
                if (expiredCode === "SESSION_REPLACED" || expiredCode === "SESSION_REVOKED") {
                  localStorage.setItem(
                    "sessionExpiredTitle",
                    expiredCode === "SESSION_REPLACED"
                      ? "Connexion sur un autre appareil"
                      : "Session révoquée"
                  );
                  if (expiredMessage) {
                    localStorage.setItem("sessionExpiredMessage", expiredMessage);
                  }
                }
              } catch {}

              const targetRoute = await resolveLogoutRedirectRoute().catch(() => getLoginRoute());
              await clearSession();
              await afterLogoutClearAll();
              setUser(null);
              setIsAuthenticated(false);

              try {
                const currentPath = window.location.pathname;
                const publicPaths = [
                  "/login",
                  "/connexion",
                  "/register",
                  "/produits-forestiers",
                  "/reboisement-login",
                  "/alerte-login",
                  "/cites-login",
                  "/verify/cites",
                ];
                const isAlreadyPublic =
                  currentPath === "/" || publicPaths.some((p) => currentPath.startsWith(p));
                if (!isAlreadyPublic) {
                  window.history.replaceState(null, "", targetRoute);
                  setLocation(targetRoute, { replace: true });
                }
              } catch {}
            } else if (verifiedStatus === "unreachable" && savedUser) {
              // Serveur momentanément injoignable ou démarrage à froid : conserver l'accès local et resynchroniser en arrière-plan
              setUser(savedUser);
              setIsAuthenticated(true);
              void syncClientScreenProtection(Boolean((savedUser as any)?.allow_screenshots));
              const isOpaqueBoot =
                typeof window !== "undefined" &&
                window.location.pathname.startsWith("/c/") &&
                !hasOpaqueRouteMap();
              if (isOpaqueBoot) {
                await refreshUser().catch((err) => {
                  if (import.meta.env.DEV) console.error(err);
                });
              } else {
                refreshUser().catch((err) => {
                  if (import.meta.env.DEV) console.error(err);
                });
              }
            }
          }
        }
      } finally {
        setAuthInitialized(true);
        setIsLoading(false);
      }
    };

    init();
  }, []);

  /* === Gestion propre de l'expiration de session (style Facebook) === */
  /* Quand n'importe quelle requête API reçoit un 401, on émet un événement
     'sessionExpired'. Ce listener fait un logout propre au lieu d'afficher
     une page blanche. Debounce pour éviter les redirections multiples. */
  React.useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const handleSessionExpired = (event?: Event) => {
      // Ne pas traiter si déjà en cours de déconnexion
      if (isLoggingOutRef.current) return;

      // Ne pas traiter si l'utilisateur n'est pas connecté (ex: login en cours)
      if (!user) return;

      const detail = (event as CustomEvent<{ code?: string; message?: string }> | undefined)?.detail;
      const reasonCode = detail?.code;
      const expiredTitle =
        reasonCode === 'SESSION_REPLACED'
          ? 'Connexion sur un autre appareil'
          : reasonCode === 'SESSION_REVOKED'
          ? 'Session révoquée'
          : 'Session expirée';
      const expiredMessage =
        detail?.message ||
        (reasonCode === 'SESSION_REPLACED'
          ? "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur."
          : reasonCode === 'SESSION_REVOKED'
          ? 'Votre session a été fermée ou révoquée. Veuillez vous reconnecter.'
          : 'Votre session a expiré. Veuillez vous reconnecter.');

      // Ignorer les routes publiques (login, register, etc.)
      try {
        const currentPath = window.location.pathname;
        const publicPaths = ['/login', '/connexion', '/register', '/produits-forestiers', '/reboisement-login', '/alerte-login', '/cites-login', '/verify/cites'];
        if (currentPath === '/' || publicPaths.some(p => currentPath.startsWith(p))) return;
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

      // Debounce court : plusieurs requêtes 401 en même temps -> un seul logout immédiat sans flash visuel
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        if (isLoggingOutRef.current) return;
        isLoggingOutRef.current = true;
        setIsLoading(true);
        setUser(null);
        setIsAuthenticated(false);
        try {
          if (import.meta.env.DEV) console.log("[AuthContext] Session expirée détectée -> logout propre");

          const targetRoute = await resolveLogoutRedirectRoute().catch(() => getLoginRoute());

          // Stocker un titre et un message explicites pour les afficher sur la page de login
          try {
            localStorage.setItem("sessionExpiredTitle", expiredTitle);
            localStorage.setItem("sessionExpiredMessage", expiredMessage);
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

          // Rediriger SYNCHRONEMENT sur la page publique AVANT de purger la routeMap opaque (/c/...) pour éviter tout flash 404
          try {
            if (typeof window !== "undefined") {
              window.history.replaceState(null, "", targetRoute);
            }
          } catch {}
          setLocation(targetRoute, { replace: true });

          // Nettoyer le token, les drapeaux de verrouillage d'inactivité et la session (sans toucher à la file hors-ligne pendingSync)
          try {
            localStorage.removeItem("token");
            localStorage.removeItem("scodi_session_lock_state");
            localStorage.removeItem("scodi_session_lock_user_id");
            localStorage.removeItem("scodi_last_activity_at");
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
          await clearSession();
          await afterLogoutClearAll();

          try {
            if (typeof window !== "undefined") {
              window.history.replaceState(null, "", targetRoute);
            }
          } catch {}
          setLocation(targetRoute, { replace: true });
        } finally {
          isLoggingOutRef.current = false;
          setIsLoading(false);
        }
      }, 50);
    };

    window.addEventListener('sessionExpired', handleSessionExpired);
    return () => {
      window.removeEventListener('sessionExpired', handleSessionExpired);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [user]);

  /* ========================= */
  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isLoading,
        authInitialized,
        serverUnavailable,
        lastSuccessfulAuthSync,
        pendingTwoFactor,
        login,
        verifyTwoFactor,
        resendTwoFactorOtp,
        cancelTwoFactor,
        logout,
        forceLogout,
        refreshUser,
        error,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}