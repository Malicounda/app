import { useState } from "react";
import { AlertCircle, ArrowLeft, Home } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { getLoginRoute, resolveLogoutRedirectRoute } from "@/utils/getLoginRoute";
import { getHomePage } from "@/utils/navigation";

export default function NotFound() {
  const { user, isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [isRedirecting, setIsRedirecting] = useState(false);

  const handleGoToLogin = async () => {
    if (isRedirecting) return;
    setIsRedirecting(true);
    try {
      if (isAuthenticated) {
        await logout();
        return;
      }
      const loginTarget = await resolveLogoutRedirectRoute().catch(() => getLoginRoute());
      setLocation(loginTarget, { replace: true });
      window.setTimeout(() => {
        if (window.location.pathname + window.location.search !== loginTarget) {
          window.location.assign(loginTarget);
        }
      }, 60);
    } catch {
      const fallback = getLoginRoute();
      window.location.replace(fallback);
    }
  };

  const handleGoHome = () => {
    if (!user) return;
    const home = getHomePage(
      user.role,
      user.type,
      (user as any)?.isSuperAdmin,
      !!(user as any)?.isDefaultRole,
      !!(user as any)?.isSupervisorRole,
      user
    );
    setLocation(home, { replace: true });
  };

  return (
    <div className="min-h-[calc(100vh-8rem)] w-full flex items-center justify-center bg-transparent p-4">
      <Card className="w-full max-w-md border-slate-200 bg-white shadow-sm rounded-2xl">
        <CardContent className="pt-7 pb-6 px-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 border border-red-100">
            <AlertCircle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-slate-900">Erreur 404 — Page introuvable</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              La page demandée n&apos;existe pas ou cette adresse n&apos;est plus valide.
            </p>
          </div>
          <div className="pt-2 flex flex-col sm:flex-row gap-2.5 justify-center">
            {isAuthenticated && (
              <Button
                type="button"
                variant="outline"
                onClick={handleGoHome}
                className="gap-1.5"
              >
                <Home className="h-4 w-4" />
                Accueil
              </Button>
            )}
            <Button
              type="button"
              disabled={isRedirecting}
              onClick={handleGoToLogin}
              className="bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5"
            >
              <ArrowLeft className="h-4 w-4" />
              {isRedirecting ? "Redirection…" : "Page de connexion"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
