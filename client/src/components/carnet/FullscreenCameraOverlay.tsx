import { compressVideoFrameToPhoto, type CompressedPhotoResult } from '@/lib/imageCompression';
import { Camera, Minus, Plus, RefreshCw, X, Zap, ZapOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface FullscreenCameraOverlayProps {
  open: boolean;
  title?: string;
  onCapture: (result: CompressedPhotoResult) => void;
  onClose: () => void;
}

interface ZoomCapabilities {
  mode: 'hardware' | 'digital';
  min: number;
  max: number;
  step: number;
}

const DEFAULT_DIGITAL_ZOOM: ZoomCapabilities = {
  mode: 'digital',
  min: 1,
  max: 4,
  step: 0.1,
};

function clampZoom(value: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 10) / 10;
}

function getTouchDistance(touches: React.TouchList): number {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

/**
 * Viseur caméra plein écran (façon caméra native / WhatsApp) :
 * - Capture directe uniquement (anti-fraude galerie) avec encodage WebP 1280 px max
 * - Zoom matériel capteur (MediaTrackCapabilities.zoom) avec repli numérique WYSIWYG (1x -> 4x)
 * - Gestuelle pincement 2 doigts (pinch-to-zoom) + pilules rapides + boutons +/-
 * - Contrôle Torche/Flash si le capteur le supporte
 * - Calage strict 100dvh / safe-area-inset et libération systématique du flux vidéo
 */
export function FullscreenCameraOverlay({
  open,
  title,
  onCapture,
  onClose,
}: FullscreenCameraOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const rafZoomRef = useRef<number | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const streamSessionRef = useRef(0);

  const [isReady, setIsReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomCaps, setZoomCaps] = useState<ZoomCapabilities>(DEFAULT_DIGITAL_ZOOM);
  const [zoom, setZoom] = useState(1);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const zoomCapsRef = useRef<ZoomCapabilities>(DEFAULT_DIGITAL_ZOOM);
  zoomCapsRef.current = zoomCaps;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;

  const stopStream = useCallback(() => {
    streamSessionRef.current += 1;
    if (rafZoomRef.current !== null) {
      cancelAnimationFrame(rafZoomRef.current);
      rafZoomRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    videoTrackRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsReady(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const applyZoom = useCallback((rawTarget: number) => {
    const caps = zoomCapsRef.current;
    const next = clampZoom(rawTarget, caps.min, caps.max);
    setZoom(next);
    zoomRef.current = next;

    if (caps.mode === 'hardware' && videoTrackRef.current) {
      if (rafZoomRef.current !== null) {
        cancelAnimationFrame(rafZoomRef.current);
      }
      rafZoomRef.current = requestAnimationFrame(() => {
        rafZoomRef.current = null;
        const track = videoTrackRef.current;
        if (!track) return;
        track
          .applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] })
          .catch(() => {
            // Bascule silencieuse en zoom numérique si le pilote rejette la contrainte
            setZoomCaps(DEFAULT_DIGITAL_ZOOM);
            zoomCapsRef.current = DEFAULT_DIGITAL_ZOOM;
          });
      });
    }
  }, []);

  const startStream = useCallback(async () => {
    stopStream();
    const mySession = streamSessionRef.current;
    setError(null);
    setZoom(1);
    zoomRef.current = 1;
    setZoomCaps(DEFAULT_DIGITAL_ZOOM);
    zoomCapsRef.current = DEFAULT_DIGITAL_ZOOM;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError("La caméra n'est pas disponible sur cet appareil.");
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        // Repli souple pour capteurs ne supportant pas 1080p
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      }

      // Si l'overlay a été fermé pendant l'attente de permission caméra, libérer le flux immédiatement
      if (mySession !== streamSessionRef.current) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
        return;
      }

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0] || null;
      videoTrackRef.current = track;

      // Inspecter les capacités matérielles (zoom optique/capteur et torche)
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            zoom?: { min?: number; max?: number; step?: number };
            torch?: boolean;
          };
          if (
            caps.zoom &&
            typeof caps.zoom.min === 'number' &&
            typeof caps.zoom.max === 'number' &&
            caps.zoom.max > caps.zoom.min
          ) {
            const hwCaps: ZoomCapabilities = {
              mode: 'hardware',
              min: Math.max(1, caps.zoom.min),
              max: Math.min(8, caps.zoom.max),
              step: caps.zoom.step && caps.zoom.step > 0 ? caps.zoom.step : 0.1,
            };
            setZoomCaps(hwCaps);
            zoomCapsRef.current = hwCaps;
            const initialZoom = clampZoom(1, hwCaps.min, hwCaps.max);
            setZoom(initialZoom);
            zoomRef.current = initialZoom;
          }
          if (caps.torch === true) {
            setTorchSupported(true);
          }
        } catch {
          // Conserver zoom numérique par défaut
        }
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video
            .play()
            .then(() => {
              setIsReady(true);
              resolve();
            })
            .catch(() => {
              setError("Impossible de démarrer l'aperçu caméra.");
              resolve();
            });
        };
        video.onloadedmetadata = finish;
        window.setTimeout(finish, 700);
      });
    } catch {
      setError("Accès à la caméra refusé ou indisponible.");
    }
  }, [stopStream]);

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    void startStream();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopStream();
        onCloseRef.current();
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        stopStream();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibility);
      stopStream();
    };
  }, [open, startStream, stopStream]);

  const toggleTorch = useCallback(async () => {
    const track = videoTrackRef.current;
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  }, [torchOn, torchSupported]);

  const handleCapture = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !isReady || isCapturing) return;

    setIsCapturing(true);
    setShutterFlash(true);
    try {
      const effectiveDigitalZoom = zoomCapsRef.current.mode === 'digital' ? zoomRef.current : 1;
      const compressed = await compressVideoFrameToPhoto(video, canvas, {
        maxDimension: 1280,
        quality: 0.75,
        filenameBase: 'capture',
        digitalZoom: effectiveDigitalZoom,
      });
      if (compressed) {
        stopStream();
        onCaptureRef.current(compressed);
      }
    } finally {
      window.setTimeout(() => {
        setShutterFlash(false);
        setIsCapturing(false);
      }, 120);
    }
  }, [isReady, isCapturing, stopStream]);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchStartRef.current = {
        dist: getTouchDistance(e.touches),
        zoom: zoomRef.current,
      };
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length === 2 && pinchStartRef.current && pinchStartRef.current.dist > 0) {
        const ratio = getTouchDistance(e.touches) / pinchStartRef.current.dist;
        applyZoom(pinchStartRef.current.zoom * ratio);
      }
    },
    [applyZoom]
  );

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
  }, []);

  const quickZoomStops = useMemo(() => {
    const stops = [1];
    if (zoomCaps.max >= 2) stops.push(2);
    if (zoomCaps.max >= 3) stops.push(3);
    if (zoomCaps.max >= 5) stops.push(5);
    return stops;
  }, [zoomCaps.max]);

  if (!open || typeof document === 'undefined') return null;

  const digitalScale = zoomCaps.mode === 'digital' ? zoom : 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Appareil photo"
      className="fixed inset-0 z-[10050] h-[100dvh] w-screen max-w-full overflow-hidden bg-black text-white flex flex-col select-none"
      style={{ touchAction: 'none' }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Flux vidéo plein écran */}
      <div className="absolute inset-0 overflow-hidden bg-black">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="h-full w-full object-cover transition-transform duration-75 ease-out will-change-transform"
          style={{
            display: isReady ? 'block' : 'none',
            transform: digitalScale > 1 ? `scale(${digitalScale})` : undefined,
          }}
        />
        {shutterFlash && (
          <div className="pointer-events-none absolute inset-0 bg-white/80 transition-opacity duration-100" />
        )}
      </div>

      {/* Barre supérieure toujours ancrée en haut (Fermer | Espèce | Torche) */}
      <div
        className="relative z-20 flex items-center justify-between gap-2 px-4 pb-2 shrink-0"
        style={{ paddingTop: 'max(calc(env(safe-area-inset-top, 0px) + 0.75rem), 2.75rem)' }}
      >
        <button
          type="button"
          onClick={() => {
            stopStream();
            onCloseRef.current();
          }}
          aria-label="Fermer la caméra"
          className="h-10 w-10 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/15 flex items-center justify-center text-white shrink-0 active:scale-95 transition-all"
        >
          <X className="h-5 w-5" />
        </button>

        {title && (
          <div className="min-w-0 max-w-[60vw] rounded-full bg-black/55 backdrop-blur-md border border-white/15 px-3.5 py-1.5 text-xs font-semibold text-white truncate">
            {title}
          </div>
        )}

        {torchSupported ? (
          <button
            type="button"
            onClick={() => void toggleTorch()}
            aria-label={torchOn ? 'Éteindre le flash' : 'Allumer le flash'}
            className={`h-10 w-10 rounded-full backdrop-blur-md border flex items-center justify-center shrink-0 active:scale-95 transition-all ${
              torchOn
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-black/55 hover:bg-black/75 text-white border-white/15'
            }`}
          >
            {torchOn ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />}
          </button>
        ) : (
          <div className="w-10 shrink-0" aria-hidden />
        )}
      </div>

      {/* État de chargement ou d'erreur */}
      {!isReady && (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 text-center">
          {error ? (
            <div className="max-w-xs w-full rounded-2xl bg-slate-900/90 border border-white/15 p-5 shadow-2xl">
              <Camera className="h-9 w-9 mx-auto mb-3 text-amber-400" />
              <p className="text-sm font-semibold text-white">{error}</p>
              <div className="mt-4 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    stopStream();
                    onCloseRef.current();
                  }}
                  className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  Fermer
                </button>
                <button
                  type="button"
                  onClick={() => void startStream()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                  Réessayer
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <div className="h-10 w-10 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              <span className="text-xs font-medium text-white/85">Ouverture de la caméra...</span>
            </div>
          )}
        </div>
      )}

      {/* Espace central transparent laissant voir tout le capteur */}
      {isReady && <div className="relative z-10 flex-1 min-h-0" />}

      {/* Zone inférieure : contrôles de zoom + déclencheur natif */}
      {isReady && (
        <div
          className="relative z-20 flex flex-col items-center gap-3.5 px-4 pt-3 bg-gradient-to-t from-black/80 via-black/40 to-transparent"
          style={{ paddingBottom: 'max(calc(env(safe-area-inset-bottom, 0px) + 1rem), 1.5rem)' }}
        >
          {/* Pilules rapides + boutons - / + */}
          <div className="flex items-center justify-center gap-1.5 max-w-full">
            <button
              type="button"
              onClick={() => applyZoom(zoom - 0.5)}
              disabled={zoom <= zoomCaps.min}
              aria-label="Dézoomer"
              className="h-8 w-8 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 flex items-center justify-center text-white disabled:opacity-35 shrink-0 active:scale-95 transition-all"
            >
              <Minus className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-1 rounded-full bg-black/55 backdrop-blur-md border border-white/15 px-1.5 py-1">
              {quickZoomStops.map((stop) => {
                const isActive = Math.abs(zoom - stop) < 0.15;
                return (
                  <button
                    key={stop}
                    type="button"
                    onClick={() => applyZoom(stop)}
                    className={`h-7 min-w-[2.25rem] px-2 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                      isActive
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : 'text-white/90 hover:bg-white/15'
                    }`}
                  >
                    {stop}x
                  </button>
                );
              })}
              {!quickZoomStops.some((stop) => Math.abs(zoom - stop) < 0.15) && (
                <span className="h-7 px-2 rounded-full bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center whitespace-nowrap shrink-0">
                  {zoom.toFixed(1)}x
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => applyZoom(zoom + 0.5)}
              disabled={zoom >= zoomCaps.max}
              aria-label="Zoomer"
              className="h-8 w-8 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 flex items-center justify-center text-white disabled:opacity-35 shrink-0 active:scale-95 transition-all"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {/* Grand déclencheur rond centré */}
          <button
            type="button"
            onClick={() => void handleCapture()}
            disabled={isCapturing}
            aria-label="Prendre la photo"
            className="h-[74px] w-[74px] rounded-full border-[4px] border-white bg-white/15 p-1.5 shadow-2xl flex items-center justify-center active:scale-90 transition-transform disabled:opacity-60 shrink-0"
          >
            <span className="h-full w-full rounded-full bg-white flex items-center justify-center text-slate-900">
              <Camera className="h-7 w-7" />
            </span>
          </button>
        </div>
      )}

      <canvas ref={canvasRef} className="hidden" />
    </div>,
    document.body
  );
}
