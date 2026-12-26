import { useEffect } from "react";
import { createPortal } from "react-dom";
import { QrCode, X } from "lucide-react";

interface PermitQrFullscreenModalProps {
  open: boolean;
  onClose: () => void;
  qrCodeUrl: string | null;
  permitNumber?: string | null;
  hunterName?: string | null;
  permitType?: string | null;
}

export default function PermitQrFullscreenModal({
  open,
  onClose,
  qrCodeUrl,
  permitNumber,
  hunterName,
  permitType,
}: PermitQrFullscreenModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !qrCodeUrl || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="QR Code du permis"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[10050] pointer-events-auto flex flex-col items-center justify-between bg-gradient-to-b from-[#0b5d3f] via-[#0e6b48] to-[#06432d] text-white overflow-y-auto"
      style={{
        paddingTop: "max(1rem, env(safe-area-inset-top, 0px))",
        paddingBottom: "max(1.25rem, env(safe-area-inset-bottom, 0px))",
        paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
        paddingRight: "max(1rem, env(safe-area-inset-right, 0px))",
      }}
    >
      {/* En-tête minimaliste style Wave */}
      <div
        className="w-full max-w-md flex items-center justify-between shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-9 w-9 rounded-full bg-white/15 flex items-center justify-center shrink-0">
            <QrCode className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold leading-tight truncate">Carte de scan</p>
            <p className="text-[11px] text-emerald-100/90 leading-tight truncate">
              Présentez ce code à l&apos;agent
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le QR Code"
          className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 transition-all flex items-center justify-center shrink-0"
        >
          <X className="h-5 w-5 text-white" />
        </button>
      </div>

      {/* Carte centrale blanche ultra-lisible inspirée de Wave */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="my-auto py-4 w-full flex flex-col items-center justify-center"
      >
        <div className="w-[min(88vw,380px)] rounded-[28px] bg-white px-5 pt-5 pb-6 shadow-2xl flex flex-col items-center text-slate-900">
          <div className="text-center mb-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-800">
              Eaux et Forêts - Sénégal
            </p>
            {permitType && (
              <p className="text-xs font-medium text-slate-500 mt-0.5 truncate max-w-[290px]">
                {permitType}
              </p>
            )}
          </div>

          <div className="w-full max-w-[300px] aspect-square rounded-2xl bg-white p-3 border border-slate-100 flex items-center justify-center">
            <img
              src={qrCodeUrl}
              alt={`QR Code ${permitNumber || ""}`}
              className="w-full h-full object-contain select-none"
              style={{ imageRendering: "pixelated" }}
              draggable={false}
            />
          </div>

          <div className="mt-4 text-center space-y-1 w-full min-w-0">
            {permitNumber && (
              <p className="text-base sm:text-lg font-extrabold font-mono tracking-wider text-slate-900 truncate">
                {permitNumber}
              </p>
            )}
            {hunterName && (
              <p className="text-xs sm:text-sm font-semibold uppercase text-slate-600 truncate">
                {hunterName}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Bouton discret en bas */}
      <button
        type="button"
        onClick={onClose}
        className="shrink-0 h-11 px-8 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-semibold active:scale-95 transition-all whitespace-nowrap"
      >
        Fermer
      </button>
    </div>,
    document.body
  );
}
