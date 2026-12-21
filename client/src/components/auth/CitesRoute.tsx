import { useAuth } from '@/contexts/AuthContext';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { getHomePage, isUserSuperAdmin } from '@/utils/navigation';
import { ReactNode, useEffect } from 'react';
import { Redirect, useLocation } from 'wouter';

interface CitesRouteProps {
  children: ReactNode;
}

/**
 * Garde-route pour le domaine e-CITES Sénégal (double garde-fou) :
 * - SuperAdmin : toujours autorisé
 * - Demandeur e-CITES (cites-applicant) : toujours autorisé sur ses propres demandes
 * - Agents/Admins : exige habilitation domaine CITES (ou connexion sur domaine CITES)
 *   ET autorisation dynamique active dans Menus & Visibilité des pages (`cites`).
 */
export default function CitesRoute({ children }: CitesRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { hasActiveDomain, isMenuPageVisible, isLoading: isNavLoading } = useNavMenuPolicy();
  const [location, setLocation] = useLocation();

  const isSA = isUserSuperAdmin(user);
  const storedDomain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
  const isCitesRole = String(user?.role || '').toLowerCase() === 'cites-applicant';
  const hasCitesDomain = storedDomain === 'CITES' || hasActiveDomain('CITES');
  const isAllowed =
    isAuthenticated &&
    (isSA || isCitesRole || (hasCitesDomain && isMenuPageVisible('cites')));

  useEffect(() => {
    if (isLoading || isNavLoading || !isAuthenticated || !user || isAllowed) return;
    const homePath = getHomePage(
      user.role,
      user.type,
      isSA,
      Boolean((user as any)?.isDefaultRole),
      Boolean((user as any)?.isSupervisorRole),
      user
    );
    if (location !== homePath) {
      setLocation(homePath);
    }
  }, [isLoading, isNavLoading, isAuthenticated, user, isAllowed, isSA, location, setLocation]);

  if (isLoading || (isAuthenticated && !isSA && !isCitesRole && isNavLoading)) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-teal-200 border-t-teal-700" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Redirect to="/cites-login" replace />;
  }

  if (!isAllowed) return null;

  return <>{children}</>;
}
