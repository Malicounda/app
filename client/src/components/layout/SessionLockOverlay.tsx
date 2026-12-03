import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { LockState } from "@/hooks/useSessionHeartbeat";
import { Eye, EyeOff, Lock, LogOut, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface SessionLockOverlayProps {
  lockState: LockState;
  countdownSeconds: number;
  reauthenticate: (password: string) => Promise<{ ok: boolean; error?: string }>;
  forceLogout: () => Promise<void>;
}

/** Rétablit les interactions body (Radix Dialog laisse parfois pointer-events: none) */
function restoreBodyPointerEvents() {
  try {
    document.body.style.removeProperty("pointer-events");
    document.body.style.pointerEvents = "";
    document.body.style.removeProperty("overflow");
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty("overflow");
    document.body.removeAttribute("data-scroll-locked");
    document.documentElement.removeAttribute("data-scroll-locked");
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
}

function LockBackdrop({
  children,
  onBackdropClick,
}: {
  children: ReactNode;
  onBackdropClick?: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-lock-title"
      className="fixed inset-0 z-[99999] flex items-center justify-center p-4 pointer-events-auto"
      style={{ touchAction: "none" }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onBackdropClick?.();
      }}
    >
      <div
        className="absolute inset-0 bg-black/85 backdrop-blur-md pointer-events-auto"
        aria-hidden
      />
      <div className="relative z-10 w-full max-w-sm pointer-events-auto">{children}</div>
    </div>
  );
}

export default function SessionLockOverlay({
  lockState,
  countdownSeconds,
  reauthenticate,
  forceLogout,
}: SessionLockOverlayProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [unlockInputReadOnly, setUnlockInputReadOnly] = useState(true);
  const [error, setError] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const { user } = useAuth();
  const unlockWithMatricule =
    !!(user as { isDefaultRole?: boolean })?.isDefaultRole ||
    !!(user as { isSupervisorRole?: boolean })?.isSupervisorRole;

  useEffect(() => {
    if (lockState === "active") {
      document.body.removeAttribute("data-session-locked");
      setShowPassword(false);
      setPassword("");
      setUnlockInputReadOnly(true);
      return;
    }

    // Retirer le focus de tout champ sous-jacent (recherche, formulaire) avant d'afficher le verrouillage
    // afin d'empêcher tout gestionnaire de mots de passe de remplir un champ de la page précédente.
    try {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") {
        activeEl.blur();
      }
    } catch {}

    setPassword("");
    setError("");
    setUnlockInputReadOnly(true);
    document.body.setAttribute("data-session-locked", "true");
    restoreBodyPointerEvents();
    document.body.style.overflow = "hidden";

    const t1 = setTimeout(restoreBodyPointerEvents, 0);
    const t2 = setTimeout(restoreBodyPointerEvents, 100);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      document.body.removeAttribute("data-session-locked");
      document.body.style.removeProperty("overflow");
    };
  }, [lockState]);

  const handleForceLogout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setError("");
    try {
      await forceLogout();
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      setError("Déconnexion impossible. Rechargez la page ou videz le cache.");
      setIsLoggingOut(false);
     }
  }, [forceLogout, isLoggingOut]);

  const handleUnlock = async () => {
    if (isVerifying) return;
    if (!password.trim()) {
      setError("Veuillez saisir votre mot de passe");
      return;
    }
    setIsVerifying(true);
    setError("");
    try {
      const result = await reauthenticate(password);
      if (!result.ok) {
        setError(result.error || "Mot de passe incorrect");
        setPassword("");
      } else {
        setPassword("");
        restoreBodyPointerEvents();
      }
    } catch {
      setError("Erreur inattendue lors de la vérification.");
    } finally {
      setIsVerifying(false);
    }
  };

  if (lockState === "active") return null;

  const panelClass =
    "bg-white dark:bg-gray-900 rounded-2xl shadow-2xl p-8 w-full text-center border border-border";

  let content: ReactNode = null;

  if (lockState === "countdown") {
    content = (
      <LockBackdrop>
        <div className={panelClass}>
          <div className="mx-auto w-16 h-16 rounded-full bg-amber-100 flex items-center justify-center mb-4">
            <ShieldAlert className="h-8 w-8 text-amber-600" />
          </div>
          <h2 id="session-lock-title" className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Inactivité détectée
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Votre session va être verrouillée dans
          </p>
          <div className="text-5xl font-bold text-amber-600 mb-4">{countdownSeconds}</div>
          <p className="text-sm text-gray-500">Bougez la souris ou appuyez sur une touche pour continuer</p>
        </div>
      </LockBackdrop>
    );
  } else if (lockState === "expired") {
    content = (
      <LockBackdrop>
        <div className={panelClass}>
          <div className="mx-auto w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
            <ShieldAlert className="h-8 w-8 text-red-600" />
          </div>
          <h2 id="session-lock-title" className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Session expirée
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-6">
            Votre session n&apos;est plus valide. Reconnectez-vous pour continuer.
          </p>
          {error && <p className="text-sm text-red-600 mb-4">{error}</p>}
          <Button
            type="button"
            variant="destructive"
            className="w-full"
            disabled={isLoggingOut}
            onClick={handleForceLogout}
          >
            <LogOut className="h-4 w-4 mr-2" />
            {isLoggingOut ? "Redirection…" : "Se reconnecter"}
          </Button>
        </div>
      </LockBackdrop>
    );
  } else {
    content = (
      <LockBackdrop>
        <div className={panelClass}>
          <div className="mx-auto w-16 h-16 rounded-full bg-blue-100 flex items-center justify-center mb-4">
            <Lock className="h-8 w-8 text-blue-600" />
          </div>
          <h2 id="session-lock-title" className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-1">
            Session verrouillée
          </h2>
          <p className="text-sm text-gray-500 mb-1">
            {user?.firstName
              ? `${user.firstName} ${user.lastName || ""}`.trim()
              : user?.username || "Utilisateur"}
          </p>
          {user?.username && (
            <p className="text-xs text-gray-400 mb-5 font-mono">@{user.username}</p>
          )}

          {/* Formulaire strictement isolé : empêche le gestionnaire de mots de passe du navigateur
              de remplir un champ de recherche ou un formulaire de la page sous-jacente. */}
          <form
            autoComplete="off"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleUnlock();
            }}
            className="space-y-3 mb-4"
          >
            {/* Champ ancre isolé lié au compte verrouillé pour bloquer le ciblage des champs d'arrière-plan */}
            <input
              type="text"
              name="locked_session_username"
              value={user?.username || ""}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              autoComplete="username"
              style={{
                position: "absolute",
                left: "-9999px",
                width: "1px",
                height: "1px",
                opacity: 0,
                pointerEvents: "none",
              }}
            />
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                name={`session_unlock_secret_${user?.id ?? "current"}`}
                placeholder={unlockWithMatricule ? "Mot de passe ou matricule" : "Mot de passe de connexion"}
                value={password}
                readOnly={unlockInputReadOnly}
                onFocus={() => setUnlockInputReadOnly(false)}
                onPointerDown={() => setUnlockInputReadOnly(false)}
                onKeyDown={(e) => {
                  if (unlockInputReadOnly) setUnlockInputReadOnly(false);
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleUnlock();
                  }
                }}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                disabled={isVerifying || isLoggingOut}
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                className="text-center px-10"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={isVerifying || isLoggingOut}
                aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                title={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-400 hover:text-gray-600 focus:outline-none disabled:opacity-40"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {unlockWithMatricule && (
              <p className="text-xs text-muted-foreground">
                Compte sans mot de passe : saisissez votre matricule pour déverrouiller.
              </p>
            )}
            {error && <p className="text-sm text-red-600 whitespace-pre-line">{error}</p>}
            <Button
              type="submit"
              className="w-full"
              disabled={isVerifying || isLoggingOut || !password.trim()}
            >
              {isVerifying ? "Vérification…" : "Déverrouiller"}
            </Button>
          </form>

          <div className="border-t pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-gray-500 hover:text-red-600 w-full"
              disabled={isLoggingOut}
              onClick={handleForceLogout}
            >
              <LogOut className="h-4 w-4 mr-1" />
              {isLoggingOut ? "Déconnexion…" : "Changer de compte / Se déconnecter"}
            </Button>
          </div>
        </div>
      </LockBackdrop>
    );
  }

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}
