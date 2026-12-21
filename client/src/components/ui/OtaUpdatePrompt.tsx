import { useEffect, useState } from 'react';
import { DownloadCloud, RefreshCw } from 'lucide-react';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Button } from './button';
import { applyStagedOtaUpdate, getStagedOtaManifest, type OtaManifest } from '@/lib/otaUpdater';
import { isCapacitorNative } from '@/utils/environment';
import { playNotificationSound } from '@/lib/notificationSound';

async function notifyOtaReadyNative(manifest: OtaManifest): Promise<void> {
  if (!isCapacitorNative()) return;
  const storageKey = `ota:notified:${manifest.bundleId}`;
  try {
    if (sessionStorage.getItem(storageKey)) return;
    sessionStorage.setItem(storageKey, '1');
  } catch {}

  try {
    void playNotificationSound('MESSAGE');
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 900_000_001,
          title: `Mise à jour disponible (v${manifest.version})`,
          body: manifest.notes || "Une nouvelle version de l'application est prête à être appliquée.",
          channelId: 'alerte_messages_v6',
          smallIcon: 'ic_launcher_foreground',
          iconColor: '#114B26',
          schedule: { at: new Date(Date.now() + 150) },
        },
      ],
    });
  } catch {
    /* ignore si permission refusée */
  }
}

/**
 * Affiche une bannière discrète dans les APK Capacitor lorsqu'un nouveau bundle OTA
 * a été téléchargé et vérifié (SHA-256) en arrière-plan.
 */
export function OtaUpdatePrompt() {
  const [manifest, setManifest] = useState<OtaManifest | null>(() => getStagedOtaManifest());
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    const onOtaReady = (event: Event) => {
      const customEvent = event as CustomEvent<OtaManifest>;
      if (customEvent.detail) {
        setManifest(customEvent.detail);
        void notifyOtaReadyNative(customEvent.detail);
      }
    };

    window.addEventListener('ota-update-ready', onOtaReady);
    const desktopBridge = (
      window as Window & { chasseDesktop?: { getStagedOtaManifest?: () => Promise<OtaManifest | null> } }
    ).chasseDesktop;
    if (desktopBridge && typeof desktopBridge.getStagedOtaManifest === 'function') {
      desktopBridge
        .getStagedOtaManifest()
        .then((staged) => {
          if (staged) {
            setManifest(staged);
          }
        })
        .catch(() => {});
    }
    return () => window.removeEventListener('ota-update-ready', onOtaReady);
  }, []);

  if (!manifest) return null;

  const handleApply = async () => {
    try {
      setApplying(true);
      await applyStagedOtaUpdate();
    } catch {
      setApplying(false);
    }
  };

  return (
    <div className="fixed bottom-[calc(0.75rem+var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-4 w-fit max-w-[calc(100vw-2rem)] z-[9998] bg-white dark:bg-gray-800 rounded-2xl shadow-2xl border border-emerald-600/40 px-4 py-3 animate-in slide-in-from-bottom-5">
      <div className="flex items-center justify-center">
        <h3 className="min-w-0 font-semibold text-gray-900 dark:text-white flex items-center justify-center gap-1.5 text-xs whitespace-nowrap">
          <DownloadCloud className="h-4 w-4 text-emerald-600 shrink-0" />
          <span className="truncate">Mise à jour prête (v{manifest.version})</span>
        </h3>
      </div>
      <div className="mt-2.5 flex items-center justify-center">
        <Button
          size="sm"
          onClick={handleApply}
          disabled={applying}
          className="h-8 px-4 rounded-xl text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5 whitespace-nowrap shrink-0 shadow-sm"
        >
          <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${applying ? 'animate-spin' : ''}`} />
          {applying ? 'Application...' : 'Appliquer'}
        </Button>
      </div>
    </div>
  );
}
