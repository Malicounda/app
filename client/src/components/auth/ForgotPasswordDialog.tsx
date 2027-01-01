import {
  PasswordMatchIndicator,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import CitesOtpVerificationView, {
  type CitesOtpViewState,
} from "@/pages/Cites/CitesOtpVerificationView";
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
import {
  fetchChasseOtpDesignConfig,
  readCachedChasseOtpDesignConfig,
} from "@/lib/otpAnimationConfig";
import { apiRequest } from "@/lib/queryClient";
import type { OtpDialogDesignConfig } from "@shared/cites";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, User } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

interface ForgotPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domain: string;
  accentColor?: string;
  /** Rendu intégré directement dans la carte de connexion (style e-CITES), sans fenêtre modale superposée. */
  inline?: boolean;
  /** Identifiant ou e-mail déjà saisi dans le formulaire de connexion pour pré-remplissage. */
  initialIdentifier?: string;
  /** Callback appelée à la fin pour pré-remplir le formulaire de connexion. */
  onResetSuccess?: (creds: { identifier: string; password: string }) => void;
}

type FlowStep = "request" | "otp" | "new-password" | "done";

export default function ForgotPasswordDialog({
  open,
  onOpenChange,
  domain,
  accentColor,
  inline = false,
  initialIdentifier = "",
  onResetSuccess,
}: ForgotPasswordDialogProps) {
  const [step, setStep] = useState<FlowStep>("request");
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [maskedEmail, setMaskedEmail] = useState("");
  const [otpState, setOtpState] = useState<CitesOtpViewState>("input");
  const [otpErrorMsg, setOtpErrorMsg] = useState<string | null>(null);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpResending, setOtpResending] = useState(false);
  const [resetToken, setResetToken] = useState("");
  const [resolvedUsername, setResolvedUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savedPasswordForPrefill, setSavedPasswordForPrefill] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [otpDesignConfig, setOtpDesignConfig] = useState<OtpDialogDesignConfig>(
    readCachedChasseOtpDesignConfig
  );

  // Charger le modèle d'animation et le design OTP dynamiques dès l'ouverture (avec cache local 0 ms)
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetchChasseOtpDesignConfig().then((cfg) => {
      if (active) setOtpDesignConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, [open]);

  // Pré-remplir l'identifiant à l'ouverture si vide
  useEffect(() => {
    if (open && initialIdentifier && !identifier) {
      setIdentifier(initialIdentifier);
    }
  }, [open, initialIdentifier]);

  // Compte à rebours renvoi OTP
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  const resetState = () => {
    setStep("request");
    setIdentifier(initialIdentifier || "");
    setMaskedEmail("");
    setOtpState("input");
    setOtpErrorMsg(null);
    setOtpCooldown(0);
    setOtpResending(false);
    setResetToken("");
    setResolvedUsername("");
    setNewPassword("");
    setConfirmPassword("");
    setSavedPasswordForPrefill("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setIsSubmitting(false);
    setErrorMessage(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      resetState();
    }
  };

  const requestOtpCode = async (targetIdentifier: string, isResend = false) => {
    const cleaned = targetIdentifier.trim();
    if (!cleaned) {
      setErrorMessage("Veuillez saisir votre identifiant ou votre adresse e-mail.");
      return;
    }

    if (isResend) {
      setOtpResending(true);
    } else {
      setIsSubmitting(true);
    }
    setErrorMessage(null);
    setOtpErrorMsg(null);

    try {
      const res = await apiRequest<{
        ok?: boolean;
        maskedEmail?: string;
        resendCooldownSeconds?: number;
        message?: string;
      }>({
        url: "/api/auth/forgot-password",
        method: "POST",
        data: {
          identifier: cleaned,
          ...(cleaned.includes("@") ? { email: cleaned.toLowerCase() } : {}),
          domain,
        },
        silent: true,
      });

      setIdentifier(cleaned);
      setMaskedEmail(res?.maskedEmail || cleaned);
      setOtpCooldown(Number(res?.resendCooldownSeconds || 30));
      setOtpState("input");
      setStep("otp");
      if (isResend) {
        toast({
          title: "Nouveau code envoyé",
          description: "Un nouveau code à 6 chiffres vient d'être envoyé par e-mail.",
        });
      }
    } catch (err: any) {
      const msg =
        err?.message || "Impossible d'envoyer le code pour le moment. Réessayez plus tard.";
      if (isResend) {
        setOtpErrorMsg(msg);
      } else {
        setErrorMessage(msg);
      }
    } finally {
      setIsSubmitting(false);
      setOtpResending(false);
    }
  };

  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await requestOtpCode(identifier, false);
  };

  const handleVerifyOtp = async (code: string) => {
    setOtpState("checking");
    setOtpErrorMsg(null);
    const minAnim = new Promise((r) => setTimeout(r, 900));
    try {
      const [res] = await Promise.all([
        apiRequest<{ ok?: boolean; resetToken?: string; username?: string; message?: string }>({
          url: "/api/auth/verify-reset-otp",
          method: "POST",
          data: {
            identifier: identifier.trim(),
            ...(identifier.includes("@") ? { email: identifier.trim().toLowerCase() } : {}),
            code,
            domain,
          },
          silent: true,
        }),
        minAnim,
      ]);
      if (!res?.resetToken) {
        throw new Error("Jeton de vérification indisponible. Veuillez réessayer.");
      }
      setResetToken(res.resetToken);
      if (res.username) setResolvedUsername(res.username);
      setOtpState("verified");
    } catch (err: any) {
      await minAnim;
      setOtpErrorMsg(err?.message || "Ce code est incorrect.");
      setOtpState("error");
    }
  };

  const handleConfirmNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setErrorMessage(null);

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
      const res = await apiRequest<{ ok?: boolean; username?: string; message?: string }>({
        url: "/api/auth/reset-password",
        method: "POST",
        data: {
          resetToken,
          newPassword,
          domain,
        },
        silent: true,
      });

      const finalIdentifier = res?.username || resolvedUsername || identifier.trim();
      setResolvedUsername(finalIdentifier);
      setSavedPasswordForPrefill(newPassword);
      setNewPassword("");
      setConfirmPassword("");
      setOtpState("verified");
      setStep("done");
    } catch (err: any) {
      setErrorMessage(
        err?.message || "Impossible de mettre à jour le mot de passe. Demandez un nouveau code."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const finishAndReturnToLogin = () => {
    if (onResetSuccess && (resolvedUsername || identifier.trim())) {
      onResetSuccess({
        identifier: resolvedUsername || identifier.trim(),
        password: savedPasswordForPrefill,
      });
    }
    handleOpenChange(false);
  };

  const buttonStyle = accentColor ? { backgroundColor: accentColor } : undefined;

  const content = (
    <div className="space-y-4">
      {step === "request" && (
        <form onSubmit={handleRequestSubmit} className="space-y-4">
          {inline && (
            <button
              type="button"
              onClick={() => handleOpenChange(false)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-900"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Retour</span>
            </button>
          )}

          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <KeyRound
                className="w-5 h-5 text-emerald-700 shrink-0"
                style={accentColor ? { color: accentColor } : undefined}
              />
              <span>Mot de passe oublié</span>
            </h2>
            <p className="text-xs text-slate-600">
              Saisissez votre identifiant ou votre adresse e-mail pour recevoir un code de vérification à 6 chiffres.
            </p>
          </div>

          {errorMessage && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              {errorMessage}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="forgot-password-identifier" className="text-slate-800">
              Identifiant ou Adresse e-mail
            </Label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                id="forgot-password-identifier"
                type="text"
                autoComplete="username"
                placeholder="Nom d'utilisateur, matricule ou e-mail"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                disabled={isSubmitting}
                required
                className="h-11 pl-10 bg-white/95"
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isSubmitting || !identifier.trim()}
            className="w-full h-11 bg-green-700 hover:bg-green-800 text-white font-semibold rounded-xl whitespace-nowrap"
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
        </form>
      )}

      {step === "otp" && (
        <CitesOtpVerificationView
          state={otpState}
          maskedEmail={maskedEmail || identifier}
          animationStyle={otpDesignConfig.style}
          designConfig={otpDesignConfig}
          errorMessage={otpErrorMsg}
          resendCooldownSeconds={otpCooldown}
          resending={otpResending}
          verifiedTitle="Code confirmé"
          verifiedSubtitle="Votre identité est confirmée. Définissez maintenant votre nouveau mot de passe."
          verifiedActionLabel="Définir le nouveau mot de passe"
          onBack={() => {
            setOtpState("input");
            setOtpErrorMsg(null);
            setStep("request");
          }}
          onSubmitCode={handleVerifyOtp}
          onResend={() => {
            if (otpCooldown <= 0 && !otpResending) {
              void requestOtpCode(identifier, true);
            }
          }}
          onVerifiedAction={() => {
            setErrorMessage(null);
            setStep("new-password");
          }}
        />
      )}

      {step === "new-password" && (
        <form onSubmit={handleConfirmNewPassword} autoComplete="off" className="space-y-3.5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Lock
                className="w-5 h-5 text-emerald-700 shrink-0"
                style={accentColor ? { color: accentColor } : undefined}
              />
              <span>Nouveau mot de passe</span>
            </h2>
            <p className="text-xs text-slate-600">
              Choisissez un nouveau mot de passe d&apos;au moins 6 caractères.
            </p>
          </div>

          {errorMessage && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              {errorMessage}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="forgot-password-new" className="text-slate-800">
              Nouveau mot de passe
            </Label>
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
                className="h-11 pl-10 pr-10 bg-white/95"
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
            <Label htmlFor="forgot-password-confirm" className="text-slate-800">
              Confirmer le nouveau mot de passe
            </Label>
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
                className={`h-11 pl-10 pr-10 bg-white/95 ${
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
              isSubmitting || newPassword.length < 6 || newPassword !== confirmPassword
            }
            className="w-full h-11 bg-green-700 hover:bg-green-800 text-white font-semibold rounded-xl whitespace-nowrap"
            style={buttonStyle}
          >
            {isSubmitting ? (
              <>
                <Spinner className="mr-2 h-4 w-4" />
                Enregistrement...
              </>
            ) : (
              "Enregistrer le mot de passe"
            )}
          </Button>
        </form>
      )}

      {step === "done" && (
        <CitesOtpVerificationView
          state="verified"
          maskedEmail={maskedEmail || identifier}
          animationStyle={otpDesignConfig.style}
          designConfig={otpDesignConfig}
          resendCooldownSeconds={0}
          verifiedTitle="Mot de passe mis à jour"
          verifiedSubtitle="Votre nouveau mot de passe est actif. Vous pouvez vous connecter."
          verifiedActionLabel="Retour à la connexion"
          onBack={finishAndReturnToLogin}
          onSubmitCode={() => {}}
          onResend={() => {}}
          onVerifiedAction={finishAndReturnToLogin}
        />
      )}
    </div>
  );

  if (inline) {
    if (!open) return null;
    return <div className="bg-white/95 rounded-2xl p-4 sm:p-5 shadow-sm border border-white/80">{content}</div>;
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md max-w-[calc(100vw-1.5rem)] rounded-2xl p-5 sm:p-6">
        <DialogHeader className="sr-only">
          <DialogTitle>Mot de passe oublié</DialogTitle>
          <DialogDescription>
            Réinitialisation sécurisée par code de vérification à 6 chiffres.
          </DialogDescription>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
