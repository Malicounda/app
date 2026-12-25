import { useAuth } from "@/contexts/AuthContext";
import PageLoader from "@/components/ui/PageLoader";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { getHomePage, getUserSubType, isSectorSubRole, isUserSuperAdmin } from "@/utils/navigation";
import { ReactNode, useEffect } from "react";
import { useLocation, Redirect } from "wouter";
import { getLoginRoute } from "@/utils/getLoginRoute";

interface ProtectedRouteProps {
  children: ReactNode;
  // Nouveaux paramètres
  allowedRoles?: string | string[];
  allowedTypes?: string | string[];
  // Anciens paramètres (maintenus pour la rétrocompatibilité)
  roles?: string | string[];
  type?: string | string[];
  adminOnly?: boolean;
  agentOnly?: boolean;
  subAgentOnly?: boolean;
  adminOrAgentOnly?: boolean;
  adminOrAgentOrSubAgentOnly?: boolean;
  superAdminOnly?: boolean;
  allowSuperAdmin?: boolean;
  allowAlerteRoles?: boolean;
  requireSupervisor?: boolean;
  requireDefaultRole?: boolean;
  requireAlerteDomain?: boolean;
  requireTerritorialPilotage?: boolean;
  hunterOnly?: boolean;
  huntingGuideOnly?: boolean;
}

function resolveUserHomePath(user: any): string {
  const isSA = isUserSuperAdmin(user);
  return getHomePage(
    user.role,
    user.type,
    isSA,
    !!user?.isDefaultRole,
    !!user?.isSupervisorRole,
    user
  );
}

export function ProtectedRoute({
  children,
  // Nouveaux paramètres
  allowedRoles,
  allowedTypes,
  // Anciens paramètres (maintenus pour la rétrocompatibilité)
  roles,
  type,
  adminOnly,
  agentOnly,
  subAgentOnly,
  adminOrAgentOnly,
  adminOrAgentOrSubAgentOnly,
  superAdminOnly,
  allowSuperAdmin,
  allowAlerteRoles,
  requireSupervisor,
  requireDefaultRole,
  requireAlerteDomain,
  requireTerritorialPilotage,
  hunterOnly,
  huntingGuideOnly
}: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const [location, setLocation] = useLocation();
  const { isPathAllowed, isLoading: isNavPolicyLoading } = useNavMenuPolicy();

  const checkUserPermission = (): boolean => {
    if (!user) return false;

    const isSA = isUserSuperAdmin(user);

    // Isolation stricte du Super Administrateur :
    // Il ne peut accéder qu'aux routes explicitement marquées superAdminOnly ou allowSuperAdmin.
    // Cela empêche toute apparition de pages métier parasites (/sms, /admin, /hunters, etc.) dans son compte.
    if (isSA) {
      return Boolean(superAdminOnly || allowSuperAdmin);
    }

    // Les utilisateurs non-SuperAdmin ne peuvent jamais accéder aux routes superAdminOnly
    if (superAdminOnly) {
      return false;
    }

    // Contrôle dynamique des pages/menus configuré par le SuperAdmin (par rôle ou par compte)
    if (!isPathAllowed(location)) {
      return false;
    }

    const isSupervisorRole = Boolean((user as any)?.isSupervisorRole);
    const isKpiObserver = Boolean((user as any)?.territorialScope);
    const activeDomain =
      typeof window !== "undefined"
        ? (localStorage.getItem("domain") || "").trim().toUpperCase()
        : "";
    const roleLower = String(user.role || "").toLowerCase();
    const isAlerteAgent =
      activeDomain === "ALERTE" &&
      !["hunter", "hunting-guide", "amodiataire"].includes(roleLower);

    if (requireSupervisor) {
      return isSupervisorRole;
    }

    if (requireAlerteDomain || requireDefaultRole) {
      return isAlerteAgent;
    }

    // Si l'utilisateur est connecté sur le domaine ALERTE et accède à une route Alerte (/alerts, /sms, /map)
    if (allowAlerteRoles && isAlerteAgent) {
      return true;
    }

    // Isolation stricte des Observateurs KPI (Pilotage territorial) hors domaine ALERTE :
    // Ils restent exclusivement dans l'espace Pilotage KPI (/pilotage) sans bascule vers
    // un compte opérationnel agent/admin de domaine (/admin, /regional, /sector, /hunters, etc.).
    if (isKpiObserver) {
      return Boolean(
        requireTerritorialPilotage ||
          (requireSupervisor && isSupervisorRole) ||
          location === "/profile"
      );
    }

    if (requireTerritorialPilotage) {
      return false;
    }

    // Si la route autorise explicitement les utilisateurs du domaine Alerte (agents affectés / superviseurs)
    if (allowAlerteRoles && isSupervisorRole) {
      return true;
    }

    // Vérification des rôles autorisés (priorité aux nouveaux paramètres)
    const rolesToCheck = allowedRoles || roles;
    if (rolesToCheck) {
      const allowedRolesArray = Array.isArray(rolesToCheck) ? rolesToCheck : [rolesToCheck];
      let roleMatch = allowedRolesArray.includes(user.role);
      if (!roleMatch && user.role === 'sub-agent') {
        const subType = getUserSubType(user);
        roleMatch = allowedRolesArray.includes(subType);
      }
      if (!roleMatch) return false;
    }

    // Vérification des types autorisés (priorité aux nouveaux paramètres)
    const typesToCheck = allowedTypes || type;
    if (typesToCheck && user.type) {
      const allowedTypesArray = Array.isArray(typesToCheck) ? typesToCheck : [typesToCheck];
      if (!allowedTypesArray.includes(user.type)) return false;
    }

    // Vérifications pour la compatibilité avec l'ancien système
    if (adminOnly && user.role !== "admin") return false;
    if (agentOnly && user.role !== "agent") return false;
    if (subAgentOnly && !isSectorSubRole(user.role)) return false;
    if (adminOrAgentOnly && user.role !== "admin" && user.role !== "agent") return false;
    if (adminOrAgentOrSubAgentOnly && user.role !== "admin" && user.role !== "agent" && !isSectorSubRole(user.role)) return false;
    if (hunterOnly && user.role !== "hunter") return false;
    if (huntingGuideOnly && user.role !== "hunting-guide") return false;

    return true;
  };

  const effectiveLoading = isLoading || isNavPolicyLoading;
  const hasPermission = !effectiveLoading && isAuthenticated && user ? checkUserPermission() : false;

  useEffect(() => {
    if (!effectiveLoading && isAuthenticated && user && !hasPermission) {
      const homePath = resolveUserHomePath(user);
      if (location !== homePath) {
        setLocation(homePath);
      }
    }
  }, [
    effectiveLoading,
    isAuthenticated,
    user,
    hasPermission,
    location,
    setLocation,
  ]);

  if (effectiveLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-green-600"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Redirect to={getLoginRoute()} replace />;
  }

  // Ne jamais rendre la page si l'utilisateur n'a pas la permission (évite tout flash ou appel API parasite)
  if (!hasPermission) {
    if (user && location === resolveUserHomePath(user)) {
      return (
        <div className="flex min-h-[60vh] items-center justify-center p-6">
          <div className="max-w-md rounded-2xl border bg-white p-6 text-center shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Page non disponible</h2>
            <p className="mt-2 text-sm text-slate-500">
              Cette page n&apos;est pas activée pour votre compte. Utilisez le menu de navigation pour accéder à vos autres rubriques.
            </p>
          </div>
        </div>
      );
    }
    return <PageLoader />;
  }

  return <>{children}</>;
}
