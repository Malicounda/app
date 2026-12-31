import React, { useEffect, useState, useRef, ChangeEvent } from 'react';
import { Button } from '../ui/button';
import { DatePickerInput } from '../ui/date-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { useToast } from '../../hooks/use-toast';
import { Alert, AlertDescription } from '../ui/alert';
import { AlertCircle, FileText, Upload as UploadIcon, X, Camera } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import CameraCaptureModal from '../messaging/CameraCaptureModal';
import { compressImageFileToWebp, isImageUploadFile, resolveImageMime } from '../../lib/imageCompression';
import { useAuth } from '../../contexts/AuthContext';

interface FileUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document?: {
    id: string;
    title: string;
    description?: string;
  } | null;
  onUpload: (file: File, meta?: { expiryDate?: string; issueDate?: string; type?: string }) => Promise<void>;
  providedDocumentTypes?: string[];
}

export function FileUploadDialog({ open, onOpenChange, document, onUpload, providedDocumentTypes = [] }: FileUploadDialogProps) {
  const { user } = useAuth();
  const isPhotoEditRestricted = user?.role === 'hunter' || user?.role === 'hunting-guide';
  const [file, setFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const [expiryDate, setExpiryDate] = useState<string>("");
  const [showCameraModal, setShowCameraModal] = useState(false);

  const ALLOWED_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/pjpeg', 'image/webp'];
  const ALLOWED_EXTENSIONS = /\.(pdf|jpe?g|png|webp)$/i;
  const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selectedFile = e.target.files[0];

      // Validate file type (with extension fallback for mobile WebViews)
      const resolvedMime = resolveImageMime(selectedFile);
      const mimeOk = ALLOWED_FILE_TYPES.includes(resolvedMime);
      const extOk = !resolvedMime && ALLOWED_EXTENSIONS.test(selectedFile.name || '');
      if (!mimeOk && !extOk) {
        setError('Type de fichier non pris en charge. Veuillez télécharger un fichier PDF, JPG, PNG ou WebP.');
        return;
      }

      const processedFile = isImageUploadFile(selectedFile)
        ? await compressImageFileToWebp(selectedFile, {
            maxDimension: isHunterPhoto ? 1024 : 1600,
            quality: 0.82,
          })
        : selectedFile;

      // Validate file size
      if (processedFile.size > MAX_FILE_SIZE) {
        setError('La taille du fichier ne doit pas dépasser 5 Mo.');
        return;
      }

      setFile(processedFile);
      setError(null);
    }
  };

  const handleRemoveFile = () => {
    setFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const [selectedType, setSelectedType] = useState<string>("");
  const effectiveDocType = document?.id || selectedType;
  const isHunterPhoto = effectiveDocType === 'hunterPhoto';
  const hideExpiryDate = effectiveDocType === 'hunterPhoto' || effectiveDocType === 'moralCertificate';

  useEffect(() => {
    if (!open) {
      setError(null);
      setFile(null);
      setExpiryDate("");
      setSelectedType("");
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } else {
      setError(null);
    }
  }, [open, document?.id]);

  const handleUpload = async () => {
    if (!file) {
      setError('Veuillez sélectionner un fichier à téléverser.');
      return;
    }

    if (!document && !selectedType) {
      setError('Veuillez sélectionner le type de document.');
      return;
    }

    if (isHunterPhoto && isPhotoEditRestricted) {
      setError('Seuls les agents et administrateurs sont autorisés à modifier la photo de profil.');
      return;
    }

    setError(null);
    try {
      setIsUploading(true);
      const meta: { expiryDate?: string; type?: string } = {};
      if (!hideExpiryDate && expiryDate) meta.expiryDate = expiryDate; // format attendu: YYYY-MM-DD
      if (!document) meta.type = selectedType; // If no document, pass the selected type

      await onUpload(file, meta);

      if (isHunterPhoto) {
        window.dispatchEvent(new CustomEvent('hunter:photo-updated'));
      }

      // Reset form
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setExpiryDate("");
      setSelectedType("");

      onOpenChange(false);
    } catch (err: any) {
      console.error('Error uploading file:', err);
      setError(err?.message || 'Une erreur est survenue lors du téléversement du fichier. Veuillez réessayer.');
    } finally {
      setIsUploading(false);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  return (
    <>
    <Dialog open={open && !showCameraModal} onOpenChange={(nextOpen) => {
      if (!showCameraModal) onOpenChange(nextOpen);
    }}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-[480px] max-h-[86dvh] p-0 overflow-hidden flex flex-col rounded-2xl gap-0 border border-slate-200 shadow-2xl">
        <DialogHeader className="shrink-0 px-4 sm:px-5 pt-4 pb-3 border-b border-slate-100 pr-10 text-left min-w-0">
          <DialogTitle className="text-base sm:text-lg font-bold text-slate-900">
            {document ? `Mettre à jour ${document.title}` : 'Téléverser un document'}
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm text-slate-500">
            {document ? (
              <>
                Téléversez le document pour : <span className="font-semibold text-slate-700">{document.title}</span>
                {document.description && (
                  <div className="text-xs text-muted-foreground mt-1">{document.description}</div>
                )}
              </>
            ) : (
              'Sélectionnez le type de document et le fichier à téléverser'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain subtle-scrollbar px-4 sm:px-5 py-3.5 space-y-3.5 min-w-0">
          {!document && (
            <div className="grid gap-1.5">
              <label className="text-xs sm:text-sm font-medium text-slate-700" htmlFor="document-type">Type de document</label>
              <Select
                value={selectedType}
                onValueChange={(value) => {
                  setSelectedType(value);
                  setError(null);
                }}
              >
                <SelectTrigger className="w-full bg-white h-10 rounded-xl">
                  <SelectValue placeholder="Sélectionnez un type" />
                </SelectTrigger>
                <SelectContent className="z-[10050]">
                  <SelectItem value="idCardDocument" disabled={providedDocumentTypes.includes('idCardDocument')}>Pièce d'identité</SelectItem>
                  <SelectItem value="weaponPermit" disabled={providedDocumentTypes.includes('weaponPermit')}>Permis de Port d'Arme</SelectItem>
                  {!isPhotoEditRestricted && (
                    <SelectItem value="hunterPhoto" disabled={providedDocumentTypes.includes('hunterPhoto')}>Photo du Chasseur</SelectItem>
                  )}
                  <SelectItem value="treasuryStamp" disabled={providedDocumentTypes.includes('treasuryStamp')}>Timbre Impôt</SelectItem>
                  <SelectItem value="weaponReceipt" disabled={providedDocumentTypes.includes('weaponReceipt')}>Quittance de l'Arme par le Trésor</SelectItem>
                  <SelectItem value="insurance" disabled={providedDocumentTypes.includes('insurance')}>Assurance</SelectItem>
                  <SelectItem value="moralCertificate" disabled={providedDocumentTypes.includes('moralCertificate')}>Club de Tir (carte) / ou Justificatif</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs sm:text-sm">{error}</AlertDescription>
            </Alert>
          )}

          {!file ? (
            <div className="relative flex items-center justify-center w-full">
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowCameraModal(true);
                }}
                className="absolute top-2.5 right-2.5 p-2 bg-white rounded-full shadow-md text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 z-10 cursor-pointer transition-all hover:scale-105"
                title="Prendre une photo avec la caméra"
              >
                <Camera className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
              <label
                htmlFor="file-upload"
                className="flex flex-col items-center justify-center w-full h-36 sm:h-48 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer bg-slate-50 hover:bg-slate-100 transition-colors"
              >
                <div className="flex flex-col items-center justify-center px-4 text-center">
                  <UploadIcon className="w-8 h-8 sm:w-9 sm:h-9 mb-2 text-slate-400" />
                  <p className="mb-1 text-xs sm:text-sm text-slate-600">
                    <span className="font-semibold text-emerald-700">Cliquez pour téléverser</span> ou glissez-déposez
                  </p>
                  <p className="text-[11px] text-slate-500">
                    PDF, JPG, PNG ou WebP (max. 5 Mo)
                  </p>
                </div>
                <input
                  id="file-upload"
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={handleFileChange}
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                />
              </label>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl p-3 bg-white min-w-0 overflow-hidden">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center space-x-3 min-w-0 flex-1">
                  <div className="p-2 rounded-full bg-emerald-50 shrink-0">
                    <FileText className="h-5 w-5 text-emerald-700" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-xs sm:text-sm break-all [overflow-wrap:anywhere]">{file.name}</p>
                    <p className="text-[11px] text-slate-500">{formatFileSize(file.size)}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  onClick={handleRemoveFile}
                >
                  <X className="h-4 w-4" />
                  <span className="sr-only">Supprimer le fichier</span>
                </Button>
              </div>
            </div>
          )}

          {/* Date d'expiration optionnelle (masquée pour Photo du Chasseur et Certificat de Bonne Vie et Mœurs) */}
          {!hideExpiryDate && (
            <div className="grid gap-1.5">
              <label className="text-xs sm:text-sm font-medium text-slate-700" htmlFor="expiry-date">Date d&apos;expiration (optionnel)</label>
              <DatePickerInput
                id="expiry-date"
                value={expiryDate}
                onChange={(iso) => setExpiryDate(iso)}
                fromYear={2010}
                toYear={new Date().getFullYear() + 15}
                placeholder="JJ/MM/AAAA"
              />
              <p className="text-[11px] text-muted-foreground leading-snug">Laissez vide pour laisser le système calculer automatiquement si applicable (ex: Timbre Impôt).</p>
            </div>
          )}

          <div className="text-[11px] text-muted-foreground">
            <p>Formats acceptés : .pdf, .jpg, .jpeg, .png (max. 5 Mo)</p>
          </div>
        </div>

        <DialogFooter className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isUploading}
            className="w-full sm:w-auto h-10 rounded-xl"
          >
            Annuler
          </Button>
          <Button
            type="button"
            onClick={handleUpload}
            disabled={!file || isUploading}
            className="w-full sm:w-auto h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            {isUploading ? 'Téléversement en cours...' : 'Téléverser le document'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <CameraCaptureModal
      open={showCameraModal}
      onClose={() => setShowCameraModal(false)}
      onCapture={(capturedFile) => {
        setFile(capturedFile);
        setError(null);
      }}
    />
    </>
  );
}
