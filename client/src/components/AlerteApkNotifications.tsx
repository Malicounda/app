import { useAuth } from '@/contexts/AuthContext';
import { useLauncherBadge } from '@/hooks/useLauncherBadge';
import { useNotifications } from '@/hooks/use-notifications';
import { isCapacitorNative } from '@/utils/environment';

/**
 * Détecte de manière fiable si l'app tourne dans un APK Capacitor (EF Alerte ou SN Chasse).
 */
export function isAlerteApk(): boolean {
  return isCapacitorNative();
}

/**
 * Active les notifications temps réel (Socket.io + son Web Audio + notifications navigateur/APK)
 * pour TOUS les utilisateurs connectés (ordinateur, mobile web et APK),
 * et le badge natif launcher uniquement sur APK Android.
 */
export default function AlerteApkNotifications() {
  const { user } = useAuth();
  const uid = user?.id != null ? Number(user.id) : null;
  const isLoggedIn = Boolean(user && Number.isFinite(uid));
  const apkBadgeEnabled = isAlerteApk() && isLoggedIn;
  useNotifications(isLoggedIn, isLoggedIn ? uid : null);
  useLauncherBadge(apkBadgeEnabled);
  return null;
}
