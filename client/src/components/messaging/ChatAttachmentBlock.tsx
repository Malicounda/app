import { guessAttachmentMime, isAudioMime, isImageMime, repairAttachmentFileName } from '@/lib/attachmentMime';
import {
  fetchAndCacheMessageAttachmentUrl,
  getCachedMessageAttachmentUrl,
  peekCachedMessageAttachmentUrl,
} from '@/lib/messageAttachments';
import {
  buildLongPressProps,
  clearLongPressTimer,
  consumeLongPressClick,
  createLongPressState,
} from '@/lib/longPress';
import { ArrowDown, Check, FileText, Image as ImageIcon, Mic, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const formatFileSize = (bytes?: number | null) => {
  if (!bytes) return null;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
};

/**
 * Anneau de chargement circulaire style WhatsApp (déterministe si le % est connu, sinon rotation continue).
 */
function WhatsAppProgressRing({
  progress,
  size = 44,
  strokeWidth = 3,
  light = true,
}: {
  progress: number | null;
  size?: number;
  strokeWidth?: number;
  light?: boolean;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const isDeterminate = typeof progress === 'number' && progress > 0 && progress < 100;
  const dashOffset = isDeterminate
    ? circumference - (progress / 100) * circumference
    : circumference * 0.72;

  return (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      aria-label="Téléchargement en cours"
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className={isDeterminate ? '-rotate-90 transition-all duration-150' : 'animate-spin'}
        style={!isDeterminate ? { animationDuration: '0.9s' } : undefined}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={light ? 'rgba(255,255,255,0.28)' : 'rgba(21,128,61,0.2)'}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={light ? '#ffffff' : '#15803d'}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      {isDeterminate ? (
        <span
          className={`absolute text-[9px] font-bold tabular-nums ${
            light ? 'text-white' : 'text-emerald-800'
          }`}
        >
          {progress}%
        </span>
      ) : (
        <ArrowDown
          className={`absolute w-3.5 h-3.5 ${light ? 'text-white/90' : 'text-emerald-700'}`}
        />
      )}
    </div>
  );
}

export type ChatAttachmentBlockProps = {
  url: string;
  name: string;
  mime?: string | null;
  size?: number | null;
  variant: 'sent' | 'received';
  onOpen: () => void;
  onLongPress?: () => void;
};

export default function ChatAttachmentBlock({
  url,
  name,
  mime,
  size,
  variant,
  onOpen,
  onLongPress,
}: ChatAttachmentBlockProps) {
  const lpRef = useRef(createLongPressState());
  useEffect(() => () => clearLongPressTimer(lpRef.current), []);

  const displayName = repairAttachmentFileName(name);
  const resolvedMime = guessAttachmentMime(displayName, mime);
  const isImage = isImageMime(resolvedMime);
  const isAudio = isAudioMime(resolvedMime, displayName);
  const sizeLabel = formatFileSize(size);

  // Vérification synchrone immédiate du cache mémoire (évite tout flash au re-rendu)
  const [cachedSrc, setCachedSrc] = useState<string | null>(() =>
    url ? peekCachedMessageAttachmentUrl(url) : null
  );
  const [checkingCache, setCheckingCache] = useState<boolean>(() =>
    Boolean(url && !peekCachedMessageAttachmentUrl(url))
  );
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Vérifier le cache persistant (Cache Storage API) au montage - 0 requête réseau
  useEffect(() => {
    if (!url) {
      setCachedSrc(null);
      setCheckingCache(false);
      return;
    }

    const mem = peekCachedMessageAttachmentUrl(url);
    if (mem) {
      setCachedSrc(mem);
      setCheckingCache(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setCheckingCache(true);
    setError(null);

    getCachedMessageAttachmentUrl(url)
      .then((foundUrl) => {
        if (cancelled) return;
        setCachedSrc(foundUrl);
      })
      .catch(() => {
        if (!cancelled) setCachedSrc(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingCache(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  const handleStartDownload = async (openAfterDownload: boolean) => {
    if (!url || downloading) return;
    setDownloading(true);
    setDownloadProgress(null);
    setError(null);
    try {
      const loadedUrl = await fetchAndCacheMessageAttachmentUrl(url, (pct) => {
        setDownloadProgress(pct);
      });
      setCachedSrc(loadedUrl);
      if (openAfterDownload) {
        onOpen();
      }
    } catch (e: any) {
      setError(e?.message || 'Téléchargement impossible');
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  };

  const handlePrimaryClick = () => {
    if (downloading) return;
    if (cachedSrc) {
      // Déjà en cache local : ouverture instantanée en plein écran (sauf audio déjà lisible inline)
      if (!isAudio) {
        onOpen();
      }
      return;
    }
    // Pas encore téléchargé : téléchargement à la demande style WhatsApp (image/audio affiché dans la bulle, fichier ouvert)
    void handleStartDownload(!isImage && !isAudio);
  };

  const cardClass =
    variant === 'sent'
      ? 'mt-1 rounded-xl overflow-hidden border border-green-500/35 bg-green-700/45 hover:bg-green-700/60 active:scale-[0.99] transition-colors cursor-pointer select-none'
      : 'mt-1 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 hover:bg-slate-100 active:scale-[0.99] transition-colors cursor-pointer select-none';

  const longPressHandlers = buildLongPressProps(lpRef.current, onLongPress, {
    stopPropagation: true,
    enableContextMenu: true,
  });

  if (isAudio && url) {
    return (
      <div
        {...longPressHandlers}
        onClick={(e) => {
          e.stopPropagation();
          if (consumeLongPressClick(lpRef.current)) return;
          if (!cachedSrc) {
            void handleStartDownload(false);
          }
        }}
        className={cardClass}
      >
        <div className="flex items-center gap-2 p-2 min-w-[215px] max-w-full">
          <div
            className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
              variant === 'sent'
                ? 'bg-white/20 text-white'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            <Mic className="w-4 h-4" />
          </div>

          {cachedSrc ? (
            <audio
              controls
              preload="metadata"
              src={cachedSrc}
              onClick={(e) => e.stopPropagation()}
              className="h-8 w-44 sm:w-52 max-w-full"
            />
          ) : (
            <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
              <div className="flex flex-col min-w-0">
                <span
                  className={`text-xs font-medium truncate ${
                    variant === 'sent' ? 'text-white' : 'text-slate-800'
                  }`}
                >
                  Note vocale
                </span>
                <span
                  className={`text-[10px] truncate ${
                    error
                      ? variant === 'sent'
                        ? 'text-red-200'
                        : 'text-red-600'
                      : variant === 'sent'
                        ? 'text-green-200'
                        : 'text-slate-500'
                  }`}
                >
                  {error || (downloading ? 'Chargement...' : sizeLabel || 'Appuyez pour écouter')}
                </span>
              </div>

              <div className="shrink-0">
                {downloading || checkingCache ? (
                  <WhatsAppProgressRing
                    progress={downloadProgress}
                    size={30}
                    strokeWidth={2.5}
                    light={variant === 'sent'}
                  />
                ) : (
                  <span
                    title="Télécharger la note vocale"
                    className={`h-7 w-7 rounded-full flex items-center justify-center ${
                      variant === 'sent'
                        ? 'bg-black/25 text-white border border-white/25'
                        : 'bg-white text-emerald-700 border border-slate-300 shadow-2xs'
                    }`}
                  >
                    {error ? <RotateCcw className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      {...longPressHandlers}
      onClick={(e) => {
        e.stopPropagation();
        if (consumeLongPressClick(lpRef.current)) return;
        handlePrimaryClick();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          handlePrimaryClick();
        }
      }}
      className={cardClass}
    >
      {isImage && url ? (
        cachedSrc ? (
          <img
            src={cachedSrc}
            alt={displayName}
            className="max-h-48 w-full min-w-[180px] object-cover rounded-t-xl pointer-events-none select-none bg-black/5"
          />
        ) : (
          /* Aperçu style WhatsApp avant téléchargement (avec petite flèche + taille + anneau circulaire au chargement) */
          <div
            className={`relative h-36 w-52 sm:w-56 flex flex-col items-center justify-center gap-2 overflow-hidden ${
              variant === 'sent'
                ? 'bg-gradient-to-br from-emerald-900/75 via-emerald-800/70 to-green-950/80'
                : 'bg-gradient-to-br from-slate-200/90 via-slate-100 to-emerald-50/80'
            }`}
          >
            {/* Motif discret en arrière-plan pour évoquer une image non téléchargée */}
            <ImageIcon
              className={`w-16 h-16 absolute opacity-10 pointer-events-none ${
                variant === 'sent' ? 'text-white' : 'text-slate-600'
              }`}
            />

            {checkingCache ? (
              <div className="h-11 w-11 rounded-full bg-black/30 flex items-center justify-center">
                <WhatsAppProgressRing progress={null} size={36} strokeWidth={2.5} light />
              </div>
            ) : downloading ? (
              <div className="relative z-10 flex flex-col items-center gap-1.5">
                <div className="h-12 w-12 rounded-full bg-black/45 backdrop-blur-xs flex items-center justify-center shadow-md">
                  <WhatsAppProgressRing progress={downloadProgress} size={42} strokeWidth={3} light />
                </div>
                <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-black/45 text-white">
                  Téléchargement...
                </span>
              </div>
            ) : (
              <div className="relative z-10 flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/50 hover:bg-black/65 backdrop-blur-xs text-white shadow-md transition-colors">
                  {error ? (
                    <RotateCcw className="w-4 h-4 shrink-0" />
                  ) : (
                    <ArrowDown className="w-4 h-4 shrink-0" />
                  )}
                  <span className="text-xs font-semibold whitespace-nowrap">
                    {error ? 'Réessayer' : sizeLabel || 'Télécharger'}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-medium px-2 text-center leading-tight ${
                    error
                      ? variant === 'sent'
                        ? 'text-red-200'
                        : 'text-red-600'
                      : variant === 'sent'
                        ? 'text-green-100/90'
                        : 'text-slate-600'
                  }`}
                >
                  {error || 'Appuyez pour charger la photo'}
                </span>
              </div>
            )}
          </div>
        )
      ) : null}

      {/* Pied de carte : nom du fichier, taille et icône flèche / anneau de chargement pour les fichiers */}
      <div className={`flex items-center gap-2 p-2 ${isImage ? 'border-t border-black/5' : ''}`}>
        {isImage ? (
          <ImageIcon className={`w-4 h-4 shrink-0 ${variant === 'sent' ? 'text-green-100' : 'text-slate-500'}`} />
        ) : (
          <FileText className={`w-4 h-4 shrink-0 ${variant === 'sent' ? 'text-green-100' : 'text-emerald-700'}`} />
        )}

        <div className="flex flex-col min-w-0 flex-1">
          <span
            className={`text-xs font-medium truncate max-w-[140px] sm:max-w-[190px] ${
              variant === 'sent' ? 'text-white' : 'text-slate-700'
            }`}
          >
            {displayName}
          </span>
          <span
            className={`text-[10px] truncate ${
              error && !isImage
                ? variant === 'sent'
                  ? 'text-red-200'
                  : 'text-red-600'
                : variant === 'sent'
                  ? 'text-green-200'
                  : 'text-slate-400'
            }`}
          >
            {error && !isImage
              ? error
              : downloading && !isImage
                ? 'Téléchargement...'
                : cachedSrc
                  ? [sizeLabel, 'En cache'].filter(Boolean).join(' - ')
                  : sizeLabel || 'Pièce jointe'}
          </span>
        </div>

        {/* Bouton flèche / anneau de chargement pour les fichiers (ou indicateur prêt pour tout fichier en cache) */}
        {!isImage && (
          <div className="shrink-0 ml-1">
            {downloading || checkingCache ? (
              <WhatsAppProgressRing
                progress={downloadProgress}
                size={30}
                strokeWidth={2.5}
                light={variant === 'sent'}
              />
            ) : cachedSrc ? (
              <span
                title="En cache local"
                className={`h-7 w-7 rounded-full flex items-center justify-center ${
                  variant === 'sent'
                    ? 'bg-white/15 text-green-100'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
              </span>
            ) : (
              <span
                title="Télécharger pour visualiser"
                className={`h-7 w-7 rounded-full flex items-center justify-center ${
                  variant === 'sent'
                    ? 'bg-black/25 text-white border border-white/25'
                    : 'bg-white text-emerald-700 border border-slate-300 shadow-2xs'
                }`}
              >
                {error ? <RotateCcw className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
