import { citesFetch } from '@/lib/citesFetch';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Camera, Loader2, Maximize2, Trash2, ZoomIn } from 'lucide-react';
import React, { useEffect, useState } from 'react';

export interface CitesAttachmentSummary {
  id: number;
  docType: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedByName?: string | null;
  createdAt?: string;
}

interface CitesSpecimenPhotosGalleryProps {
  permitId: number;
  attachments: CitesAttachmentSummary[];
  title?: string;
  canDelete?: boolean;
  onDelete?: (attachmentId: number) => void;
  /** Panneau latéral optionnel (ex: pièces justificatives dans la modale de détail) */
  rightPanel?: React.ReactNode;
  /** Action du bouton plein écran (ex: voir toutes les photos et pièces jointes) */
  onExpand?: () => void;
  /** Masque la colonne photos si aucune photo spécimen et qu'un panneau droit est fourni */
  hideEmptyWithRightPanel?: boolean;
  /** Masque totalement le bloc s'il n'y a aucune photo spécimen et aucun panneau droit */
  hideWhenEmpty?: boolean;
}

export default function CitesSpecimenPhotosGallery({
  permitId,
  attachments,
  title = 'Photos des spécimens / marquages',
  canDelete = false,
  onDelete,
  rightPanel,
  onExpand,
  hideEmptyWithRightPanel = false,
  hideWhenEmpty = false,
}: CitesSpecimenPhotosGalleryProps) {
  const photos = attachments.filter(
    (a) => String(a.docType).toUpperCase() === 'PHOTO_SPECIMEN'
  );

  const [dataUrls, setDataUrls] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const [previewPhoto, setPreviewPhoto] = useState<{
    fileName: string;
    dataUrl: string;
    docType: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const toLoad = photos.filter((p) => !dataUrls[p.id] && !failed[p.id]);
    if (toLoad.length === 0) return;

    toLoad.forEach(async (p) => {
      try {
        const res = await citesFetch(`/api/cites/permits/${permitId}/attachments/${p.id}`);
        if (!res.ok) throw new Error('fetch-failed');
        const json = await res.json();
        if (!cancelled && typeof json?.fileData === 'string') {
          setDataUrls((prev) => ({ ...prev, [p.id]: json.fileData }));
        }
      } catch {
        if (!cancelled) {
          setFailed((prev) => ({ ...prev, [p.id]: true }));
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [permitId, photos.map((p) => p.id).join(',')]);

  if (photos.length === 0 && !rightPanel) {
    if (hideWhenEmpty) return null;
    return (
      <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-900 flex items-center gap-2">
        <Camera className="w-4 h-4 text-amber-700 shrink-0" />
        <span>Aucune photo du spécimen jointe à ce dossier.</span>
      </div>
    );
  }

  const renderPhotoCard = (p: CitesAttachmentSummary, compact: boolean) => {
    const src = dataUrls[p.id];
    const isSpecimen = String(p.docType).toUpperCase() === 'PHOTO_SPECIMEN';
    return (
      <div
        key={p.id}
        className={`group relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden flex flex-col min-w-0 ${
          compact ? '' : 'w-full max-w-[230px]'
        }`}
      >
        <button
          type="button"
          disabled={!src}
          onClick={() =>
            src &&
            setPreviewPhoto({
              fileName: p.fileName,
              dataUrl: src,
              docType: isSpecimen ? 'Photo spécimen' : p.docType,
            })
          }
          className="relative aspect-[4/3] w-full bg-slate-100 flex items-center justify-center overflow-hidden focus:outline-none focus:ring-2 focus:ring-teal-600/40"
        >
          {src ? (
            <>
              <img
                src={src}
                alt={p.fileName}
                className="w-full h-full object-cover transition-transform group-hover:scale-[1.03]"
              />
              <span
                className={`absolute bottom-1.5 right-1.5 rounded-full bg-black/60 text-white flex items-center justify-center ${
                  compact ? 'h-5 w-5' : 'h-6 w-6'
                }`}
              >
                <ZoomIn className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
              </span>
            </>
          ) : failed[p.id] ? (
            <span className="text-[10px] text-slate-400 px-2 text-center">Aperçu indisponible</span>
          ) : (
            <Loader2 className={`${compact ? 'w-4 h-4' : 'w-5 h-5'} text-slate-400 animate-spin`} />
          )}
        </button>

        <div
          className={`${
            compact ? 'px-1.5 py-1' : 'px-2 py-1.5'
          } flex items-center justify-between gap-1 bg-white border-t border-slate-100 min-w-0`}
        >
          <div className="min-w-0 flex-1">
            <p className={`${compact ? 'text-[10px]' : 'text-[11px]'} font-medium text-slate-800 truncate`}>
              {p.fileName}
            </p>
            <p className={`${compact ? 'text-[9px]' : 'text-[10px]'} text-slate-500 truncate`}>
              {compact
                ? `${(p.fileSize / 1024).toFixed(0)} Ko`
                : `${isSpecimen ? 'Spécimen / marquage' : p.docType} • ${(p.fileSize / 1024).toFixed(0)} Ko`}
            </p>
          </div>
          {canDelete && onDelete && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onDelete(p.id)}
              aria-label="Supprimer cette photo"
              className={`${compact ? 'h-6 w-6' : 'h-7 w-7'} p-0 text-red-600 hover:bg-red-50 shrink-0`}
            >
              <Trash2 className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            </Button>
          )}
        </div>
      </div>
    );
  };

  const galleryContent = (
    <div className="space-y-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
          <Camera className="w-4 h-4 text-teal-700 shrink-0" />
          <span className="truncate">
            {title} ({photos.length})
          </span>
        </p>
        {onExpand && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onExpand}
            aria-label="Afficher en plein écran"
            title="Plein écran (photos et pièces)"
            className="h-7 w-7 p-0 shrink-0 bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>

      {photos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-900 flex items-center gap-2">
          <Camera className="w-4 h-4 text-amber-700 shrink-0" />
          <span>Aucune photo du spécimen jointe à ce dossier.</span>
        </div>
      ) : photos.length === 1 ? (
        <div className="flex justify-center">{renderPhotoCard(photos[0], false)}</div>
      ) : (
        <div
          className={
            rightPanel
              ? `grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2 ${
                  photos.length > 4 ? 'max-h-[300px] overflow-y-auto overscroll-y-contain pr-1' : ''
                }`
              : `grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 ${
                  photos.length > 6 ? 'max-h-[380px] overflow-y-auto overscroll-y-contain pr-1' : ''
                }`
          }
        >
          {photos.map((p) => renderPhotoCard(p, true))}
        </div>
      )}
    </div>
  );

  const collapseLeft = Boolean(hideEmptyWithRightPanel && rightPanel && photos.length === 0);

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden min-w-0">
      {rightPanel ? (
        collapseLeft ? (
          <div className="p-3 min-w-0">{rightPanel}</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch min-w-0">
            <div className="lg:col-span-5 p-3 min-w-0">{galleryContent}</div>
            <div className="lg:col-span-7 p-3 min-w-0 border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col">
              {rightPanel}
            </div>
          </div>
        )
      ) : (
        <div className="p-3 min-w-0">{galleryContent}</div>
      )}

      {/* Aperçu photo strictement adapté aux proportions (règle SCODI n°4) */}
      <Dialog open={Boolean(previewPhoto)} onOpenChange={(o) => !o && setPreviewPhoto(null)}>
        <DialogContent className="w-fit max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] p-3 sm:p-4 overflow-hidden flex flex-col gap-2 rounded-2xl">
          <DialogHeader className="pr-7 text-left">
            <DialogTitle className="text-sm font-semibold truncate max-w-[min(75vw,600px)]">
              {previewPhoto?.fileName}
            </DialogTitle>
          </DialogHeader>
          {previewPhoto && (
            <img
              src={previewPhoto.dataUrl}
              alt={previewPhoto.fileName}
              className="max-w-[calc(100vw-3rem)] max-h-[calc(100dvh-7.5rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] w-auto h-auto object-contain rounded-lg bg-slate-950/5 mx-auto"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
