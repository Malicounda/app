import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from "lucide-react";

interface TwoFactorStatusResponse {
  enabled: boolean;
  method: "totp" | "email";
  enabledAt: string | null;
  backupCodesRemaining: number;
  hasTotpSecret: boolean;
  smtpConfigured: boolean;
}

interface TwoFactorSetupResponse {
  ok: boolean;
  method: "totp" | "email";
  secretBase32?: string;
  otpAuthUri?: string;
  qrDataUrl?: string;
  maskedEmail?: string;
  message?: string;
}

export default function SuperAdminProfilePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  // ---- Configuration 2FA ----
  const [selectedMethod, setSelectedMethod] = useState<"totp" | "email">("totp");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [setupConfirmCode, setSetupConfirmCode] = useState("");
  const [revealedBackupCodes, setRevealedBackupCodes] = useState<string[] | null>(null);

  // ---- Modales actions sensibles (Désactiver 2FA / Régénérer codes de secours) ----
  const [disableDialogOpen, setDisableDialogOpen] = useState(false);
  const [regenDialogOpen, setRegenDialogOpen] = useState(false);
  const [actionPassword, setActionPassword] = useState("");
  const [actionCode, setActionCode] = useState("");

  const { data: twoFactorStatus, isLoading: loading2fa } = useQuery<TwoFactorStatusResponse>({
    queryKey: ["/api/auth/superadmin/2fa/status"],
    queryFn: () =>
      apiRequest<TwoFactorStatusResponse>({
        url: "/api/auth/superadmin/2fa/status",
        method: "GET",
      }),
    staleTime: 15_000,
  });

  const setupMutation = useMutation({
    mutationFn: () =>
      apiRequest<TwoFactorSetupResponse>({
        url: "/api/auth/superadmin/2fa/setup",
        method: "POST",
        data: {
          method: selectedMethod,
          currentPassword: setupPassword,
        },
        silent: true,
      }),
    onSuccess: (res) => {
      setSetupData(res);
      setSetupConfirmCode("");
      setSetupPassword("");
      toast({
        title: selectedMethod === "totp" ? "QR code 2FA généré" : "Code envoyé par e-mail",
        description: res.message || "Confirmez avec le code à 6 chiffres pour activer le 2FA.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Configuration impossible",
        description: err?.message || "Vérifiez votre mot de passe actuel.",
        variant: "destructive",
      });
    },
  });

  const enableMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; method: "totp" | "email"; backupCodes: string[]; message?: string }>({
        url: "/api/auth/superadmin/2fa/enable",
        method: "POST",
        data: { code: setupConfirmCode },
        silent: true,
      }),
    onSuccess: (res) => {
      setSetupData(null);
      setSetupConfirmCode("");
      if (Array.isArray(res.backupCodes) && res.backupCodes.length > 0) {
        setRevealedBackupCodes(res.backupCodes);
      }
      qc.invalidateQueries({ queryKey: ["/api/auth/superadmin/2fa/status"] });
      toast({
        title: "2FA activé",
        description: res.message || "Double authentification activée sur votre compte SuperAdmin.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Code invalide",
        description: err?.message || "Le code à 6 chiffres saisi est incorrect.",
        variant: "destructive",
      });
    },
  });

  const disableMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; message?: string }>({
        url: "/api/auth/superadmin/2fa/disable",
        method: "POST",
        data: { currentPassword: actionPassword, code: actionCode },
        silent: true,
      }),
    onSuccess: (res) => {
      setDisableDialogOpen(false);
      setActionPassword("");
      setActionCode("");
      qc.invalidateQueries({ queryKey: ["/api/auth/superadmin/2fa/status"] });
      toast({
        title: "2FA désactivé",
        description: res.message || "La double authentification a été désactivée.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Désactivation refusée",
        description: err?.message || "Mot de passe ou code 2FA incorrect.",
        variant: "destructive",
      });
    },
  });

  const regenerateCodesMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; backupCodes: string[]; message?: string }>({
        url: "/api/auth/superadmin/2fa/regenerate-backup-codes",
        method: "POST",
        data: { currentPassword: actionPassword, code: actionCode },
        silent: true,
      }),
    onSuccess: (res) => {
      setRegenDialogOpen(false);
      setActionPassword("");
      setActionCode("");
      if (Array.isArray(res.backupCodes) && res.backupCodes.length > 0) {
        setRevealedBackupCodes(res.backupCodes);
      }
      qc.invalidateQueries({ queryKey: ["/api/auth/superadmin/2fa/status"] });
      toast({
        title: "Codes de secours régénérés",
        description: res.message || "8 nouveaux codes de secours ont été générés.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Opération refusée",
        description: err?.message || "Mot de passe ou code 2FA incorrect.",
        variant: "destructive",
      });
    },
  });

  const handleDownloadBackupCodes = (codes: string[]) => {
    const content = [
      "SYSCoDi - Codes de secours 2FA SuperAdmin (usage unique)",
      `Compte : ${user?.username || "SuperAdmin"}`,
      `Date : ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
      "",
      ...codes.map((c, idx) => `${idx + 1}. ${c}`),
      "",
      "Conservez ce fichier hors-ligne en lieu sûr. Chaque code ne fonctionne qu'une seule fois.",
    ].join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "syscodi_superadmin_codes_secours_2fa.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast({ title: "Copié", description: `${label} copié dans le presse-papiers.` });
    } catch {
      toast({ title: "Copie impossible", description: "Copiez manuellement le texte affiché.", variant: "destructive" });
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto py-2 space-y-4 min-w-0">
      {/* Bandeau résumé identité en lecture seule */}
      <div className="bg-card border border-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-11 w-11 rounded-xl bg-emerald-700/15 border border-emerald-600/30 flex items-center justify-center text-emerald-700 shrink-0">
            <UserCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-foreground truncate">
              {`${user?.firstName || ""} ${user?.lastName || ""}`.trim() || user?.username || "SuperAdmin"}
            </div>
            <div className="text-xs text-muted-foreground truncate">
              Identifiant : <span className="font-mono font-medium text-foreground">{user?.username || "-"}</span> - E-mail actif :{" "}
              <span className="font-medium text-foreground">{user?.email || "Non renseigné"}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {twoFactorStatus?.enabled ? (
            <Badge className="bg-emerald-600 text-white gap-1 whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>2FA actif ({twoFactorStatus.method === "totp" ? "Authenticator" : "E-mail"})</span>
            </Badge>
          ) : (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900 gap-1 whitespace-nowrap">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>2FA non activé</span>
            </Badge>
          )}
        </div>
      </div>

      {/* Politique Zero-Trust hors-bande */}
      <div className="bg-card border border-slate-200 rounded-xl px-4 py-3 flex items-start gap-3 shadow-2xs">
        <div className="h-8 w-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0 mt-0.5">
          <Lock className="h-4 w-4" />
        </div>
        <div className="text-xs text-muted-foreground leading-relaxed min-w-0">
          <span className="font-semibold text-foreground">Verrouillage Zero-Trust actif :</span> la modification de
          l&apos;identifiant, de l&apos;adresse e-mail, du mot de passe et du statut du compte SuperAdmin est bloquée sur
          l&apos;interface Web et sur les routes API publiques. Utilisez exclusivement l&apos;onglet{" "}
          <strong className="text-foreground">Secours SuperAdmin</strong> de la console locale{" "}
          <strong className="text-foreground">AS000491_Fixi</strong> (accès SSH hors-bande).
        </div>
      </div>

      {/* DOUBLE AUTHENTIFICATION (2FA) */}
      <div className="bg-card border border-border rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs min-w-0">
        <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-base font-bold text-foreground flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Double authentification (2FA SuperAdmin)</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Ajoute un code à 6 chiffres obligatoire à chaque connexion SuperAdmin (Application Authenticator ou E-mail + 8 codes de secours).
            </p>
          </div>
        </div>

        {loading2fa ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
            <span>Chargement du statut 2FA...</span>
          </div>
        ) : twoFactorStatus?.enabled ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>Protection 2FA active</span>
                </span>
                <Badge variant="outline" className="bg-white border-emerald-300 text-emerald-900 text-[11px]">
                  {twoFactorStatus.method === "totp"
                    ? "Application Authenticator (TOTP)"
                    : "Code OTP par e-mail"}
                </Badge>
              </div>
              <p className="text-xs text-emerald-900">
                Codes de secours restants : <strong>{twoFactorStatus.backupCodesRemaining} / 8</strong>
              </p>
              {twoFactorStatus.enabledAt && (
                <p className="text-[11px] text-emerald-800/80">
                  Activé le{" "}
                  {new Date(twoFactorStatus.enabledAt).toLocaleString("fr-FR", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setActionPassword("");
                  setActionCode("");
                  setRegenDialogOpen(true);
                }}
                className="gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                <span>Régénérer les codes de secours</span>
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => {
                  setActionPassword("");
                  setActionCode("");
                  setDisableDialogOpen(true);
                }}
                className="gap-1.5 whitespace-nowrap shrink-0"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>Désactiver le 2FA</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {!setupData ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedMethod("totp")}
                    className={`text-left rounded-xl border p-3 transition-all space-y-1 ${
                      selectedMethod === "totp"
                        ? "border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600/30"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Smartphone className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span>Application Authenticator</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Google Authenticator, Microsoft Authenticator ou Authy. Fonctionne même hors-ligne (recommandé).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedMethod("email")}
                    className={`text-left rounded-xl border p-3 transition-all space-y-1 ${
                      selectedMethod === "email"
                        ? "border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600/30"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Mail className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span>Code OTP par e-mail</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Un code à 6 chiffres valable 5 min est envoyé sur {user?.email || "votre e-mail"} à chaque connexion.
                    </p>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sa-2fa-setup-pwd" className="text-xs font-semibold">
                    Mot de passe actuel (confirmation requise)
                  </Label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      id="sa-2fa-setup-pwd"
                      type="password"
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="Saisissez votre mot de passe actuel"
                      className="h-9 text-xs flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={setupMutation.isPending || !setupPassword.trim()}
                      onClick={() => setupMutation.mutate()}
                      className="h-9 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0 gap-1.5"
                    >
                      {setupMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
                      <span>Configurer le 2FA</span>
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-950">
                    {setupData.method === "totp"
                      ? "Étape 2 : Scannez le QR code puis confirmez le premier code"
                      : `Étape 2 : Saisissez le code envoyé à ${setupData.maskedEmail || user?.email}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSetupData(null);
                      setSetupConfirmCode("");
                    }}
                    className="text-xs text-slate-600 hover:underline whitespace-nowrap"
                  >
                    Annuler
                  </button>
                </div>

                {setupData.method === "totp" && setupData.qrDataUrl && (
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-2xs shrink-0">
                      <img
                        src={setupData.qrDataUrl}
                        alt="QR code 2FA SuperAdmin"
                        className="h-44 w-44 object-contain"
                      />
                    </div>
                    <div className="space-y-2 text-xs min-w-0 flex-1">
                      <p className="text-slate-700 leading-snug">
                        Ouvrez votre application Authenticator, choisissez <strong>Ajouter un compte</strong> et scannez ce QR code.
                      </p>
                      {setupData.secretBase32 && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-semibold text-slate-600 block">
                            Ou saisissez cette clé manuellement :
                          </span>
                          <div className="flex items-center gap-1.5">
                            <code className="flex-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] break-all">
                              {setupData.secretBase32}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-8 w-8 shrink-0 bg-white"
                              onClick={() => void copyText(setupData.secretBase32!, "Clé secrète 2FA")}
                              title="Copier la clé"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2 pt-1">
                  <div className="space-y-1 flex-1">
                    <Label htmlFor="sa-2fa-enable-code" className="text-xs font-semibold">
                      Code à 6 chiffres pour activer
                    </Label>
                    <Input
                      id="sa-2fa-enable-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="000000"
                      value={setupConfirmCode}
                      onChange={(e) => setSetupConfirmCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      className="h-10 bg-white text-center font-mono text-lg tracking-[0.35em]"
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={enableMutation.isPending || setupConfirmCode.length !== 6}
                    onClick={() => enableMutation.mutate()}
                    className="h-10 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0 gap-1.5"
                  >
                    {enableMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
                    <span>Activer le 2FA</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          Secours hors-bande : en cas de perte du téléphone, utilisez le bouton <strong>Désactiver et réinitialiser 2FA</strong> de l&apos;onglet <strong>Secours SuperAdmin</strong> dans <strong>AS000491_Fixi</strong>.
        </div>
      </div>

      {/* Modale d'affichage unique des 8 codes de secours */}
      <Dialog open={Boolean(revealedBackupCodes)} onOpenChange={(o) => !o && setRevealedBackupCodes(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50 text-left">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <KeyRound className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Vos 8 codes de secours 2FA</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Enregistrez ces codes en lieu sûr dès maintenant : ils ne seront plus affichés après fermeture.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {(revealedBackupCodes || []).map((c, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono text-sm font-bold text-slate-900"
                >
                  {c}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-1 gap-1.5 whitespace-nowrap"
                onClick={() => void copyText((revealedBackupCodes || []).join("\n"), "Les 8 codes de secours")}
              >
                <Copy className="h-3.5 w-3.5 shrink-0" />
                <span>Copier tout</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-1 gap-1.5 whitespace-nowrap"
                onClick={() => handleDownloadBackupCodes(revealedBackupCodes || [])}
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>Télécharger (.txt)</span>
              </Button>
            </div>
          </div>
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end">
            <Button type="button" size="sm" onClick={() => setRevealedBackupCodes(null)} className="whitespace-nowrap">
              J&apos;ai sauvegardé mes codes
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation désactivation 2FA */}
      <Dialog open={disableDialogOpen} onOpenChange={setDisableDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-red-50/70 text-left">
            <DialogTitle className="text-base font-semibold text-red-900 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" />
              <span>Désactiver le 2FA SuperAdmin</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-red-800/90">
              Pour votre sécurité, saisissez votre mot de passe actuel ainsi qu&apos;un code 2FA ou un code de secours valide.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Mot de passe actuel</Label>
              <Input
                type="password"
                value={actionPassword}
                onChange={(e) => setActionPassword(e.target.value)}
                placeholder="Mot de passe SuperAdmin"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                {twoFactorStatus?.method === "totp"
                  ? "Code Authenticator (6 chiffres) ou code de secours"
                  : "Code de secours (XXXX-XXXX)"}
              </Label>
              <Input
                type="text"
                value={actionCode}
                onChange={(e) => setActionCode(e.target.value)}
                placeholder={twoFactorStatus?.method === "totp" ? "000000 ou ABCD-1234" : "ABCD-1234"}
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDisableDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={disableMutation.isPending || !actionPassword || actionCode.trim().length < 6}
              onClick={() => disableMutation.mutate()}
              className="whitespace-nowrap gap-1.5"
            >
              {disableMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
              <span>Confirmer la désactivation</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale régénération des codes de secours */}
      <Dialog open={regenDialogOpen} onOpenChange={setRegenDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50 text-left">
            <DialogTitle className="text-base font-semibold flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Régénérer les 8 codes de secours</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Les anciens codes de secours seront immédiatement invalidés.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Mot de passe actuel</Label>
              <Input
                type="password"
                value={actionPassword}
                onChange={(e) => setActionPassword(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                {twoFactorStatus?.method === "totp"
                  ? "Code Authenticator (6 chiffres) ou code de secours"
                  : "Un code de secours actuel (XXXX-XXXX)"}
              </Label>
              <Input
                type="text"
                value={actionCode}
                onChange={(e) => setActionCode(e.target.value)}
                placeholder={twoFactorStatus?.method === "totp" ? "000000 ou ABCD-1234" : "ABCD-1234"}
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRegenDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={regenerateCodesMutation.isPending || !actionPassword || actionCode.trim().length < 6}
              onClick={() => regenerateCodesMutation.mutate()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap gap-1.5"
            >
              {regenerateCodesMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
              <span>Régénérer</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
