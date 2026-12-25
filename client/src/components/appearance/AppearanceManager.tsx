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

  // Verrouillage global du zoom navigateur (Ctrl + molette, pinch trackpad, Ctrl + +/-/0) sur Web et Desktop :
  // seul l'outil Apparence règle l'échelle de l'interface (la molette simple sur la carte Leaflet reste libre).
  useEffect(() => {
    const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);
    const ZOOM_CODES = new Set(['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0']);

    const blockCtrlWheelZoom = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
      }
    };

    const blockKeyboardZoom = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (ZOOM_KEYS.has(event.key) || ZOOM_CODES.has(event.code)) {
          event.preventDefault();
        }
      }
    };

    const blockGestureZoom = (event: Event) => {
      event.preventDefault();
    };

    window.addEventListener('wheel', blockCtrlWheelZoom, { passive: false, capture: true });
    window.addEventListener('keydown', blockKeyboardZoom, { capture: true });
    window.addEventListener('gesturestart', blockGestureZoom, { passive: false });
    window.addEventListener('gesturechange', blockGestureZoom, { passive: false });
    window.addEventListener('gestureend', blockGestureZoom, { passive: false });

    return () => {
      window.removeEventListener('wheel', blockCtrlWheelZoom, { capture: true });
      window.removeEventListener('keydown', blockKeyboardZoom, { capture: true });
      window.removeEventListener('gesturestart', blockGestureZoom);
      window.removeEventListener('gesturechange', blockGestureZoom);
      window.removeEventListener('gestureend', blockGestureZoom);
    };
  }, []);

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
