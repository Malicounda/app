import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { KeyRound, Loader2, Mail, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";

export default function SuperAdminTwoFactorDialog() {
  const {
    pendingTwoFactor,
    verifyTwoFactor,
    resendTwoFactorOtp,
    cancelTwoFactor,
  } = useAuth();
  const { toast } = useToast();

  const [code, setCode] = useState("");
  const [useBackupMode, setUseBackupMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (pendingTwoFactor) {
      setCode("");
      setUseBackupMode(false);
      setErrorMsg(null);
      setCooldown(pendingTwoFactor.method === "email" ? 30 : 0);
    }
  }, [pendingTwoFactor?.challengeToken]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  if (!pendingTwoFactor) return null;

  const isEmailMethod = pendingTwoFactor.method === "email";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim();
    if (useBackupMode ? cleaned.replace(/[^A-Za-z0-9]/g, "").length < 8 : cleaned.length !== 6) {
      setErrorMsg(
        useBackupMode
          ? "Saisissez un code de secours valide (8 caractères, ex. ABCD-1234)."
          : "Veuillez saisir les 6 chiffres du code de vérification.",
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await verifyTwoFactor(cleaned);
      if (res?.usedBackupCode) {
        toast({
          title: "Connexion avec code de secours",
          description: "Ce code à usage unique a été consommé. Pensez à vérifier vos codes de secours dans votre profil.",
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Code de vérification invalide ou expiré.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resending || cooldown > 0) return;
    setResending(true);
    setErrorMsg(null);
    try {
      const msg = await resendTwoFactorOtp();
      setCooldown(30);
      toast({
        title: "Code renvoyé",
        description: msg || "Un nouveau code à 6 chiffres a été envoyé à votre adresse e-mail.",
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Impossible de renvoyer le code pour le moment.");
    } finally {
      setResending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(pendingTwoFactor)}
      onOpenChange={(open) => {
        if (!open && !submitting) {
          cancelTwoFactor();
        }
      }}
    >
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
        <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-900 text-white text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-white">
            <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" />
            <span>Vérification 2FA SuperAdmin</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300 mt-1">
            {useBackupMode
              ? "Saisissez l'un de vos 8 codes de secours à usage unique."
              : isEmailMethod
                ? `Saisissez le code à 6 chiffres envoyé à ${pendingTwoFactor.maskedEmail || "votre adresse e-mail"}.`
                : "Saisissez le code à 6 chiffres affiché dans votre application Authenticator."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-slate-700">
            {useBackupMode ? (
              <KeyRound className="h-4 w-4 text-amber-600 shrink-0" />
            ) : isEmailMethod ? (
              <Mail className="h-4 w-4 text-emerald-700 shrink-0" />
            ) : (
              <Smartphone className="h-4 w-4 text-emerald-700 shrink-0" />
            )}
            <span className="leading-snug">
              {useBackupMode
                ? "Mode secours actif : chaque code ne peut être utilisé qu'une seule fois."
                : isEmailMethod
                  ? "Le code expire dans 5 minutes. Vérifiez aussi vos courriers indésirables si besoin."
                  : "Google Authenticator, Microsoft Authenticator ou Authy (code renouvelé toutes les 30 s)."}
            </span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sa-2fa-login-code" className="text-xs font-semibold text-slate-800">
              {useBackupMode ? "Code de secours (XXXX-XXXX)" : "Code de vérification à 6 chiffres"}
            </Label>
            <Input
              id="sa-2fa-login-code"
              type="text"
              autoFocus
              autoComplete="one-time-code"
              inputMode={useBackupMode ? "text" : "numeric"}
              maxLength={useBackupMode ? 12 : 6}
              placeholder={useBackupMode ? "ABCD-1234" : "000000"}
              value={code}
              onChange={(e) => {
                setErrorMsg(null);
                if (useBackupMode) {
                  setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12));
                } else {
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                }
              }}
              disabled={submitting}
              className={`h-12 text-center font-mono text-xl bg-white ${
                useBackupMode ? "tracking-[0.2em]" : "tracking-[0.45em]"
              }`}
            />
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setUseBackupMode((prev) => !prev);
                setCode("");
                setErrorMsg(null);
              }}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline-offset-2 hover:underline"
            >
              {useBackupMode ? "Revenir au code à 6 chiffres" : "Utiliser un code de secours"}
            </button>

            {isEmailMethod && !useBackupMode && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={resending || cooldown > 0}
                onClick={() => void handleResend()}
                className="h-7 px-2 text-xs text-emerald-700 hover:text-emerald-800 gap-1 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${resending ? "animate-spin" : ""}`} />
                <span>{cooldown > 0 ? `Renvoyer (${cooldown} s)` : "Renvoyer le code"}</span>
              </Button>
            )}
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={cancelTwoFactor}
              className="whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={
                submitting ||
                (useBackupMode ? code.replace(/[^A-Za-z0-9]/g, "").length < 8 : code.length !== 6)
              }
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0 gap-1.5"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
              <span>Valider et se connecter</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
