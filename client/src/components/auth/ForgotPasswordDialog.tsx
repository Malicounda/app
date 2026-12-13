import {
  PasswordMatchIndicator,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";

interface ForgotPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domain: string;
  accentColor?: string;
}

type Step = "email" | "reset";

export default function ForgotPasswordDialog({
  open,
  onOpenChange,
  domain,
  accentColor,
}: ForgotPasswordDialogProps) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resetState = () => {
    setStep("email");
    setEmail("");
    setCode("");
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setIsSubmitting(false);
    setInfoMessage(null);
    setErrorMessage(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      resetState();
    }
  };

  const sendOtpCode = async (targetEmail: string) => {
    const cleaned = targetEmail.trim().toLowerCase();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      setErrorMessage("Veuillez saisir une adresse e-mail valide.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await apiRequest<{ ok?: boolean; message?: string }>({
        url: "/api/auth/forgot-password",
        method: "POST",
        data: { email: cleaned, domain },
        silent: true,
      });
      setEmail(cleaned);
      setInfoMessage(
        res?.message ||
          "Si un compte est associé à cette adresse e-mail, un code à 6 chiffres vient d'être envoyé."
      );
      setStep("reset");
    } catch (err: any) {
      setErrorMessage(
        err?.message || "Impossible d'envoyer le code pour le moment. Réessayez plus tard."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await sendOtpCode(email);
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setErrorMessage(null);

    const trimmedCode = code.trim();
    if (!/^\d{6}$/.test(trimmedCode)) {
      setErrorMessage("Le code de vérification doit contenir exactement 6 chiffres.");
      return;
    }
    if (newPassword.length < 6) {
      setErrorMessage("Le nouveau mot de passe doit contenir au moins 6 caractères.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("Les deux mots de passe ne correspondent pas.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ ok?: boolean; message?: string }>({
        url: "/api/auth/reset-password",
        method: "POST",
        data: {
          email: email.trim().toLowerCase(),
          code: trimmedCode,
          newPassword,
          domain,
        },
        silent: true,
      });

      toast({
        title: "Mot de passe mis à jour",
        description:
          res?.message ||
          "Votre mot de passe a été réinitialisé. Vous pouvez maintenant vous connecter.",
      });
      handleOpenChange(false);
    } catch (err: any) {
      setErrorMessage(
        err?.message || "Code invalide ou expiré. Vérifiez le code reçu ou demandez-en un nouveau."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const buttonStyle = accentColor ? { backgroundColor: accentColor } : undefined;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            {step === "email" ? (
              <KeyRound className="h-5 w-5 text-emerald-700" style={accentColor ? { color: accentColor } : undefined} />
            ) : (
              <ShieldCheck className="h-5 w-5 text-emerald-700" style={accentColor ? { color: accentColor } : undefined} />
            )}
            {step === "email" ? "Mot de passe oublié" : "Créer un nouveau mot de passe"}
          </DialogTitle>
          <DialogDescription>
            {step === "email"
              ? "Saisissez l'adresse e-mail associée à votre compte pour recevoir un code de vérification à 6 chiffres."
              : "Saisissez le code à 6 chiffres reçu par e-mail ainsi que votre nouveau mot de passe."}
          </DialogDescription>
        </DialogHeader>

        {infoMessage && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
            {infoMessage}
          </div>
        )}

        {errorMessage && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            {errorMessage}
          </div>
        )}

        {step === "email" ? (
          <form onSubmit={handleRequestSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-password-email">Adresse e-mail</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  id="forgot-password-email"
                  type="email"
                  autoComplete="email"
                  placeholder="exemple@domaine.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isSubmitting}
                  required
                  className="h-11 pl-10"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={isSubmitting || !email.trim()}
              className="w-full h-11 bg-emerald-700 hover:bg-emerald-800 text-white"
              style={buttonStyle}
            >
              {isSubmitting ? (
                <>
                  <Spinner className="mr-2 h-4 w-4" />
                  Envoi du code...
                </>
              ) : (
                "Envoyer le code par e-mail"
              )}
            </Button>

            <div className="text-center pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  const cleaned = email.trim().toLowerCase();
                  if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
                    setErrorMessage("Saisissez d'abord votre adresse e-mail ci-dessus, puis cliquez ici.");
                    return;
                  }
                  setEmail(cleaned);
                  setErrorMessage(null);
                  setInfoMessage("Saisissez le code à 6 chiffres reçu par e-mail et définissez votre nouveau mot de passe.");
                  setStep("reset");
                }}
                className="text-xs text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-50"
              >
                J&apos;ai déjà un code à 6 chiffres
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleResetSubmit} className="space-y-3.5">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 border border-slate-200">
              <span className="truncate font-medium">{email}</span>
              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                className="ml-2 inline-flex items-center gap-1 text-slate-700 hover:underline shrink-0"
              >
                <ArrowLeft className="h-3 w-3" />
                Modifier
              </button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="forgot-password-otp">Code de vérification (6 chiffres)</Label>
              <Input
                id="forgot-password-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                disabled={isSubmitting}
                required
                className="h-11 text-center font-mono text-lg tracking-[0.35em]"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="forgot-password-new">Nouveau mot de passe</Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  id="forgot-password-new"
                  type={showNewPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Minimum 6 caractères"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={isSubmitting}
                  required
                  className="h-11 pl-10 pr-10"
                />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showNewPassword ? "Masquer" : "Afficher"}
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <PasswordStrengthMeter password={newPassword} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="forgot-password-confirm">Confirmer le nouveau mot de passe</Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    id="forgot-password-confirm"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Répétez le mot de passe"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isSubmitting}
                    required
                    className={`h-11 pl-10 pr-10 ${
                      confirmPassword
                        ? newPassword === confirmPassword
                          ? "border-emerald-500 focus-visible:ring-emerald-500"
                          : "border-red-500 focus-visible:ring-red-500"
                        : ""
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showConfirmPassword ? "Masquer" : "Afficher"}
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <PasswordMatchIndicator password={newPassword} confirmPassword={confirmPassword} />
              </div>

              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  code.length !== 6 ||
                  newPassword.length < 6 ||
                  newPassword !== confirmPassword
                }
              className="w-full h-11 bg-emerald-700 hover:bg-emerald-800 text-white"
              style={buttonStyle}
            >
              {isSubmitting ? (
                <>
                  <Spinner className="mr-2 h-4 w-4" />
                  Réinitialisation...
                </>
              ) : (
                "Valider le nouveau mot de passe"
              )}
            </Button>

            <div className="text-center">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => sendOtpCode(email)}
                className="text-xs text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-50"
              >
                Vous n&apos;avez rien reçu ? Renvoyer un nouveau code
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
