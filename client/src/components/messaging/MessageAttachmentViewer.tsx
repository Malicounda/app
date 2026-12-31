import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { guessAttachmentMime, isAudioMime, isImageMime, repairAttachmentFileName } from '@/lib/attachmentMime';
import {
  buildMessageAttachmentUrl,
  downloadMessageAttachment,
  fetchAndCacheMessageAttachmentUrl,
  isNativeApkRuntime,
  openCachedMessageAttachment,
  peekCachedMessageAttachmentUrl,
} from '@/lib/messageAttachments';
import { resolveApiUrl } from '@/utils/environment';
import { ArrowLeft, Check, Download, ExternalLink, FileText, Loader2, Mic, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export type AttachmentViewPayload = {
  messageId: number;
  isGroup?: boolean;
  /** URL API personnalisée (ex. /api/hunter-groups/attachments/:id) pour réutiliser le cache unifié. */
  customUrl?: string | null;
  name?: string | null;
  mime?: string | null;
  size?: number | null;
  rawMsgObj?: any;
};

type Props = {
  payload: AttachmentViewPayload | null;
  onClose: () => void;
  onDelete?: (payload: AttachmentViewPayload) => Promise<void> | void;
};

function useAuthBlob(url: string, enabled: boolean) {
  const [blobUrl, setBlobUrl] = useState(() => (enabled && url ? peekCachedMessageAttachmentUrl(url) || '' : ''));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !url) {
      setBlobUrl('');
      setError(null);
      setLoading(false);
      return;
    }

    const immediate = peekCachedMessageAttachmentUrl(url);
    if (immediate) {
      setBlobUrl(immediate);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchAndCacheMessageAttachmentUrl(url)
      .then((resolvedUrl) => {
        if (cancelled) return;
        setBlobUrl(resolvedUrl);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.message || 'Chargement impossible');
        setBlobUrl('');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url, enabled]);

  return { blobUrl, error, loading };
}

function InteractiveImage({ src, alt }: { src: string; alt: string }) {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [initialDistance, setInitialDistance] = useState<number | null>(null);
  const [initialScale, setInitialScale] = useState(1);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setScale(s => Math.min(Math.max(1, s - e.deltaY * 0.01), 4));
  };

  const handleDoubleClick = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    setScale(s => s > 1 ? 1 : 2);
    setPosition({ x: 0, y: 0 });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale > 1) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging && scale > 1) {
      setPosition({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setInitialDistance(dist);
      setInitialScale(scale);
    } else if (e.touches.length === 1 && scale > 1) {
      setIsDragging(true);
      setDragStart({ x: e.touches[0].clientX - position.x, y: e.touches[0].clientY - position.y });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && initialDistance !== null) {
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const zoomFactor = currentDist / initialDistance;
      setScale(Math.min(Math.max(1, initialScale * zoomFactor), 4));
    } else if (e.touches.length === 1 && isDragging && scale > 1) {
      setPosition({ x: e.touches[0].clientX - dragStart.x, y: e.touches[0].clientY - dragStart.y });
    }
  };

  const handleTouchEnd = () => {
    setInitialDistance(null);
    setIsDragging(false);
  };

  const [lastTap, setLastTap] = useState(0);
  const onTouchEndCombo = (e: React.TouchEvent) => {
    handleTouchEnd();
    const now = Date.now();
    if (now - lastTap < 300) {
      handleDoubleClick(e);
    }
    setLastTap(now);
  };

  return (
    <div 
      className="w-full h-full flex items-center justify-center overflow-hidden touch-none"
      onWheel={handleWheel}
      onDoubleClick={handleDoubleClick}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={onTouchEndCombo}
    >
      <img
        src={src}
        alt={alt}
        style={{
          transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
          transition: isDragging || initialDistance !== null ? 'none' : 'transform 0.2s ease-out',
          cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
        }}
        className="max-w-full max-h-full w-auto h-auto object-contain select-none"
        draggable={false}
      />
    </div>
  );
}

export default function MessageAttachmentViewer({ payload, onClose, onDelete }: Props) {
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setSaveFeedback(null);
    setConfirmDeleteOpen(false);
  }, [payload?.messageId]);

  const displayName = repairAttachmentFileName(payload?.name);
  const mime = guessAttachmentMime(displayName, payload?.mime);
  const isImage = isImageMime(mime);
  const isAudio = isAudioMime(mime, displayName);
  const isPdf = mime === 'application/pdf';
  const isNativeApk = isNativeApkRuntime();
  const url = payload
    ? payload.customUrl
      ? resolveApiUrl(payload.customUrl)
      : buildMessageAttachmentUrl(payload.messageId, {
          isGroup: payload.isGroup,
        })
    : '';

  const { blobUrl, error, loading } = useAuthBlob(url, Boolean(payload));

  if (!payload) return null;

  const handleOpenExternalPdf = async () => {
    if (!url || saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const outcome = await openCachedMessageAttachment({
        url,
        filename: displayName || 'document.pdf',
        mime: 'application/pdf',
      });
      setSaveFeedback({
        kind: 'ok',
        text: outcome === 'shared' ? 'Ouverture dans le lecteur PDF' : 'Document ouvert',
      });
      setTimeout(() => setSaveFeedback(null), 2400);
    } catch (e: any) {
      setSaveFeedback({
        kind: 'err',
        text: e?.message || 'Ouverture impossible',
      });
      setTimeout(() => setSaveFeedback(null), 3200);
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async () => {
    if (saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const outcome = await downloadMessageAttachment({
        messageId: payload.messageId,
        isGroup: payload.isGroup,
        customUrl: payload.customUrl,
        filename: displayName || 'fichier',
        mime,
      });
      setSaveFeedback({
        kind: 'ok',
        text: outcome === 'shared' ? 'Fichier partagé / enregistré' : 'Enregistrement lancé',
      });
      setTimeout(() => setSaveFeedback(null), 2600);
    } catch (e: any) {
      setSaveFeedback({
        kind: 'err',
        text: e?.message || 'Enregistrement impossible',
      });
      setTimeout(() => setSaveFeedback(null), 3200);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(payload);
      setConfirmDeleteOpen(false);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const canDelete = Boolean(onDelete && payload.rawMsgObj);

  const modalContent = (
    <>
      <div
        className="fixed inset-0 z-[10050] flex flex-col bg-black"
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center justify-between gap-2 px-2.5 py-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] shrink-0 bg-black/85 border-b border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 h-10 w-10 rounded-full hover:bg-white/15 active:bg-white/25 flex items-center justify-center text-white transition-colors"
            aria-label="Retour"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white truncate">{displayName}</p>
            {payload.size ? (
              <p className="text-[10px] text-white/60">
                {(payload.size / 1024).toFixed(1)} Ko
                {!isImage && !isPdf ? ' - Document' : ''}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={saving}
              className="h-10 w-10 rounded-full bg-white/10 hover:bg-white/20 active:bg-white/30 flex items-center justify-center text-white transition-colors disabled:opacity-60"
              title="Enregistrer sur l'appareil"
              aria-label="Enregistrer sur l'appareil"
            >
              {saving ? (
                <Loader2 className="h-4.5 w-4.5 animate-spin" />
              ) : saveFeedback?.kind === 'ok' ? (
                <Check className="h-5 w-5 text-emerald-400" />
              ) : (
                <Download className="h-5 w-5" />
              )}
            </button>

            {canDelete && (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="h-10 w-10 rounded-full bg-white/10 hover:bg-red-600/80 active:bg-red-700 flex items-center justify-center text-white transition-colors"
                title="Supprimer ce message"
                aria-label="Supprimer ce message"
              >
                <Trash2 className="h-4.5 w-4.5" />
              </button>
            )}
          </div>
        </div>

        <div
          className="relative flex-1 min-h-0 flex items-center justify-center p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          onClick={onClose}
        >
          <div
            className="w-full h-full flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {loading ? (
              <p className="text-white/70 text-sm animate-pulse">Chargement…</p>
            ) : error ? (
              <div className="text-center px-6">
                <p className="text-red-300 text-sm mb-4">{error}</p>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-gray-600 text-white text-sm font-medium"
                >
                  Fermer
                </button>
              </div>
            ) : isImage && blobUrl ? (
              <InteractiveImage src={blobUrl} alt={displayName || 'image'} />
            ) : isPdf && blobUrl ? (
              isNativeApk ? (
                <div className="text-center px-6 py-7 rounded-2xl bg-white/10 border border-white/15 max-w-sm w-full space-y-4">
                  <div className="h-16 w-16 rounded-2xl bg-red-500/20 border border-red-400/30 text-red-200 flex items-center justify-center mx-auto">
                    <FileText className="h-8 w-8" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-white text-sm font-semibold break-words">{displayName || 'Document PDF'}</p>
                    <p className="text-emerald-300 text-xs font-medium">
                      PDF en cache local - prêt à ouvrir sans rechargement
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleOpenExternalPdf()}
                      disabled={saving}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-60"
                    >
                      <ExternalLink className="h-4 w-4 shrink-0" />
                      <span>Ouvrir le PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownload()}
                      disabled={saving}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-sm font-medium whitespace-nowrap disabled:opacity-60"
                    >
                      <Download className="h-4 w-4 shrink-0" />
                      <span>Enregistrer</span>
                    </button>
                  </div>
                </div>
              ) : (
                <iframe
                  src={`${blobUrl}#toolbar=1&view=FitH`}
                  title={displayName}
                  className="w-full h-full max-h-[86vh] rounded-lg bg-white shadow-2xl"
                />
              )
            ) : isAudio && blobUrl ? (
              <div className="text-center px-6 py-8 rounded-2xl bg-white/10 border border-white/15 max-w-sm w-full space-y-4">
                <div className="h-14 w-14 rounded-full bg-emerald-600/30 text-emerald-300 flex items-center justify-center mx-auto">
                  <Mic className="h-7 w-7" />
                </div>
                <p className="text-white text-sm font-medium truncate">{displayName || 'Note vocale'}</p>
                <audio controls autoPlay src={blobUrl} className="w-full" />
              </div>
            ) : (
              <div className="text-center px-6 max-w-sm">
                <FileText className="h-16 w-16 text-white/40 mx-auto mb-4" />
                <p className="text-white text-sm font-medium mb-2">Document joint</p>
                <p className="text-white/60 text-xs mb-6">
                  Aperçu disponible pour les images et PDF. Utilisez le bouton Enregistrer pour ouvrir ce fichier.
                </p>
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium"
                >
                  <Download className="h-4 w-4" />
                  <span>Enregistrer</span>
                </button>
              </div>
            )}
          </div>

          {saveFeedback && (
            <div
              className={`absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 px-3.5 py-2 rounded-full text-xs font-semibold shadow-lg pointer-events-none ${
                saveFeedback.kind === 'ok'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-red-700 text-white'
              }`}
            >
              {saveFeedback.text}
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={(o) => !deleting && setConfirmDeleteOpen(o)}>
        <AlertDialogContent className="z-[10060] w-[calc(100%-2rem)] max-w-sm rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce message ?</AlertDialogTitle>
            <AlertDialogDescription>
              Ce message et sa pièce jointe seront retirés de votre conversation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDelete();
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleting ? 'Suppression...' : 'Supprimer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }

  return modalContent;
}
