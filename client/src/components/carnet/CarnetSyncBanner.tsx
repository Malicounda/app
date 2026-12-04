import { useEffect, useMemo, useState } from 'react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  deleteOutboxItem,
  updateOutboxItem,
} from '@/lib/carnetOfflineDb';
import {
  flushHarvestOutbox,
  getOutboxWorkerState,
  subscribeOutboxWorkerState,
  type OutboxWorkerState,
} from '@/lib/harvestOutboxWorker';
import { LocalOutboxImage } from './LocalOutboxImage';
import type {
  HarvestOutboxItem,
  StorageQuotaReport,
} from '../../../../shared/carnetOfflineHelpers';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  RefreshCw,
  Trash2,
  UploadCloud,
  Wrench,
} from 'lucide-react';

interface CarnetSyncBannerProps {
  pendingItems: HarvestOutboxItem[];
  conflictItems: HarvestOutboxItem[];
  quotaReport: StorageQuotaReport | null;
  permits?: Array<{ id?: number; permitNumber: string; type?: string; status?: string }>;
  externalOpenConflicts?: boolean;
  onExternalConflictsClose?: () => void;
  onOpenCarnetList?: () => void;
}

export function CarnetHarvestStatusBadge({
  syncStatus,
  uploadProgress,
  isValidated,
  onResolveClick,
}: {
  syncStatus?: string;
  uploadProgress?: number;
  isValidated?: boolean;
  onResolveClick?: () => void;
}) {
  if (syncStatus === 'conflict') {
    return (
      <Badge
        variant="destructive"
        onClick={onResolveClick}
        className={`bg-red-600 text-white border-red-700 ${onResolveClick ? 'cursor-pointer hover:bg-red-700' : ''}`}
      >
        <AlertTriangle className="w-3 h-3 mr-1" />
        Action requise
      </Badge>
    );
  }
  if (syncStatus === 'uploading_photo' || syncStatus === 'sending_report') {
    return (
      <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-300">
        <UploadCloud className="w-3 h-3 mr-1 animate-pulse" />
        Envoi... {typeof uploadProgress === 'number' ? `${uploadProgress}%` : ''}
      </Badge>
    );
  }
  if (syncStatus === 'pending') {
    return (
      <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300">
        <Clock className="w-3 h-3 mr-1" />
        En attente
      </Badge>
    );
  }
  if (isValidated) {
    return (
      <Badge className="bg-green-600 text-white border-green-700">
        <CheckCircle2 className="w-3 h-3 mr-1" />
        Envoyé · Validée
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-300">
      <CheckCircle2 className="w-3 h-3 mr-1" />
      Envoyé
    </Badge>
  );
}

export function CarnetSyncBanner({
  pendingItems,
  conflictItems,
  quotaReport,
  permits = [],
  externalOpenConflicts = false,
  onExternalConflictsClose,
  onOpenCarnetList,
}: CarnetSyncBannerProps) {
  const { toast } = useToast();
  const [workerState, setWorkerState] = useState<OutboxWorkerState>(getOutboxWorkerState);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<HarvestOutboxItem | null>(null);
  const [editPermitNumber, setEditPermitNumber] = useState('');
  const [editQuantity, setEditQuantity] = useState('1');
  const [editSpeciesName, setEditSpeciesName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<HarvestOutboxItem | null>(null);

  useEffect(() => {
    return subscribeOutboxWorkerState(setWorkerState);
  }, []);

  useEffect(() => {
    if (externalOpenConflicts && conflictItems.length > 0) {
      setConflictsOpen(true);
    }
  }, [externalOpenConflicts, conflictItems.length]);

  const activePending = useMemo(
    () => pendingItems.filter((i) => i.status !== 'conflict' && i.status !== 'synced'),
    [pendingItems]
  );

  const avgProgress = useMemo(() => {
    if (activePending.length === 0) return 0;
    const sum = activePending.reduce((acc, i) => acc + (Number(i.uploadProgress) || 0), 0);
    return Math.round(sum / activePending.length);
  }, [activePending]);

  const showQuotaAlert = Boolean(quotaReport?.supported && quotaReport.isWarning);
  const hasContent = activePending.length > 0 || conflictItems.length > 0 || showQuotaAlert;

  if (!hasContent) return null;

  const closeConflictsModal = () => {
    setConflictsOpen(false);
    setEditingItem(null);
    onExternalConflictsClose?.();
  };

  const openEditForConflict = (item: HarvestOutboxItem) => {
    setEditingItem(item);
    setEditPermitNumber(String(item.payload?.permitNumber || ''));
    setEditQuantity(String(item.payload?.quantity || 1));
    setEditSpeciesName(String(item.payload?.nom_espece || ''));
  };

  const handleSaveCorrection = async () => {
    if (!editingItem) return;
    const qtyNum = Math.max(1, parseInt(editQuantity, 10) || 1);
    const trimmedPermit = editPermitNumber.trim();
    if (!trimmedPermit) {
      toast({
        title: 'Permis requis',
        description: 'Veuillez indiquer un numéro de permis actif.',
        variant: 'destructive',
      });
      return;
    }

    await updateOutboxItem(editingItem.clientId, {
      status: 'pending',
      conflictCode: null,
      lastError: null,
      nextRetryAt: null,
      attempts: 0,
      payload: {
        ...editingItem.payload,
        permitNumber: trimmedPermit,
        quantity: qtyNum,
        ...(editSpeciesName.trim() ? { nom_espece: editSpeciesName.trim() } : {}),
      },
    });

    toast({
      title: 'Prélèvement corrigé',
      description: 'Remis en file d’envoi. Synchronisation en cours…',
    });
    setEditingItem(null);
    if (conflictItems.length <= 1) {
      closeConflictsModal();
    }
    void flushHarvestOutbox(true);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await deleteOutboxItem(deleteTarget.clientId, true);
    toast({
      title: 'Prélèvement supprimé',
      description: 'Le brouillon en conflit et sa photo locale ont été supprimés.',
    });
    setDeleteTarget(null);
    if (conflictItems.length <= 1) {
      closeConflictsModal();
    }
  };

  const activePermits = permits.filter((p) => String(p.status || '').toLowerCase() === 'active');

  return (
    <div className="mb-2 space-y-1.5 shrink-0">
      {/* Bandeau file d'attente / synchronisation */}
      {(activePending.length > 0 || workerState.isRunning) && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 shadow-xs flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-900">
              <Clock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {activePending.length} prélèvement{activePending.length > 1 ? 's' : ''} en attente
                {workerState.isRunning ? ' — envoi en cours…' : ''}
                {workerState.authPaused ? ' (reconnexion requise)' : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenCarnetList && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onOpenCarnetList}
                  className="h-7 px-2.5 text-xs bg-white border-amber-300 text-amber-900 hover:bg-amber-100"
                >
                  Voir dans Mes Prélèvements
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={workerState.isRunning || (typeof navigator !== 'undefined' && !navigator.onLine)}
                onClick={() => void flushHarvestOutbox(true)}
                className="h-7 px-2.5 text-xs bg-white border-amber-400 text-amber-900 hover:bg-amber-100"
              >
                <RefreshCw className={`w-3.5 h-3.5 mr-1 ${workerState.isRunning ? 'animate-spin' : ''}`} />
                Synchroniser maintenant
              </Button>
            </div>
          </div>
          {workerState.isRunning && (
            <div className="flex items-center gap-2">
              <Progress value={Math.max(5, avgProgress)} className="h-1.5 flex-1 bg-amber-200" />
              <span className="text-[11px] font-medium text-amber-800 w-9 text-right">{avgProgress}%</span>
            </div>
          )}
          {!workerState.isRunning && activePending.some((i) => i.lastError) && (
            <p className="text-[11px] text-amber-800/90 leading-snug">
              {activePending.find((i) => i.lastError)?.lastError}
            </p>
          )}
        </div>
      )}

      {/* Bandeau conflits 409/422 */}
      {conflictItems.length > 0 && (
        <div className="bg-red-50 border border-red-300 rounded-lg px-3 py-2 shadow-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>
              {conflictItems.length} action{conflictItems.length > 1 ? 's' : ''} requise
              {conflictItems.length > 1 ? 's' : ''} (conflit quota/permis — données conservées)
            </span>
          </div>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setConflictsOpen(true)}
            className="h-7 px-2.5 text-xs"
          >
            <Wrench className="w-3.5 h-3.5 mr-1" />
            Résoudre
          </Button>
        </div>
      )}

      {/* Alerte plafond stockage 80 % / 95 % */}
      {showQuotaAlert && quotaReport && (
        <div
          className={`rounded-lg px-3 py-1.5 border text-xs flex items-center gap-2 ${
            quotaReport.isCritical
              ? 'bg-red-50 border-red-300 text-red-900'
              : 'bg-orange-50 border-orange-300 text-orange-900'
          }`}
        >
          <HardDrive className="w-4 h-4 shrink-0" />
          <span>
            Stockage local presque plein ({quotaReport.usagePercent} % utilisés). Synchronisez dès
            que possible pour libérer les photos locales.
          </span>
        </div>
      )}

      {/* Modale de résolution des conflits */}
      <Dialog open={conflictsOpen} onOpenChange={(open) => !open && closeConflictsModal()}>
        <DialogContent className="max-w-lg max-h-[85dvh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-800">
              <AlertTriangle className="w-5 h-5" />
              Prélèvements en conflit ({conflictItems.length})
            </DialogTitle>
            <DialogDescription>
              Le serveur a signalé un conflit métier (quota dépassé ou permis expiré). Vos données et
              photos sont intactes : corrigez le prélèvement ou supprimez-le.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-3 py-2 pr-1">
            {conflictItems.map((item) => {
              const isEditingThis = editingItem?.clientId === item.clientId;
              return (
                <div
                  key={item.clientId}
                  className="border border-red-200 bg-red-50/40 rounded-lg p-3 space-y-2.5"
                >
                  <div className="flex items-start gap-3">
                    {item.photoId ? (
                      <LocalOutboxImage
                        localPhotoId={item.photoId}
                        alt={item.payload?.nom_espece || 'Photo conflit'}
                        className="w-16 h-16 rounded-md object-cover border border-red-200 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-md bg-stone-100 flex items-center justify-center text-xl shrink-0">
                        🦌
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-sm font-bold text-stone-900 truncate">
                        {item.payload?.nom_espece || 'Espèce déclarée'} (×{item.payload?.quantity || 1})
                      </p>
                      <p className="text-xs text-stone-600">
                        Permis : <span className="font-mono">{item.payload?.permitNumber || '—'}</span>
                      </p>
                      <p className="text-xs text-red-700 font-medium break-words">
                        HTTP {item.conflictCode || 409} : {item.lastError || 'Conflit détecté par le serveur'}
                      </p>
                    </div>
                  </div>

                  {isEditingThis ? (
                    <div className="bg-white rounded-md p-2.5 border border-stone-200 space-y-2">
                      <div>
                        <Label className="text-xs">Numéro de permis</Label>
                        {activePermits.length > 0 ? (
                          <Select value={editPermitNumber} onValueChange={setEditPermitNumber}>
                            <SelectTrigger className="h-8 text-xs mt-1">
                              <SelectValue placeholder="Sélectionner un permis actif" />
                            </SelectTrigger>
                            <SelectContent>
                              {activePermits.map((p) => (
                                <SelectItem key={p.permitNumber} value={p.permitNumber}>
                                  {p.permitNumber} {p.type ? `- ${p.type}` : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            value={editPermitNumber}
                            onChange={(e) => setEditPermitNumber(e.target.value)}
                            className="h-8 text-xs mt-1"
                          />
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">Quantité</Label>
                          <Input
                            type="number"
                            min={1}
                            value={editQuantity}
                            onChange={(e) => setEditQuantity(e.target.value)}
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                        <div>
                          <Label className="text-xs">Nom espèce</Label>
                          <Input
                            value={editSpeciesName}
                            onChange={(e) => setEditSpeciesName(e.target.value)}
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditingItem(null)}>
                          Annuler
                        </Button>
                        <Button size="sm" onClick={() => void handleSaveCorrection()}>
                          Valider et renvoyer
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(item)}
                        className="h-7 text-xs border-red-300 text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-1" />
                        Supprimer
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => openEditForConflict(item)}
                        className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                      >
                        <Wrench className="w-3.5 h-3.5 mr-1" />
                        Corriger
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeConflictsModal}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation explicite avant suppression d'un prélèvement en conflit */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce prélèvement local ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action supprimera définitivement le brouillon et la photo locale associée. Elle
              est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDelete()}
              className="bg-red-600 hover:bg-red-700"
            >
              Supprimer définitivement
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
