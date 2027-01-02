import { useState } from "react";
import { AlertTriangle, Eye, EyeOff, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { getSystemMessage } from "@/lib/systemMessages";

interface DeleteMyAccountSectionProps {
  roleLabel?: string;
}

export default function DeleteMyAccountSection({ roleLabel = "votre compte" }: DeleteMyAccountSectionProps) {
  const { logout } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const msgMeta = getSystemMessage("account_deletion_confirm");

  const handleConfirm = async () => {
    setErrorMsg(null);
    if (!currentPassword.trim()) {
      setErrorMsg("Veuillez saisir votre mot de passe actuel pour confirmer.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; mode: string; message: string }>({
        url: "/api/auth/me/request-deletion",
        method: "POST",
        silent: true,
        data: {
          currentPassword,
          reason: reason.trim() || undefined,
        },
      });
      setOpen(false);
      setCurrentPassword("");
      setReason("");
      toast({
        title: "Demande prise en compte",
        description:
          res?.message ||
          "Votre compte a été désactivé suite à votre demande de suppression.",
      });
      try {
        await logout();
      } catch {
        window.location.href = "/login";
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Impossible de traiter votre demande de suppression.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Card className="border-red-200/80 shadow-xs bg-red-50/20">
        <CardHeader className="p-4 sm:p-5 pb-3">
          <CardTitle className="text-base flex items-center gap-2 text-red-900">
            <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" />
            <span>Suppression du compte</span>
          </CardTitle>
          <CardDescription className="text-xs text-slate-600 leading-relaxed">
            Vous pouvez demander la suppression de {roleLabel}. Votre compte sera immédiatement désactivé ; les permis, taxes et prélèvements synchronisés restent conservés jusqu&apos;à la fin de la campagne avant clôture définitive par l&apos;administration.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 sm:p-5 pt-0 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500 min-w-0 flex-1">
            En cas d&apos;absence totale d&apos;activité réglementaire (0 permis, 0 taxe, 0 prélèvement), la suppression et la libération de vos identifiants sont immédiates.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setErrorMsg(null);
              setCurrentPassword("");
              setReason("");
              setOpen(true);
            }}
            className="text-red-700 border-red-300 hover:bg-red-50 hover:text-red-800 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5 mr-1.5 shrink-0" />
            <span>Supprimer mon compte</span>
          </Button>
        </CardContent>
      </Card>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!submitting) {
            setOpen(next);
            if (!next) setErrorMsg(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-red-900">
              <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
              <span>{msgMeta.title}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 pt-1 leading-relaxed">
              {msgMeta.body}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {errorMsg && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {errorMsg}
              </div>
            )}

            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
              Si vous changez d&apos;avis avant la clôture de la campagne, vous pourrez solliciter la réactivation auprès du Super-Administrateur depuis l&apos;écran de connexion.
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="delete-account-password" className="text-xs font-medium">
                Mot de passe actuel (obligatoire)
              </Label>
              <div className="relative">
                <Input
                  id="delete-account-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Saisissez votre mot de passe actuel"
                  disabled={submitting}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? "Masquer" : "Afficher"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="delete-account-reason" className="text-xs font-medium">
                Motif (facultatif)
              </Label>
              <textarea
                id="delete-account-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex. Arrêt temporaire ou définitif de l'activité"
                disabled={submitting}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => setOpen(false)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={submitting || !currentPassword.trim()}
              onClick={handleConfirm}
              className="whitespace-nowrap"
            >
              {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Confirmer la suppression
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
