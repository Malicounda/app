import { useEffect, useLayoutEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { isUserSuperAdmin } from '@/utils/navigation';
import { useAppearanceStore } from '@/stores/useAppearanceStore';
import LicenseDialog from '@/components/layout/LicenseDialog';

/**
 * Pont global unique entre AuthContext, le store Zustand d'apparence et le DOM (`<html>`).
 * - Hydrate de façon synchrone (useLayoutEffect) les préférences isolées par user.id (zéro flash).
 * - Écoute les commandes du menu logiciel Desktop Electron (`scodi:open-appearance`, `scodi:open-license`).
 * - Respecte la politique de visibilité Super-Admin (`appearance` dans navMenuCatalog).
 */
export default function AppearanceManager() {
  const { user, isAuthenticated } = useAuth();
  const isSuperAdmin = isUserSuperAdmin(user);
  const { isMenuPageVisible } = useNavMenuPolicy();
  const canOpenAppearance = Boolean(isAuthenticated && (isSuperAdmin || isMenuPageVisible('appearance')));

  const hydrateForUser = useAppearanceStore((s) => s.hydrateForUser);
  const openPanel = useAppearanceStore((s) => s.openPanel);
  const closePanel = useAppearanceStore((s) => s.closePanel);
  const isLicenseOpen = useAppearanceStore((s) => s.isLicenseOpen);
  const openLicense = useAppearanceStore((s) => s.openLicense);
  const closeLicense = useAppearanceStore((s) => s.closeLicense);

  useLayoutEffect(() => {
    hydrateForUser(isAuthenticated && user?.id ? user.id : null);
  }, [isAuthenticated, user?.id, hydrateForUser]);

  // Si le Super-Admin masque "Apparence" en cours de session, fermer immédiatement le panneau s'il est ouvert
  useEffect(() => {
    if (!canOpenAppearance) {
      closePanel();
    }
  }, [canOpenAppearance, closePanel]);

  useEffect(() => {
    const onOpenAppearance = () => {
      if (canOpenAppearance) {
        openPanel();
      }
    };
    const onOpenLicense = () => {
      openLicense();
    };
    window.addEventListener('scodi:open-appearance', onOpenAppearance);
    window.addEventListener('scodi:open-license', onOpenLicense);
    return () => {
      window.removeEventListener('scodi:open-appearance', onOpenAppearance);
      window.removeEventListener('scodi:open-license', onOpenLicense);
    };
  }, [canOpenAppearance, openPanel, openLicense]);

  return <LicenseDialog isOpen={isLicenseOpen} onClose={closeLicense} />;
}
