import { useEffect, useLayoutEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { useToast } from '@/hooks/use-toast';
import { isUserSuperAdmin } from '@/utils/navigation';
import { useAppearanceStore } from '@/stores/useAppearanceStore';
import LicenseDialog from '@/components/layout/LicenseDialog';

/**
 * Pont global unique entre AuthContext, le store Zustand d'apparence et le DOM (`<html>`).
 * - Hydrate de façon synchrone (useLayoutEffect) les préférences isolées par user.id (zéro flash).
 * - Écoute les commandes du menu logiciel Desktop Electron (`scodi:open-appearance`, `scodi:open-license`, `scodi:refresh-data`).
 * - Respecte la politique de visibilité Super-Admin (`appearance` dans navMenuCatalog).
 */
export default function AppearanceManager() {
  const { user, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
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
    const onRefreshData = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        toast({
          title: 'Mode hors-ligne',
          description: 'Affichage des données locales en cache. La mise à jour reprendra au retour d’Internet.',
        });
        return;
      }
      try {
        await queryClient.refetchQueries({ type: 'active' });
        window.dispatchEvent(new CustomEvent('refresh-map-data'));
        toast({
          title: 'Actualisation réussie',
          description: 'Les nouvelles données ont été chargées sans recharger la page.',
        });
      } catch {
        toast({
          title: 'Actualisation impossible',
          description: 'Vérifiez votre connexion Internet.',
          variant: 'destructive',
        });
      }
    };
    window.addEventListener('scodi:open-appearance', onOpenAppearance);
    window.addEventListener('scodi:open-license', onOpenLicense);
    window.addEventListener('scodi:refresh-data', onRefreshData as EventListener);
    return () => {
      window.removeEventListener('scodi:open-appearance', onOpenAppearance);
      window.removeEventListener('scodi:open-license', onOpenLicense);
      window.removeEventListener('scodi:refresh-data', onRefreshData as EventListener);
    };
  }, [canOpenAppearance, openPanel, openLicense, queryClient, toast]);

  return <LicenseDialog isOpen={isLicenseOpen} onClose={closeLicense} />;
}
