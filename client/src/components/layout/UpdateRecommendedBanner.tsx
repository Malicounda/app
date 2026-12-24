import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { isUpdateRecommended, UPDATE_RECOMMENDED_EVENT } from "@/lib/deviceSecurityClient";
import { isCapacitorNative, isElectronDesktop } from "@/utils/environment";

/**
 * Bandeau non bloquant affiché en haut de l'interface APK / Desktop Electron
 * lorsque le serveur renvoie X-Update-Recommended: true pour un build déprécié.
 */
export default function UpdateRecommendedBanner() {
  const [visible, setVisible] = useState<boolean>(() => isUpdateRecommended());
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onUpdate = () => setVisible(true);
    window.addEventListener(UPDATE_RECOMMENDED_EVENT, onUpdate);
    return () => window.removeEventListener(UPDATE_RECOMMENDED_EVENT, onUpdate);
  }, []);

  if (!visible || dismissed) return null;
  // Ciblé sur APK mobile et Desktop Electron (le Web est toujours servi à jour)
  if (!isCapacitorNative() && !isElectronDesktop()) return null;

  return (
    <div
      role="status"
      className="shrink-0 w-full bg-amber-50 border-b border-amber-200 text-amber-950 px-3 py-1.5 flex items-center justify-between gap-2 text-xs z-[80]"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden />
        <span className="truncate font-medium">
          Une mise à jour de sécurité de votre application est recommandée. Veuillez installer la dernière version officielle SYSCoDi.
        </span>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Masquer l'avertissement de mise à jour"
        className="h-6 w-6 rounded-md hover:bg-amber-100 text-amber-700 flex items-center justify-center shrink-0"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
