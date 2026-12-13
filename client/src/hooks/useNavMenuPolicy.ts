import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { isUserSuperAdmin } from "@/utils/navigation";
import { findNavPageKeyForPath } from "@shared/navMenuCatalog";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

export const NAV_MENU_POLICY_ME_QUERY_KEY = ["/api/domaines/nav-menu/me"] as const;

type NavMenuPolicyMeResponse = {
  disabledKeys: string[];
  roleKey: string;
};

export function useNavMenuPolicy() {
  const { user, isAuthenticated } = useAuth();
  const isSA = isUserSuperAdmin(user);

  const { data, isLoading } = useQuery<NavMenuPolicyMeResponse>({
    queryKey: [...NAV_MENU_POLICY_ME_QUERY_KEY, user?.id ?? null],
    queryFn: () =>
      apiRequest<NavMenuPolicyMeResponse>({
        url: "/api/domaines/nav-menu/me",
        method: "GET",
        silent: true,
      }),
    enabled: Boolean(isAuthenticated && user && !isSA),
    staleTime: 15_000,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const disabledSet = useMemo(
    () => new Set(Array.isArray(data?.disabledKeys) ? data.disabledKeys : []),
    [data?.disabledKeys]
  );

  const isMenuPageVisible = (pageKey: string): boolean => {
    if (isSA) return true;
    return !disabledSet.has(pageKey);
  };

  const isPathAllowed = (pathname: string): boolean => {
    if (isSA) return true;
    const key = findNavPageKeyForPath(pathname);
    if (!key) return true;
    return !disabledSet.has(key);
  };

  return {
    disabledSet,
    isLoading,
    isMenuPageVisible,
    isPathAllowed,
  };
}
