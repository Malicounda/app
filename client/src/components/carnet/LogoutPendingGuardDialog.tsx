import { useEffect, useState } from 'react';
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
import { useAuth } from '@/contexts/AuthContext';
import { flushHarvestOutbox } from '@/lib/harvestOutboxWorker';
import { AlertTriangle } from 'lucide-react';

/**
 * Intercepte l'événement `carnet-logout-blocked` si des prélèvements hors-ligne
 * ne sont pas encore synchronisés, afin d'avertir l'utilisateur et de bloquer la perte accidentelle.
 */
export function LogoutPendingGuardDialog() {
  const { forceLogout } = useAuth();
  const [open, setOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const onBlocked = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pendingCount?: number }>)?.detail;
      setPendingCount(Number(detail?.pendingCount || 0));
      setOpen(true);
    };
    window.addEventListener('carnet-logout-blocked', onBlocked);
    return () => window.removeEventListener('carnet-logout-blocked', onBlocked);
  }, []);

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-amber-800">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
            Prélèvements non synchronisés ({pendingCount})
          </AlertDialogTitle>
          <AlertDialogDescription>
            Vous avez {pendingCount} prélèvement{pendingCount > 1 ? 's' : ''} enregistré
            {pendingCount > 1 ? 's' : ''} localement qui {pendingCount > 1 ? "n'ont" : "n'a"} pas
            encore été envoyé{pendingCount > 1 ? 's' : ''} au serveur. Par sécurité, la déconnexion
            est bloquée pour éviter toute perte de photo ou donnée.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={() => {
              void flushHarvestOutbox(true);
              setOpen(false);
            }}
          >
            Rester connecté et synchroniser
          </AlertDialogCancel>
          <AlertDialogAction
            className="bg-red-600 hover:bg-red-700"
            onClick={() => {
              setOpen(false);
              void forceLogout();
            }}
          >
            Forcer déconnexion (effacer local)
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
