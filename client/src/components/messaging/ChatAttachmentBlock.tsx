import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { guessAttachmentMime, isImageMime, repairAttachmentFileName } from '@/lib/attachmentMime';
import {
  buildLongPressProps,
  clearLongPressTimer,
  consumeLongPressClick,
  createLongPressState,
} from '@/lib/longPress';
import { FileText, Image as ImageIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveApiUrl } from '@/utils/environment';

const formatFileSize = (bytes?: number | null) => {
  if (!bytes) return null;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
};

// Cache global en mémoire pour éviter de re-télécharger les images 
// à chaque aller-retour dans la discussion
const blobCache = new Map<string, string>();

function AuthInlineImage({ url, alt, className }: { url: string; alt: string; className?: string }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (blobCache.has(url)) {
      setSrc(blobCache.get(url)!);
      return;
    }

    let objectUrl = '';
    setError(null);
    setSrc('');
    authenticatedFetch(url)
      .then(async (res) => {
        if (!res.ok) {
          let msg = "Impossible de charger la pièce jointe.";
          try {
            const j = await res.json();
            msg = j?.message || msg;
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
            try {
              msg = await res.text();
             } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
              /* ignore */
             }
          }
          throw new Error(msg);
        }
        return res.blob();
      })
      .then((blob) => {
        if (!blob.size) throw new Error('Fichier vide');
        objectUrl = URL.createObjectURL(blob);
        blobCache.set(url, objectUrl);
        setSrc(objectUrl);
      })
      .catch((e) => {
        setError(e?.message || 'Chargement impossible');
      });
  }, [url]);

  if (error) {
    return (
      <p className="text-[10px] text-red-200 px-1 py-2 text-center leading-tight">{error}</p>
    );
  }
  if (!src) {
    return (
      <div className="h-24 flex items-center justify-center text-[10px] opacity-70 animate-pulse">
        Chargement…
      </div>
    );
  }
  return <img src={src} alt={alt} className={className} />;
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
  const sizeLabel = formatFileSize(size);

  const cardClass =
    variant === 'sent'
      ? 'mt-1 rounded-lg overflow-hidden border border-green-500/30 bg-green-700/40 hover:bg-green-700/60 active:scale-[0.98] transition-colors cursor-pointer select-none'
      : 'mt-1 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 hover:bg-gray-100 active:scale-[0.98] transition-colors cursor-pointer select-none';

  const longPressHandlers = buildLongPressProps(lpRef.current, onLongPress, {
    stopPropagation: true,
    enableContextMenu: true,
  });

  return (
    <div
      role="button"
      tabIndex={0}
      {...longPressHandlers}
      onClick={(e) => {
        e.stopPropagation();
        if (consumeLongPressClick(lpRef.current)) return;
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onOpen();
        }
      }}
      className={cardClass}
    >
      {isImage && url ? (
        <AuthInlineImage
          url={url}
          alt={displayName}
          className="max-h-40 w-full object-cover rounded-t-lg pointer-events-none select-none"
        />
      ) : null}
      <div className={`flex items-center gap-2 p-2 ${isImage ? 'border-t border-black/5' : ''}`}>
        {isImage ? (
          <ImageIcon className={`w-4 h-4 shrink-0 ${variant === 'sent' ? 'text-green-100' : 'text-gray-500'}`} />
        ) : (
          <FileText className={`w-4 h-4 shrink-0 ${variant === 'sent' ? 'text-green-100' : 'text-gray-500'}`} />
        )}
        <div className="flex flex-col min-w-0">
          <span
            className={`text-xs font-medium truncate w-32 md:w-48 ${
              variant === 'sent' ? 'text-white' : 'text-gray-700'
            }`}
          >
            {displayName}
          </span>
          {sizeLabel ? (
            <span
              className={`text-[9px] ${variant === 'sent' ? 'text-green-200' : 'text-gray-400'}`}
            >
              {sizeLabel}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
