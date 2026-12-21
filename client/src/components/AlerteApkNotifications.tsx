import { useAuth } from '@/contexts/AuthContext';
import { useLauncherBadge } from '@/hooks/useLauncherBadge';
import { useNotifications } from '@/hooks/use-notifications';
import { citesFetch } from '@/lib/citesFetch';
import { syncLauncherBadge } from '@/lib/launcherBadge';
import { isCapacitorNative, isCitesAPK } from '@/utils/environment';
import { useEffect, useRef } from 'react';

/**
 * Détecte de manière fiable si l'app tourne dans un APK Capacitor (EF Alerte, SN Chasse ou SN e-CITES).
 */
export function isAlerteApk(): boolean {
  return isCapacitorNative();
}

/**
 * Notifications natives + pastille launcher Android pour l'APK SN e-CITES :
 * - Demande l'autorisation de notifications locales au démarrage
 * - Synchronise la pastille sur l'icône Android avec les messages SMS non lus e-CITES
 * - Déclenche une notification locale sonore lorsqu'un nouveau message e-CITES arrive
 */
function useCitesApkNativeNotifications(enabled: boolean, userId: number | null) {
  const prevUnreadRef = useRef<number | null>(null);
  const permAskedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !userId) {
      prevUnreadRef.current = null;
      if (isCitesAPK()) {
        void syncLauncherBadge(0);
      }
      return;
    }

    let cancelled = false;

    const ensurePermission = async () => {
      if (permAskedRef.current) return;
      permAskedRef.current = true;
      try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        const perm = await LocalNotifications.checkPermissions();
        if (perm.display !== 'granted') {
          await LocalNotifications.requestPermissions();
        }
      } catch {
        // Plugin non disponible hors WebView natif
      }
    };

    const pollCitesUnread = async () => {
      try {
        const res = await citesFetch('/api/cites/messages/unread-count');
        if (!res.ok || cancelled) return;
        const json = await res.json();
        const unread = Math.max(0, Number(json?.unreadCount || 0));
        await syncLauncherBadge(unread);

        if (prevUnreadRef.current !== null && unread > prevUnreadRef.current) {
          const diff = unread - prevUnreadRef.current;
          try {
            const { LocalNotifications } = await import('@capacitor/local-notifications');
            await LocalNotifications.schedule({
              notifications: [
                {
                  id: Math.floor(Date.now() % 2147483640),
                  title: 'SN e-CITES - Nouveau message',
                  body:
                    diff > 1
                      ? `Vous avez ${diff} nouveaux messages de la DEFCCS.`
                      : 'Vous avez reçu un nouveau message concernant votre dossier CITES.',
                  channelId: 'cites_notifications_v1',
                  sound: 'default',
                  smallIcon: 'ic_launcher_foreground',
                },
              ],
            });
          } catch {
            // Ignorer si les notifications locales sont désactivées
          }
        }
        prevUnreadRef.current = unread;
      } catch {
        // Hors ligne temporaire : on réessaiera au prochain cycle
      }
    };

    void ensurePermission();
    void pollCitesUnread();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollCitesUnread();
      }
    }, 30_000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void pollCitesUnread();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, userId]);
}

/**
 * Active les notifications temps réel (Socket.io + son Web Audio + notifications navigateur/APK)
 * et la pastille native launcher sur APK Android, avec isolation complète pour l'APK SN e-CITES.
 */
export default function AlerteApkNotifications() {
  const { user } = useAuth();
  const uid = user?.id != null ? Number(user.id) : null;
  const isLoggedIn = Boolean(user && Number.isFinite(uid));
  const isCitesNative = isCitesAPK();
  const regularLoggedIn = isLoggedIn && !isCitesNative;
  const apkBadgeEnabled = isAlerteApk() && regularLoggedIn;

  useNotifications(regularLoggedIn, regularLoggedIn ? uid : null);
  useLauncherBadge(apkBadgeEnabled);
  useCitesApkNativeNotifications(isCitesNative && isLoggedIn, isLoggedIn ? uid : null);
  return null;
}
