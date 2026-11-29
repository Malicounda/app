import { useEffect, useState } from 'react';
import { DownloadCloud, RefreshCw, X } from 'lucide-react';
import { Button } from './button';
import { applyStagedOtaUpdate, getStagedOtaManifest, type OtaManifest } from '@/lib/otaUpdater';

/**
 * Affiche une bannière discrète dans les APK Capacitor lorsqu'un nouveau bundle OTA
 * a été téléchargé et vérifié (SHA-256) en arrière-plan.
 */
export function OtaUpdatePrompt() {
  const [manifest, setManifest] = useState<OtaManifest | null>(() => getStagedOtaManifest());
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    const onOtaReady = (event: Event) => {
      const customEvent = event as CustomEvent<OtaManifest>;
      if (customEvent.detail) {
        setManifest(customEvent.detail);
        setDismissed(false);
      }
    };

    window.addEventListener('ota-update-ready', onOtaReady);
    return () => window.removeEventListener('ota-update-ready', onOtaReady);
  }, []);

  if (!manifest || dismissed) return null;

  const handleApply = async () => {
    try {
      setApplying(true);
      await applyStagedOtaUpdate();
    } catch {
      setApplying(false);
    }
  };

  return (
    <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 z-[9998] bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-emerald-600/40 p-4 animate-in slide-in-from-bottom-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-sm">
            <DownloadCloud className="h-4 w-4 text-emerald-600 shrink-0" />
            Mise à jour prête (v{manifest.version})
          </h3>
          <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 leading-relaxed">
            {manifest.notes || "Une nouvelle version de l'application est téléchargée et prête à être activée."}
          </p>
        </div>
        {!manifest.mandatory && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-gray-400 hover:text-gray-600 transition-colors"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        {!manifest.mandatory && (
          <Button variant="outline" size="sm" onClick={() => setDismissed(true)} disabled={applying}>
            Au prochain lancement
          </Button>
        )}
        <Button
          size="sm"
          onClick={handleApply}
          disabled={applying}
          className="bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${applying ? 'animate-spin' : ''}`} />
          {applying ? 'Application...' : 'Appliquer maintenant'}
        </Button>
      </div>
    </div>
  );
}
