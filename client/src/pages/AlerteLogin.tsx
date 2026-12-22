import { resolveDomainLoginTarget, usePortalDomains } from "@/hooks/usePortalDomains";
import { useDomainVisual } from "@/lib/domainIcons";
import { zodResolver } from "@hookform/resolvers/zod";
import { User, Bell, Info, Lock, Eye, EyeOff } from "lucide-react";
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
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { getHomePage } from "@/utils/navigation";
import LicenseDialog from "@/components/layout/LicenseDialog";
import "../styles/login.css";

const schema = z.object({
  identifier: z.string().min(1, "Matricule requis"),
  password: z.string().min(1, "Code secret requis"),
});

// Détection APK
const isApkMode = (): boolean => {
  try {
    if (typeof window !== "undefined") {
      if (window.navigator.userAgent.includes("AlerteAPK")) return true;
      if (window.location.search.includes("isApk=true")) return true;
    }
    if (typeof (window as any).Capacitor !== "undefined" &&
      (window as any).Capacitor.isNativePlatform?.()) return true;
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);   }
  return false;
};

export default function AlerteLogin() {
  const { login, isLoading, isAuthenticated, user } = useAuth();
  const {
    isDomainPasswordResetEnabled,
    singleVisibleDomain,
    visibleDomaines,
    isLoading: isDomainsLoading,
    isError: isDomainsError,
  } = usePortalDomains();
  const allowAlertePasswordReset = isDomainPasswordResetEnabled("alerte");
  const [, setLocation] = useLocation();
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [loginTheme, setLoginTheme] = useState<{ bgImage?: string; bgColor?: string; primary?: string }>({});

  useEffect(() => {
    try {
      const cfgStr = localStorage.getItem('theme:superadmin');
      if (cfgStr) {
        const cfg = JSON.parse(cfgStr);
        const dTheme = cfg?.domains?.ALERTE || {};
        setLoginTheme({
          bgImage: dTheme.loginBgImage,
          bgColor: dTheme.loginBgColor,
          primary: dTheme.loginPrimaryColor
        });
      }
    } catch (e) {}
  }, []);
  const { icon: DomainIcon, logoUrl } = useDomainVisual("ALERTE");
  const [showLicense, setShowLicense] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const isApk = isApkMode();

  // redirection si déjà connecté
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
    if (isApk || isAuthenticated || isDomainsLoading || isDomainsError) return;
    if (visibleDomaines.length === 0) {
      try { localStorage.setItem("domain", "SYSTEM"); } catch {}
      setLocation("/connexion", { replace: true });
      return;
    }
    if (!singleVisibleDomain) return;
    const target = resolveDomainLoginTarget(singleVisibleDomain);
    if (target.path !== "/alerte-login") {
      try { localStorage.setItem("domain", target.domainValue); } catch {}
      setLocation(target.path, { replace: true });
    }
  }, [isApk, isAuthenticated, isDomainsLoading, isDomainsError, visibleDomaines.length, singleVisibleDomain, setLocation]);

  useEffect(() => {
    document.title = "Connexion Alerte | SCoDi";
    try {
      localStorage.setItem("domain", "ALERTE");
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);   }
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

  // Back button APK
  useEffect(() => {
    if (!isApk) return;

    const setupBack = async () => {
      try {
        const { App } = await import("@capacitor/app");
        App.addListener("backButton", ({ canGoBack }) => {
          if (!canGoBack) App.exitApp();
        });
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);   }
    };

    setupBack();
  }, [isApk]);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { identifier: "", password: "" },
  });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    try {
      // La vérification de navigator.onLine a été retirée car elle bloque l'accès à localhost si hors-ligne.

      localStorage.setItem("domain", "ALERTE");

      // ❌ GPS SUPPRIMÉ POUR STABILITÉ APK + BUILD WEB
      await login(values.identifier, values.password);

      toast({
        title: "Connexion réussie",
        description: "Bienvenue dans le module Alerte.",
      });
    } catch (e: any) {
      // Gérer spécifiquement l'erreur hors-ligne (503 du createOfflineFetch)
      const msg = String(e?.message || '').toLowerCase();
      if (msg.includes('connexion internet') || msg.includes('offline') || msg.includes('503') || msg.includes('failed to fetch')) {
        toast({
          title: "Pas de connexion",
          description: "Impossible de se connecter sans Internet. Veuillez vérifier votre connexion.",
          variant: "destructive",
        });
      } else {
        if (import.meta.env.DEV) console.warn('[AlerteLogin] Erreur login:', e);
      }
    }
  };

  if (isAuthenticated) return null;
  if (
    !isApk &&
    !isDomainsLoading &&
    !isDomainsError &&
    (visibleDomaines.length === 0 ||
      (singleVisibleDomain && resolveDomainLoginTarget(singleVisibleDomain).path !== "/alerte-login"))
  ) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-cover bg-center bg-no-repeat"
      style={{ backgroundImage: loginTheme.bgImage ? `url("${loginTheme.bgImage}")` : undefined, backgroundColor: loginTheme.bgColor || "#2d6a4f" }}>

      <div className="w-full max-w-md bg-white/70 backdrop-blur rounded-2xl shadow-xl p-6">
        <LoginDomainsBreadcrumb
          domainLabel="Alerte"
          linkClassName="text-slate-700 hover:text-amber-800 bg-white/75 hover:bg-white border border-slate-200/80 shadow-xs"
          currentClassName="text-slate-700"
        />

        <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-amber-100 flex items-center justify-center">
          {logoUrl && !isApk ? (
            <img src={logoUrl} className="w-10 h-10" />
          ) : (
            <Bell className="w-10 h-10 text-amber-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
          )}
        </div>

        <h1 className="text-2xl font-bold text-center">Connexion Alerte</h1>
        <p className="text-center text-sm text-gray-600">
          Accès par matricule et code secret
        </p>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 mt-6">

            <FormField
              control={form.control}
              name="identifier"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <div className="relative">
                      <User className="absolute left-3 top-3 text-amber-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                      <Input
                        {...field}
                        placeholder="matricule"
                        disabled={isLoading}
                        className="h-12 pl-10 text-base sm:text-[17px] font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 tracking-wide"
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
                      <Lock className="absolute left-3 top-3 text-amber-600" style={loginTheme.primary ? { color: loginTheme.primary } : {}} />
                      <Input
                        {...field}
                        type={showPassword ? "text" : "password"}
                        placeholder="Code secret"
                        disabled={isLoading}
                        className="h-12 pl-10 pr-10 text-base sm:text-[17px] font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 tracking-wide"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-3 text-gray-500 hover:text-amber-600 transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {allowAlertePasswordReset && (
              <div className="flex justify-end -mt-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => setShowForgotPassword(true)}
                  className="text-xs sm:text-sm font-medium text-amber-700 hover:text-amber-800 hover:underline transition-colors disabled:opacity-50"
                >
                  Mot de passe oublié ?
                </button>
              </div>
            )}

            <Button
              type="submit"
              className="w-full bg-amber-600" style={loginTheme.primary ? { backgroundColor: loginTheme.primary } : {}}
              disabled={isLoading}
            >
              {isLoading ? "Connexion..." : "Se connecter"}
            </Button>

          </form>
        </Form>
      </div>

      {/* Info licence compact et responsive */}
      <div className="mt-3 sm:mt-0 sm:fixed sm:bottom-3 sm:right-3 z-[110] flex items-center justify-center gap-2 max-w-[calc(100vw-2rem)]">
        <button
          onClick={() => setShowLicense(true)}
          className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 bg-white rounded-full shadow flex items-center justify-center"
        >
          <Info className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </div>

      <LicenseDialog
        isOpen={showLicense}
        onClose={() => setShowLicense(false)}
      />

      <ForgotPasswordDialog
        open={showForgotPassword}
        onOpenChange={setShowForgotPassword}
        domain="ALERTE"
        accentColor={loginTheme.primary || "#d97706"}
      />
    </div>
  );
}