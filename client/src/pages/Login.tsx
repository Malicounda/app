import { resolveDomainLoginTarget, usePortalDomains } from "@/hooks/usePortalDomains";
import { useDomainVisual } from "@/lib/domainIcons";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, Lock, RotateCcw, User } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation } from "wouter";
import { z } from "zod";

import ForgotPasswordDialog from "@/components/auth/ForgotPasswordDialog";
import LoginDomainsBreadcrumb from "@/components/auth/LoginDomainsBreadcrumb";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { apiRequest } from "@/lib/queryClient";
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormMessage
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { SplashScreen } from "@/components/ui/SplashScreen";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { getClientChannel, isElectronLocalBundle } from "@/utils/environment";
import SenegalTricolorBar from "@/components/ui/SenegalTricolorBar";
import { getHomePage } from "@/utils/navigation";

import "../styles/login.css";

const loginSchema = z.object({
  identifier: z.string().min(1, "L'identifiant est requis"),
  password: z.string().optional(),
});

export default function Login() {
  const { login, isLoading, isAuthenticated, user } = useAuth();
  const {
    isDomainRegistrationEnabled,
    isDomainPasswordResetEnabled,
    singleVisibleDomain,
    visibleDomaines,
    isLoading: isDomainsLoading,
    isError: isDomainsError,
  } = usePortalDomains();
  const allowChasseSelfRegistration = isDomainRegistrationEnabled("chasse");
  const allowChassePasswordReset = isDomainPasswordResetEnabled("chasse");
  const clientChannel = getClientChannel();
  const isDesktopClient = clientChannel === "desktop" || isElectronLocalBundle();
  const isApkClient = clientChannel === "apk";
  const isWebClient = !isDesktopClient && !isApkClient;
  // Sur le logiciel Desktop Chasse, pas de création de compte (uniquement connexion et réinitialisation de mot de passe)
  const showCreateAccount = !isDesktopClient && allowChasseSelfRegistration;
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [deletionPendingDialog, setDeletionPendingDialog] = useState<{
    identifier: string;
    password: string;
    message: string;
    deletionRequestedAt?: string | null;
    reactivationRequestedAt?: string | null;
  } | null>(null);
  const [requestingReactivation, setRequestingReactivation] = useState(false);
  const [reactivationSentMsg, setReactivationSentMsg] = useState<string | null>(null);
  const [, setLocation] = useLocation();
  const [loginTheme, setLoginTheme] = useState<{ bgImage?: string; bgColor?: string; primary?: string }>({});

  useEffect(() => {
    try {
      const cfgStr = localStorage.getItem('theme:superadmin');
      if (cfgStr) {
        const cfg = JSON.parse(cfgStr);
        const dTheme = cfg?.domains?.CHASSE || {};
        setLoginTheme({
          bgImage: dTheme.loginBgImage,
          bgColor: dTheme.loginBgColor,
          primary: dTheme.loginPrimaryColor
        });
      }
    } catch (e) {}
  }, []);
  const { icon: DomainIcon, logoUrl } = useDomainVisual('CHASSE');

  useEffect(() => {
    const isLockedChasseApp =
      (typeof navigator !== 'undefined' && navigator.userAgent.includes('ChasseAPK')) ||
      isElectronLocalBundle();
    if (isLockedChasseApp || isAuthenticated || isDomainsLoading || isDomainsError) return;
    if (visibleDomaines.length === 0) {
      try { localStorage.setItem("domain", "SYSTEM"); } catch {}
      setLocation("/connexion", { replace: true });
      return;
    }
    if (singleVisibleDomain) {
      const target = resolveDomainLoginTarget(singleVisibleDomain);
      if (target.path !== "/login") {
        try { localStorage.setItem("domain", target.domainValue); } catch {}
        setLocation(target.path, { replace: true });
      }
      return;
    }
    const hasVisibleChasse = visibleDomaines.some((d) => resolveDomainLoginTarget(d).path === "/login");
    if (!hasVisibleChasse) {
      setLocation("/", { replace: true });
    }
  }, [isAuthenticated, isDomainsLoading, isDomainsError, visibleDomaines, singleVisibleDomain, setLocation]);

  useEffect(() => {
    const isLockedChasseApp =
      (typeof navigator !== 'undefined' && navigator.userAgent.includes('ChasseAPK')) ||
      isElectronLocalBundle();
    if (!isLockedChasseApp && (isDomainsLoading || (!isDomainsError && !visibleDomaines.some((d) => resolveDomainLoginTarget(d).path === "/login")))) {
      return;
    }
    document.title = "Connexion | Système de Contrôle et de Digitalisation";
    try {
      if (!(isAuthenticated && (user as any)?.isSuperAdmin)) {
        localStorage.setItem('domain', 'CHASSE');
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [isAuthenticated, user, isDomainsLoading, isDomainsError, visibleDomaines]);

  // Ouvre automatiquement l'inscription si l'URL contient ?selectProfile=1 et que l'auto-inscription est autorisée
  useEffect(() => {
    try {
      if (!showCreateAccount) return;
      const params = new URLSearchParams(window.location.search);
      if (params.get("selectProfile") === "1") {
        setLocation("/register");
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [setLocation, showCreateAccount]);

  // Afficher le message de session expirée si présent
  useEffect(() => {
    try {
      const expiredMsg = localStorage.getItem("sessionExpiredMessage");
      const expiredTitle = localStorage.getItem("sessionExpiredTitle") || "Session expirée";
      if (expiredMsg) {
        localStorage.removeItem("sessionExpiredMessage");
        localStorage.removeItem("sessionExpiredTitle");
        toast({
          title: expiredTitle,
          description: expiredMsg,
          variant: "destructive",
        });
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, []);

  useEffect(() => {
    if (isAuthenticated && user) {
      const homePage = getHomePage(user.role, user.type, (user as any)?.isSuperAdmin, (user as any)?.isDefaultRole, (user as any)?.isSupervisorRole, user);
      setLocation(homePage, { replace: true });
    }
  }, [isAuthenticated, user, setLocation]);

  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      identifier: "",
      password: "",
    },
  });

  // Pré-remplir automatiquement le formulaire avec les identifiants tout juste créés
  useEffect(() => {
    try {
      const tempCredsStr = sessionStorage.getItem('scodi_temp_creds');
      if (tempCredsStr) {
        const tempCreds = JSON.parse(tempCredsStr);
        if (tempCreds.identifier) {
          form.setValue('identifier', tempCreds.identifier);
        }
        if (tempCreds.password) {
          form.setValue('password', tempCreds.password);
        }
        // Nettoyer pour des raisons de sécurité
        sessionStorage.removeItem('scodi_temp_creds');
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [form]);

  const isChasseApk = typeof navigator !== 'undefined' && navigator.userAgent.includes('ChasseAPK');
  const isLockedChasseClient = isChasseApk || isElectronLocalBundle();

  const onSubmit = async (values: z.infer<typeof loginSchema>) => {
    try {
      // La vérification de navigator.onLine a été retirée car elle bloque
      // l'accès à localhost si l'ordinateur n'a aucune connexion réseau.
      // Si le serveur backend n'est pas joignable, le fetch échouera et
      // l'erreur sera interceptée par le catch en bas.

      await login(values.identifier, values.password || '');

      // La redirection est gérée par l'effet ci-dessus qui surveille isAuthenticated et user
    } catch (e: any) {
      if (e?.body?.code === 'ACCOUNT_DELETION_PENDING') {
        setReactivationSentMsg(null);
        setDeletionPendingDialog({
          identifier: values.identifier,
          password: values.password || '',
          message:
            e?.body?.message ||
            "Votre compte est actuellement désactivé suite à votre demande de suppression et est en attente de clôture en fin de campagne.",
          deletionRequestedAt: e?.body?.deletionRequestedAt || null,
          reactivationRequestedAt: e?.body?.reactivationRequestedAt || null,
        });
        return;
      }
      const msg = String(e?.message || '').toLowerCase();
      if (msg.includes('connexion internet') || msg.includes('offline') || msg.includes('failed to fetch')) {
        toast({
          title: "Pas de connexion",
          description: "Impossible de se connecter sans Internet. Veuillez vérifier votre connexion.",
          variant: "destructive",
        });
      } else {
        console.error("Erreur d'authentification:", e);
        // Échec affiché par AppErrorDialog (style Accès refusé)
      }
    }
  };

  const handleRequestReactivation = async () => {
    if (!deletionPendingDialog) return;
    setRequestingReactivation(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>({
        url: "/api/auth/request-reactivation",
        method: "POST",
        silent: true,
        data: {
          identifier: deletionPendingDialog.identifier,
          password: deletionPendingDialog.password,
        },
      });
      setReactivationSentMsg(
        res?.message || "Votre demande de réactivation a bien été transmise au support technique."
      );
      setDeletionPendingDialog((prev) =>
        prev ? { ...prev, reactivationRequestedAt: new Date().toISOString() } : null
      );
    } catch (err: any) {
      toast({
        title: "Impossible d'envoyer la demande",
        description: err?.message || "Une erreur est survenue.",
        variant: "destructive",
      });
    } finally {
      setRequestingReactivation(false);
    }
  };

  if (isAuthenticated && user) {
    return <SplashScreen message="Connexion en cours..." />;
  }

  if (
    !isLockedChasseClient &&
    !isAuthenticated &&
    (isDomainsLoading ||
      (!isDomainsError &&
        (visibleDomaines.length === 0 ||
          !visibleDomaines.some((d) => resolveDomainLoginTarget(d).path === "/login"))))
  ) {
    return <SplashScreen message="Chargement en cours..." />;
  }

  const loginFormNode = (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3.5">
        <FormField
          control={form.control}
          name="identifier"
          render={({ field }) => (
            <FormItem>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Identifiant
              </label>
              <FormControl>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <User className="h-4 w-4 text-slate-400" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                  </div>
                  <Input
                    placeholder="Nom d'utilisateur / Numéro de téléphone"
                    autoComplete="username"
                    {...field}
                    disabled={isLoading}
                    className="h-11 pl-9 text-sm sm:text-base font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 bg-white/95 border border-slate-200 focus:border-[#0b5d3f] focus:ring-2 focus:ring-[#0b5d3f]/15 rounded-xl transition-all"
                  />
                </div>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  Mot de passe
                </label>
                {allowChassePasswordReset && (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => setShowForgotPassword(true)}
                    className="text-xs font-medium text-[#0b5d3f] hover:text-emerald-950 hover:underline transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    Mot de passe oublié ?
                  </button>
                )}
              </div>
              <FormControl>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Lock className="h-4 w-4 text-slate-400" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                  </div>
                  <Input
                    type={showPassword ? "text" : "password"}
                    placeholder="Mot de passe"
                    autoComplete="current-password"
                    {...field}
                    value={field.value ?? ''}
                    disabled={isLoading}
                    className="h-11 pl-9 pr-10 text-sm sm:text-base font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 bg-white/95 border border-slate-200 focus:border-[#0b5d3f] focus:ring-2 focus:ring-[#0b5d3f]/15 rounded-xl transition-all"
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700"
                    onClick={() => setShowPassword(!showPassword)}
                    disabled={isLoading}
                    aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button
          type="submit"
          className="w-full h-11 bg-[#0b5d3f] hover:bg-[#094b33] text-white font-semibold rounded-xl whitespace-nowrap mt-1"
          style={loginTheme.primary ? { backgroundColor: loginTheme.primary } : undefined}
          disabled={isLoading}
        >
          {isLoading ? (
            <Spinner className="mr-2 h-4 w-4" />
          ) : (
            <User className="mr-2 h-4 w-4" />
          )}
          {isLoading ? "Connexion..." : "Se connecter"}
        </Button>
      </form>
    </Form>
  );

  const forgotPasswordInlineNode = (
    <ForgotPasswordDialog
      inline
      open={showForgotPassword}
      onOpenChange={setShowForgotPassword}
      domain="CHASSE"
      accentColor={loginTheme.primary}
      initialIdentifier={form.getValues("identifier")}
      onResetSuccess={({ identifier: nextId, password: nextPwd }) => {
        if (nextId) form.setValue("identifier", nextId);
        if (nextPwd) form.setValue("password", nextPwd);
      }}
    />
  );

  // Mode Desktop Electron et APK Mobile : fond lumineux faune en vraies couleurs + carte verre dépoli centrée
  if (!isWebClient) {
    return (
      <div
        data-scodi-login-page="true"
        data-status-bar-color="#064E3B"
        className="min-h-[100dvh] w-full max-w-full overflow-x-hidden flex flex-col bg-cover bg-center bg-no-repeat relative"
        style={{
          backgroundImage: loginTheme.bgImage ? `url("${loginTheme.bgImage}")` : 'url("/login_bg_chasse.webp")',
          backgroundColor: loginTheme.bgColor || '#ffffff',
        }}
      >
        {/* Bandeau safe-area (env uniquement pour éviter la double bande verte sur Android non edge-to-edge) + filet tricolore Sénégal */}
        <div
          className="relative z-10 shrink-0 bg-[#064E3B]"
          style={isApkClient ? { paddingTop: 'env(safe-area-inset-top, 0px)' } : undefined}
        >
          <SenegalTricolorBar className="h-2.5" />
        </div>

        <div
          className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-6 sm:py-8"
          style={{
            paddingBottom: 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 1.5rem)',
            paddingLeft: 'max(1rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
            paddingRight: 'max(1rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
          }}
        >
          <div data-scodi-login-card="true" className="w-full max-w-md bg-white/65 backdrop-blur-md border-2 border-white/85 rounded-3xl shadow-2xl p-6 sm:p-7 relative">
            {!showForgotPassword && (
              <>
                <div className="w-20 h-20 mx-auto mb-3 rounded-full flex items-center justify-center overflow-hidden border-2 border-white shadow-md bg-white">
                  <img src="/login_icon_chasse.webp" alt="Chasse" decoding="async" className="w-full h-full object-cover" />
                </div>
                <h1 className="text-2xl font-bold text-center text-slate-900">Connexion Chasse</h1>
                <p className="text-center text-xs sm:text-sm text-slate-600 mt-1">
                  Permis et activités dédiés à la chasse
                </p>

                {showCreateAccount && (
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white/75 border border-white/90 p-1 mt-4">
                    <div className="flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap bg-white text-emerald-900 shadow-xs">
                      <User className="w-4 h-4 shrink-0 text-emerald-700" />
                      <span>Connexion</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocation('/register')}
                      disabled={isLoading}
                      className="flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap text-slate-700 hover:text-slate-950 transition-colors disabled:opacity-50"
                    >
                      <span>Créer un compte</span>
                    </button>
                  </div>
                )}

                <div className="mt-5">
                  {loginFormNode}
                </div>
              </>
            )}

            {forgotPasswordInlineNode}
          </div>
        </div>
      </div>
    );
  }

  // Mode Web : thème vert forêt DEFCCS + filet tricolore Sénégal avec étoile verte + carte blanche épurée
  return (
    <div
      data-scodi-login-page="true"
      data-status-bar-color="#064E3B"
      className="min-h-[100dvh] w-full max-w-full overflow-x-hidden flex flex-col bg-gradient-to-br from-emerald-950 via-[#0b5d3f] to-green-950 relative"
    >
      {/* Image d'arrière-plan discrète et harmonisée avec un voile vert forêt lisible */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-cover bg-center bg-no-repeat opacity-25"
        style={{
          backgroundImage: loginTheme.bgImage ? `url("${loginTheme.bgImage}")` : 'url("/login_bg_chasse.webp")',
          backgroundColor: loginTheme.bgColor || undefined,
        }}
      />

      {/* Filet tricolore Sénégal avec étoile verte */}
      <div
        className="relative z-10 shrink-0 bg-[#064E3B]"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <SenegalTricolorBar className="h-2.5" />
      </div>

      <div
        className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-6 sm:py-8"
        style={{
          paddingBottom: 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 1.5rem)',
          paddingLeft: 'max(1rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
          paddingRight: 'max(1rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
        }}
      >
        <div className="w-full max-w-md space-y-4">
          {/* En-tête identitaire Chasse / DEFCCS */}
          <div className="text-center text-white space-y-2">
            <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto rounded-2xl flex items-center justify-center overflow-hidden border-2 border-white/25 shadow-lg bg-white">
              <img src="/login_icon_chasse.webp" alt="Chasse" decoding="async" className="w-full h-full object-cover" />
            </div>
            <p className="text-[11px] uppercase tracking-widest text-emerald-200 font-semibold">
              République du Sénégal - DEFCCS
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-white">Portail Chasse Sénégal</h1>
            <p className="text-xs text-emerald-100/85">Permis et activités dédiés à la chasse</p>
          </div>

          {/* Carte blanche épurée */}
          <div data-scodi-login-card="true" className="w-full bg-white/95 backdrop-blur rounded-2xl shadow-2xl border border-white/80 p-5 sm:p-6 relative">
            {!showForgotPassword && (
              <>
                <LoginDomainsBreadcrumb
                  domainLabel="Chasse"
                  className="mb-3"
                  linkClassName="text-slate-600 hover:text-emerald-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-200"
                  currentClassName="text-emerald-900"
                />

                {showCreateAccount && (
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 mb-4">
                    <div className="flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap bg-white text-emerald-900 shadow-xs">
                      <User className="w-4 h-4 shrink-0 text-emerald-700" />
                      <span>Connexion</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLocation('/register')}
                      disabled={isLoading}
                      className="flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap text-slate-600 hover:text-slate-900 transition-colors disabled:opacity-50"
                    >
                      <span>Créer un compte</span>
                    </button>
                  </div>
                )}

                {loginFormNode}
              </>
            )}

            {forgotPasswordInlineNode}
          </div>
        </div>
      </div>

      {/* Modale compte désactivé suite à demande de suppression */}
      <Dialog
        open={Boolean(deletionPendingDialog)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletionPendingDialog(null);
            setReactivationSentMsg(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[min(82dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 border-b border-slate-200 bg-slate-50/80 text-left pr-10 space-y-1">
            <DialogTitle className="flex items-center gap-2 text-sm sm:text-base text-slate-900 text-left">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>Compte désactivé</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 leading-snug text-left">
              {deletionPendingDialog?.message}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2.5 text-xs text-slate-700 text-left overscroll-contain">
            {deletionPendingDialog?.deletionRequestedAt && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                Demande enregistrée le :{" "}
                <strong>
                  {new Date(deletionPendingDialog.deletionRequestedAt).toLocaleString("fr-FR")}
                </strong>
              </div>
            )}

            {reactivationSentMsg ? (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{reactivationSentMsg}</span>
              </div>
            ) : deletionPendingDialog?.reactivationRequestedAt ? (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-amber-900">
                Une demande de réactivation est déjà en cours d&apos;examen par le support technique.
              </div>
            ) : (
              <p className="text-slate-600 leading-snug">
                Si vous avez changé d&apos;avis avant la clôture de la campagne, vous pouvez demander la réactivation auprès du support technique.
              </p>
            )}
          </div>

          <div className="shrink-0 px-4 py-3 border-t border-slate-200 bg-slate-50/80 flex flex-row items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDeletionPendingDialog(null);
                setReactivationSentMsg(null);
              }}
              className="whitespace-nowrap shrink-0"
            >
              Fermer
            </Button>
            {!reactivationSentMsg && !deletionPendingDialog?.reactivationRequestedAt && (
              <Button
                type="button"
                size="sm"
                disabled={requestingReactivation}
                onClick={handleRequestReactivation}
                className="bg-[#0b5d3f] hover:bg-[#094a32] text-white whitespace-nowrap shrink-0"
              >
                {requestingReactivation ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                )}
                Réactiver
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
