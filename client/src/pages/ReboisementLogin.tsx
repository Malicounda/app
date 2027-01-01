import { resolveDomainLoginTarget, usePortalDomains } from "@/hooks/usePortalDomains";
import { useDomainVisual } from "@/lib/domainIcons";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Lock, User } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation } from "wouter";
import { z } from "zod";

import ForgotPasswordDialog from "@/components/auth/ForgotPasswordDialog";
import LoginDomainsBreadcrumb from "@/components/auth/LoginDomainsBreadcrumb";
import { Button } from "@/components/ui/button";
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { getHomePage } from "@/utils/navigation";
import "../styles/login.css";

const schema = z.object({
  identifier: z.string().min(1, "Identifiant requis"),
  password: z.string().min(1, "Mot de passe requis"),
});

export default function ReboisementLogin() {
  const { login, isLoading, isAuthenticated, user } = useAuth();
  const {
    isDomainPasswordResetEnabled,
    singleVisibleDomain,
    visibleDomaines,
    isLoading: isDomainsLoading,
    isError: isDomainsError,
  } = usePortalDomains();
  const allowReboisementPasswordReset = isDomainPasswordResetEnabled("reboisement");
  const [, setLocation] = useLocation();
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [loginTheme, setLoginTheme] = useState<{ bgImage?: string; bgColor?: string; primary?: string }>({});

  useEffect(() => {
    if (isAuthenticated && user) {
      const homePage = getHomePage(
        user.role,
        user.type,
        (user as any)?.isSuperAdmin,
        (user as any)?.isDefaultRole,
        (user as any)?.isSupervisorRole,
        user
      );
      setLocation(homePage);
    }
  }, [isAuthenticated, user, setLocation]);

  useEffect(() => {
    try {
      const cfgStr = localStorage.getItem('theme:superadmin');
      if (cfgStr) {
        const cfg = JSON.parse(cfgStr);
        const dTheme = cfg?.domains?.REBOISEMENT || {};
        setLoginTheme({
          bgImage: dTheme.loginBgImage,
          bgColor: dTheme.loginBgColor,
          primary: dTheme.loginPrimaryColor
        });
      }
    } catch (e) {}
  }, []);
  const [showPassword, setShowPassword] = useState(false);
  const { icon: DomainIcon, logoUrl } = useDomainVisual('REBOISEMENT');

  useEffect(() => {
    if (isAuthenticated || isDomainsLoading || isDomainsError) return;
    if (visibleDomaines.length === 0) {
      try { localStorage.setItem("domain", "SYSTEM"); } catch {}
      setLocation("/connexion", { replace: true });
      return;
    }
    if (!singleVisibleDomain) return;
    const target = resolveDomainLoginTarget(singleVisibleDomain);
    if (target.path !== "/reboisement-login") {
      try { localStorage.setItem("domain", target.domainValue); } catch {}
      setLocation(target.path, { replace: true });
    }
  }, [isAuthenticated, isDomainsLoading, isDomainsError, visibleDomaines.length, singleVisibleDomain, setLocation]);

  useEffect(() => {
    document.title = "Connexion Reboisement | SCoDiPP";
    localStorage.setItem("domain", "REBOISEMENT");
  }, []);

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

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { identifier: "", password: "" },
  });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    try {
      // La vérification de navigator.onLine a été retirée car elle bloque l'accès à localhost si hors-ligne.

      localStorage.setItem("domain", "REBOISEMENT");
      await login(values.identifier, values.password);
    } catch (e: any) {
      const msg = String(e?.message || '').toLowerCase();
      if (msg.includes('connexion internet') || msg.includes('offline') || msg.includes('failed to fetch')) {
        toast({
          title: "Pas de connexion",
          description: "Impossible de se connecter sans Internet. Veuillez vérifier votre connexion.",
          variant: "destructive",
        });
      } else {
        if (import.meta.env.DEV) console.warn('[ReboisementLogin] Erreur login:', e);
        // Échec affiché par AppErrorDialog (style Accès refusé)
      }
    }
  };

  if (
    !isAuthenticated &&
    !isDomainsLoading &&
    !isDomainsError &&
    (visibleDomaines.length === 0 ||
      (singleVisibleDomain && resolveDomainLoginTarget(singleVisibleDomain).path !== "/reboisement-login"))
  ) {
    return null;
  }

  return (
    <div data-scodi-login-page="true" className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-cover bg-center bg-no-repeat"
      style={{ backgroundImage: loginTheme.bgImage ? `url("${loginTheme.bgImage}")` : "none", backgroundColor: loginTheme.bgColor || undefined, ...(loginTheme.bgImage || loginTheme.bgColor ? {} : { background: "linear-gradient(to bottom right, #f7fee7, #f0fdf4, #d1fae5)" }) }}>
      <div data-scodi-login-card="true" className="w-full max-w-md bg-white/70 backdrop-blur rounded-2xl shadow-xl p-6">
        <LoginDomainsBreadcrumb
          domainLabel="Reboisement"
          linkClassName="text-slate-700 hover:text-green-800 bg-white/75 hover:bg-white border border-slate-200/80 shadow-xs"
          currentClassName="text-slate-700"
        />
        <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-green-100 flex items-center justify-center">
          {logoUrl ? (
            <img src={logoUrl} alt="Reboisement" className="w-10 h-10 object-contain" />
          ) : (
            <DomainIcon className="w-10 h-10 text-green-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
          )}
        </div>
        <h1 className="text-2xl font-bold text-center text-gray-800">Connexion Reboisement</h1>
        <p className="text-center text-sm text-gray-600 mt-1">Comptes et activités dédiés au reboisement</p>

        <div className="mt-6">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="identifier"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <User className="h-5 w-5 text-green-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                        </div>
                        <Input
                          aria-label="Nom d'utilisateur ou adresse e-mail"
                          placeholder="nom_utilisateur ou e-mail"
                          {...field}
                          disabled={isLoading}
                          className="h-12 pl-10 text-base sm:text-[17px] font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 tracking-wide bg-white border-2 focus:border-green-300 rounded-lg shadow-sm"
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
                    <FormControl>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <Lock className="h-5 w-5 text-green-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                        </div>
                        <Input
                          aria-label="Mot de passe"
                          type={showPassword ? "text" : "password"}
                          placeholder="********"
                          {...field}
                          disabled={isLoading}
                          className="h-12 pl-10 pr-10 text-base sm:text-[17px] font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 tracking-wide bg-white border-2 focus:border-green-300 rounded-lg shadow-sm"
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center"
                          onClick={() => setShowPassword(!showPassword)}
                          disabled={isLoading}
                        >
                          {showPassword ? (
                            <EyeOff className="h-5 w-5 text-gray-500" />
                          ) : (
                            <Eye className="h-5 w-5 text-gray-500" />
                          )}
                        </button>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {allowReboisementPasswordReset && (
                <div className="flex justify-end -mt-2">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => setShowForgotPassword(true)}
                    className="text-xs sm:text-sm font-medium text-green-700 hover:text-green-800 hover:underline transition-colors disabled:opacity-50"
                  >
                    Mot de passe oublié ?
                  </button>
                </div>
              )}

              <Button type="submit" className="w-full h-12 bg-green-600 hover:bg-green-700 text-white font-medium rounded-lg" disabled={isLoading}>
                {isLoading ? <Spinner className="mr-2 h-4 w-4" /> : <User className="mr-2 h-4 w-4" />}
                Se connecter
              </Button>

              <div className="text-xs text-center text-gray-500">
                Vous devez utiliser un compte dédié au reboisement.
              </div>
            </form>
          </Form>
        </div>
      </div>

      <ForgotPasswordDialog
        open={showForgotPassword}
        onOpenChange={setShowForgotPassword}
        domain="REBOISEMENT"
        accentColor={loginTheme.primary}
      />
    </div>
  );
}
