import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useAuth } from '@/contexts/AuthContext';
import { getHomePage } from '@/utils/navigation';
import { setPreference } from '@/utils/preferences';
import ApkFirstRunIntro from '@/components/mobile/ApkFirstRunIntro';
import ChasseApkLoader from '@/components/ui/ChasseApkLoader';
import HomePage from '@/pages/HomePage';

const APK_INTRO_STORAGE_KEY = 'syscodi_apk_intro_done';

function detectApkMode(): { isChasseApk: boolean; isAlerteApk: boolean; isCitesApk: boolean } {
  if (typeof window === 'undefined') {
    return { isChasseApk: false, isAlerteApk: false, isCitesApk: false };
  }
  const isCitesApk = navigator.userAgent.includes('CitesAPK');
  const isChasseApk = !isCitesApk && navigator.userAgent.includes('ChasseAPK');
  const isAlerteApk =
    !isCitesApk &&
    !isChasseApk &&
    (window.location.search.includes('isApk=true') ||
      navigator.userAgent.includes('AlerteAPK') ||
      (typeof (window as any).Capacitor !== 'undefined' &&
        Boolean((window as any).Capacitor.isNativePlatform?.())));
  return { isChasseApk, isAlerteApk, isCitesApk };
}

/**
 * Composant wrapper pour la page d'accueil :
 * - Dans les APK : affiche la présentation SYSCoDi scrollable avec bouton "Suivant" au premier démarrage uniquement,
 *   puis redirige sans écran vert transitoire vers la page de connexion ou le tableau de bord.
 * - Sur le Web : affiche la vitrine SYSCoDi (ou redirige les utilisateurs déjà connectés).
 */
export default function HomePageWrapper() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const [, setLocation] = useLocation();
  const { isChasseApk, isAlerteApk, isCitesApk } = detectApkMode();
  const isApk = isChasseApk || isAlerteApk || isCitesApk;

  const [introDone, setIntroDone] = useState<boolean>(() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(APK_INTRO_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const handleIntroContinue = useCallback(() => {
    try {
      localStorage.setItem(APK_INTRO_STORAGE_KEY, '1');
    } catch {}
    void setPreference(APK_INTRO_STORAGE_KEY, '1').catch(() => {});
    setIntroDone(true);
    setLocation(isCitesApk ? '/cites-login' : isChasseApk ? '/login' : '/alerte-login', { replace: true });
  }, [isCitesApk, isChasseApk, setLocation]);

  useEffect(() => {
    if (isLoading) return;

    if (isAuthenticated && user) {
      if (isCitesApk) {
        setLocation('/cites', { replace: true });
        return;
      }
      const homePage = getHomePage(
        user.role,
        user.type,
        (user as any).isSuperAdmin,
        !!(user as any).isDefaultRole,
        !!(user as any).isSupervisorRole,
        user
      );
      setLocation(homePage);
      return;
    }

    if (isCitesApk) {
      setLocation('/cites-login', { replace: true });
      return;
    }

    if (isApk && introDone) {
      setLocation(isChasseApk ? '/login' : '/alerte-login', { replace: true });
    }
  }, [isAuthenticated, user, isLoading, isApk, isChasseApk, isCitesApk, introDone, setLocation]);

  // Fond blanc neutre (ou blason circulaire WebP pour l'APK SN Chasse uniquement)
  if (isLoading) {
    if (isChasseApk) {
      return <ChasseApkLoader />;
    }
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-emerald-700" />
      </div>
    );
  }

  if (!isAuthenticated) {
    if (isCitesApk) {
      return <div className="min-h-screen bg-white" />;
    }
    if (isApk) {
      if (!introDone) {
        return <ApkFirstRunIntro onContinue={handleIntroContinue} />;
      }
      if (isChasseApk) {
        return <ChasseApkLoader />;
      }
      return <div className="min-h-screen bg-white" />;
    }

    return (
      <div className="min-h-screen bg-white">
        <HomePage />
      </div>
    );
  }

  if (isChasseApk) {
    return <ChasseApkLoader />;
  }

  return (
    <div className="min-h-screen bg-white flex items-center justify-center">
      <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-emerald-700" />
    </div>
  );
}
