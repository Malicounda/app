import { resolveDomainConfig } from "@/lib/domainConfig";
import { apiRequest } from "@/lib/queryClient";
import { getClientChannel, isCapacitorNative } from "@/utils/environment";
import {
  PORTAL_DOMAINS_QUERY_KEY,
  resolveDomainLoginTarget,
  type DomainLoginTarget,
  type PortalDomaine,
} from "@/utils/getLoginRoute";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

export { resolveDomainLoginTarget, type DomainLoginTarget, type PortalDomaine };

const PORTAL_DOMAINS_CACHE_KEY = "scodi_portal_domains_cache_v1";

function readCachedPortalDomains(): PortalDomaine[] | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(PORTAL_DOMAINS_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as PortalDomaine[];
    }
  } catch {
    // ignore
  }
  return undefined;
}

function writeCachedPortalDomains(domains: PortalDomaine[]): void {
  if (typeof window === "undefined") return;
  try {
    if (Array.isArray(domains) && domains.length > 0) {
      localStorage.setItem(PORTAL_DOMAINS_CACHE_KEY, JSON.stringify(domains));
    }
  } catch {
    // ignore
  }
}

/**
 * Hook partagé pour les pages publiques (Accueil et Connexion) :
 * - Récupère les domaines actifs du système (/api/domaines/public/active)
 * - Hydrate instantanément depuis localStorage (0 ms au retour sur l'APK) puis revalide en arrière-plan
 * - Filtre ceux marqués visibles dans la colonne "Affichage" (isVisible !== false)
 * - Détermine si le portail est en mode "domaine unique visible" (redirection directe + masquage du bouton Retour)
 */
export function usePortalDomains() {
  const cachedInitial = useMemo(() => readCachedPortalDomains(), []);
  const { data, isLoading, isError } = useQuery<PortalDomaine[]>({
    queryKey: PORTAL_DOMAINS_QUERY_KEY,
    queryFn: async () => {
      const fresh = await apiRequest<PortalDomaine[]>({
        url: "/api/domaines/public/active",
        method: "GET",
        silent: true,
      });
      if (Array.isArray(fresh)) {
        writeCachedPortalDomains(fresh);
      }
      return fresh;
    },
    initialData: cachedInitial,
    initialDataUpdatedAt: cachedInitial ? 0 : undefined,
    retry: false,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

  const activeDomaines = useMemo(
    () => (Array.isArray(data) ? data.filter((d) => d && d.isActive !== false) : []),
    [data]
  );

  const visibleDomaines = useMemo(
    () => activeDomaines.filter((d) => d.isVisible !== false),
    [activeDomaines]
  );

  const singleVisibleDomain = useMemo(
    () => (!isLoading && !isError && visibleDomaines.length === 1 ? visibleDomaines[0] : null),
    [isLoading, isError, visibleDomaines]
  );

  const isSingleDomainPortal = Boolean(singleVisibleDomain);
  const canShowBackToModules = !isLoading && (isError || visibleDomaines.length > 1);

  const findDomaineByKeyOrName = (domainKeyOrName: string): PortalDomaine | undefined => {
    const q = String(domainKeyOrName || "").trim().toLowerCase();
    if (!q) return undefined;
    return activeDomaines.find((d) => {
      const cfg = resolveDomainConfig(d.nomDomaine, d.codeSlug);
      return (
        cfg?.key === q ||
        d.nomDomaine.trim().toLowerCase() === q ||
        d.codeSlug.trim().toLowerCase() === q
      );
    });
  };

  const currentChannel = getClientChannel();

  /**
   * Indique si l'auto-inscription publique est activée pour un domaine donné sur le canal courant (web | desktop | apk).
   * Tant que le chargement est en cours, retourne false pour éviter tout clignotement du lien.
   */
  const isDomainRegistrationEnabled = (domainKeyOrName: string): boolean => {
    if (isLoading) return false;
    if (isError) return true;
    const matched = findDomaineByKeyOrName(domainKeyOrName);
    if (!matched || matched.isActive === false) {
      return false;
    }
    if (currentChannel === "desktop") {
      return (matched.allowSelfRegistrationDesktop ?? matched.allowSelfRegistration) !== false;
    }
    if (currentChannel === "apk") {
      return (matched.allowSelfRegistrationApk ?? matched.allowSelfRegistration) !== false;
    }
    return matched.allowSelfRegistration !== false;
  };

  /**
   * Indique si le lien "Mot de passe oublié ?" est activé pour un domaine donné sur le canal courant (web | desktop | apk).
   * Pour le portail SYSTEM (sans ligne dédiée par défaut), reste autorisé sauf si un domaine SYSTEM le désactive.
   */
  const isDomainPasswordResetEnabled = (domainKeyOrName: string): boolean => {
    if (isLoading) {
      // Sur APK natif sans cache préalable, afficher immédiatement (le serveur valide toujours la politique par canal)
      return isCapacitorNative();
    }
    if (isError) return true;
    const matched = findDomaineByKeyOrName(domainKeyOrName);
    if (!matched) {
      return String(domainKeyOrName || "").trim().toLowerCase() === "system";
    }
    if (matched.isActive === false) {
      return false;
    }
    if (currentChannel === "desktop") {
      return (matched.allowPasswordResetDesktop ?? matched.allowPasswordReset) !== false;
    }
    if (currentChannel === "apk") {
      return (matched.allowPasswordResetApk ?? matched.allowPasswordReset) !== false;
    }
    return matched.allowPasswordReset !== false;
  };

  /**
   * Indique si l'accès via navigateur Web classique est autorisé pour un domaine donné.
   * Retourne true en cas d'erreur réseau transitoire afin de ne jamais bloquer la prod.
   */
  const isDomainWebEnabled = (domainKeyOrName: string): boolean => {
    if (isError) return true;
    if (isLoading) return true;
    const matched = findDomaineByKeyOrName(domainKeyOrName);
    if (!matched) {
      if (activeDomaines.length === 0) return true;
      return activeDomaines.some((d) => d.allowWeb !== false);
    }
    return matched.isActive !== false && matched.allowWeb !== false;
  };

  /**
   * Indique si TOUS les domaines visibles (ou actifs) ont désactivé l'accès Web.
   */
  const areAllVisibleDomainsWebDisabled = useMemo(() => {
    if (isLoading || isError) return false;
    const scope = visibleDomaines.length > 0 ? visibleDomaines : activeDomaines;
    if (scope.length === 0) return false;
    return scope.every((d) => d.allowWeb === false);
  }, [isLoading, isError, visibleDomaines, activeDomaines]);

  /**
   * Détermine si une route publique/connexion donnée doit afficher la page de maintenance
   * sur un navigateur Web classique (jamais appliqué sur APK ni Electron).
   */
  const isPathWebDisabled = (pathname: string): boolean => {
    if (isLoading || isError) return false;
    const cleanPath = (pathname || "/").split("?")[0].split("#")[0].toLowerCase() || "/";

    if (
      cleanPath === "/login" ||
      cleanPath === "/select-profile" ||
      cleanPath === "/register" ||
      cleanPath === "/permit-simple" ||
      cleanPath === "/chasse"
    ) {
      return !isDomainWebEnabled("chasse");
    }
    if (cleanPath === "/alerte-login" || cleanPath === "/alerte" || cleanPath === "/alertes") {
      return !isDomainWebEnabled("alerte");
    }
    if (cleanPath === "/reboisement-login" || cleanPath === "/reboisement-pepinieres") {
      return !isDomainWebEnabled("reboisement");
    }
    if (cleanPath === "/cites-login") {
      return !isDomainWebEnabled("cites");
    }
    if (cleanPath === "/produits-forestiers") {
      return !isDomainWebEnabled("produits_forestiers");
    }
    if (cleanPath === "/" || cleanPath === "/connexion" || cleanPath === "/a-propos") {
      return areAllVisibleDomainsWebDisabled;
    }
    return false;
  };

  return {
    activeDomaines,
    visibleDomaines,
    singleVisibleDomain,
    isSingleDomainPortal,
    canShowBackToModules,
    isDomainRegistrationEnabled,
    isDomainPasswordResetEnabled,
    isDomainWebEnabled,
    areAllVisibleDomainsWebDisabled,
    isPathWebDisabled,
    isLoading,
    isError,
  };
}
