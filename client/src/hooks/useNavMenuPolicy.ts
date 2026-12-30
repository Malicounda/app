import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { isUserSuperAdmin } from "@/utils/navigation";
import { findNavPageKeyForPath } from "@shared/navMenuCatalog";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

export const NAV_MENU_POLICY_ME_QUERY_KEY = ["/api/domaines/nav-menu/me"] as const;

type NavMenuPolicyMeResponse = {
  disabledKeys: string[];
  lockedKeys?: string[];
  roleKey: string;
  activeDomains?: string[];
};

export function useNavMenuPolicy() {
  const { user, isAuthenticated } = useAuth();
  const isSA = isUserSuperAdmin(user);

  // Règles déjà embarquées dans /api/auth/login et /api/auth/me -> zéro flash au premier rendu !
  const embeddedKeys = Array.isArray((user as any)?.disabledNavKeys)
    ? ((user as any).disabledNavKeys as string[])
    : undefined;
  const embeddedLockedKeys = Array.isArray((user as any)?.lockedNavKeys)
    ? ((user as any).lockedNavKeys as string[])
    : undefined;

  const { data, isLoading, isFetched } = useQuery<NavMenuPolicyMeResponse>({
    queryKey: [...NAV_MENU_POLICY_ME_QUERY_KEY, user?.id ?? null],
    queryFn: () =>
      apiRequest<NavMenuPolicyMeResponse>({
        url: "/api/domaines/nav-menu/me",
        method: "GET",
        silent: true,
      }),
    enabled: Boolean(isAuthenticated && user && !isSA),
    initialData:
      embeddedKeys !== undefined
        ? { disabledKeys: embeddedKeys, lockedKeys: embeddedLockedKeys ?? [], roleKey: "" }
        : undefined,
    initialDataUpdatedAt: embeddedKeys !== undefined ? Date.now() - 10_000 : undefined,
    staleTime: 15_000,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // Fail-closed uniquement si l'objet user en cache ne contient pas encore disabledNavKeys et la requête est en vol
  const isPolicyPending = !isSA && embeddedKeys === undefined && !isFetched && isLoading;

  const disabledSet = useMemo(
    () =>
      new Set(
        Array.isArray(data?.disabledKeys)
          ? data.disabledKeys
          : embeddedKeys ?? []
      ),
    [data?.disabledKeys, embeddedKeys]
  );

  const lockedSet = useMemo(
    () =>
      new Set(
        Array.isArray(data?.lockedKeys)
          ? data.lockedKeys
          : embeddedLockedKeys ?? []
      ),
    [data?.lockedKeys, embeddedLockedKeys]
  );

  const isMenuPageVisible = (pageKey: string): boolean => {
    if (isSA) return true;
    if (isPolicyPending) return false;
    return !disabledSet.has(pageKey);
  };

  const isMenuPageLocked = (pageKey: string): boolean => {
    if (isSA) return false;
    if (isPolicyPending) return false;
    return lockedSet.has(pageKey);
  };

  const isPathVisible = (pathname: string): boolean => {
    if (isSA) return true;
    if (isPolicyPending) return false;
    const key = findNavPageKeyForPath(pathname);
    if (!key) return true;
    return !disabledSet.has(key);
  };

  const isPathLocked = (pathname: string): boolean => {
    if (isSA) return false;
    if (isPolicyPending) return false;
    const key = findNavPageKeyForPath(pathname);
    if (!key) return false;
    return lockedSet.has(key);
  };

  const isPathAllowed = (pathname: string): boolean => {
    if (isSA) return true;
    if (isPolicyPending) return false;
    const key = findNavPageKeyForPath(pathname);
    if (!key) return true;
    return !disabledSet.has(key) && !lockedSet.has(key);
  };

  const activeDomainSet = useMemo(
    () =>
      new Set(
        Array.isArray(data?.activeDomains)
          ? data.activeDomains.map((d) => String(d || "").trim().toUpperCase()).filter(Boolean)
          : []
      ),
    [data?.activeDomains]
  );

  const hasActiveDomain = (domainCode: string): boolean => {
    if (isSA) return true;
    return activeDomainSet.has(String(domainCode || "").trim().toUpperCase());
  };

  const isFeatureVisible = (featureKey: string): boolean => isMenuPageVisible(featureKey);
  const isFeatureLocked = (featureKey: string): boolean => isMenuPageLocked(featureKey);
  const isFeatureAllowed = (featureKey: string): boolean =>
    isMenuPageVisible(featureKey) && !isMenuPageLocked(featureKey);

  return {
    disabledSet,
    lockedSet,
    activeDomains: Array.from(activeDomainSet),
    hasActiveDomain,
    isLoading: isPolicyPending,
    isMenuPageVisible,
    isMenuPageLocked,
    isFeatureVisible,
    isFeatureLocked,
    isFeatureAllowed,
    isPathVisible,
    isPathLocked,
    isPathAllowed,
  };
}
