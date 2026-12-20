import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { LockState } from "@/hooks/useSessionHeartbeat";
import {
  hasValidOfflineUnlockVerifier,
  isOfflineSessionUnlockSupported,
} from "@/lib/offlineSessionUnlock";
import { Eye, EyeOff, Lock, LogOut, ShieldAlert, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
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
  } catch {
    // ignore
  }
}

/** Verrouille / déverrouille le DOM applicatif (#root) via l'attribut natif `inert` */
function setBackgroundAppInert(locked: boolean) {
  try {
    const rootEl = document.getElementById("root");
    if (!rootEl) return;
    if (locked) {
      rootEl.setAttribute("inert", "");
      rootEl.setAttribute("aria-hidden", "true");
    } else {
      rootEl.removeAttribute("inert");
      rootEl.removeAttribute("aria-hidden");
    }
  } catch {
    // ignore
  }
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
  const [error, setError] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { user } = useAuth();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const offlineDesktopSupported = isOfflineSessionUnlockSupported();
  const offlineUnlockReady =
    offlineDesktopSupported && hasValidOfflineUnlockVerifier(user?.id);

  const unlockWithMatricule =
    !!(user as { isDefaultRole?: boolean })?.isDefaultRole ||
    !!(user as { isSupervisorRole?: boolean })?.isSupervisorRole;

  // Vérifier le support CSS de -webkit-text-security (Chrome, Edge, Safari, Opera, Android WebView)
  const supportsWebkitTextSecurity = useMemo(() => {
    if (typeof window === "undefined" || typeof CSS === "undefined" || typeof CSS.supports !== "function") {
      return true;
    }
    return CSS.supports("-webkit-text-security", "disc");
  }, []);

  useEffect(() => {
    if (lockState === "active") {
      setBackgroundAppInert(false);
      document.body.removeAttribute("data-session-locked");
      setShowPassword(false);
      setPassword("");
      setError("");
      restoreBodyPointerEvents();
      return;
    }

    // 1. Retirer le focus de tout champ sous-jacent avant verrouillage
    try {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") {
        activeEl.blur();
      }
    } catch {
      // ignore
    }

    // 2. Rendre tout le DOM d'arrière-plan (#root) strictement inerte (inaccessible au focus et à l'autofill)
    setBackgroundAppInert(true);
    setPassword("");
    setError("");
    document.body.setAttribute("data-session-locked", "true");
    restoreBodyPointerEvents();
    document.body.style.overflow = "hidden";

    const t1 = setTimeout(restoreBodyPointerEvents, 0);
    const t2 = setTimeout(() => {
      restoreBodyPointerEvents();
      if (lockState === "locked") {
        inputRef.current?.focus();
      }
    }, 80);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      setBackgroundAppInert(false);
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
    } catch {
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
        setBackgroundAppInert(false);
        restoreBodyPointerEvents();
      }
    } catch {
      setError("Erreur inattendue lors de la vérification.");
    } finally {
      setIsVerifying(false);
    }
  };

  /**
   * Gestion de saisie sans <form> ni <input type="password"> :
   * Chrome/Edge/Safari ne classifient jamais ce champ comme formulaire de login
   * et ne peuvent donc jamais injecter le nom d'utilisateur dans un champ de recherche en arrière-plan.
   */
  const handleSecretChange = (rawNext: string) => {
    setError("");
    if (showPassword || supportsWebkitTextSecurity) {
      setPassword(rawNext);
      return;
    }
    // Repli sécurisé pour les navigateurs sans -webkit-text-security (ex: Firefox)
    const prev = password;
    if (rawNext.length < prev.length) {
      setPassword(prev.slice(0, rawNext.length));
    } else if (rawNext.length > prev.length) {
      const added = rawNext.slice(prev.length).replace(/•/g, "");
      setPassword(prev + added);
    }
  };

  if (lockState === "active") return null;

  const panelClass =
    "bg-white dark:bg-gray-900 rounded-2xl shadow-2xl p-8 w-full text-center border border-border";

  const maskedStyle: CSSProperties | undefined =
    !showPassword && supportsWebkitTextSecurity
      ? ({ WebkitTextSecurity: "disc" } as CSSProperties)
      : undefined;

  const displayedValue =
    showPassword || supportsWebkitTextSecurity ? password : "•".repeat(password.length);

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
          <p className="text-sm text-gray-500 mb-3">
            {user?.firstName
              ? `${user.firstName} ${user.lastName || ""}`.trim()
              : user?.username || "Utilisateur"}
          </p>

          {isOffline && offlineDesktopSupported && (
            <div
              className={`mb-4 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                offlineUnlockReady
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-700 border border-amber-200"
              }`}
            >
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>
                {offlineUnlockReady
                  ? "Mode hors-ligne · Déverrouillage local actif"
                  : "Hors-ligne · Connexion initiale requise"}
              </span>
            </div>
          )}

          {/* Conteneur sans <form> ni type="password" : isolation complète vis-à-vis du gestionnaire de mots de passe */}
          <div className="space-y-3 mb-4">
            <div className="relative">
              <Input
                ref={inputRef}
                type="text"
                name="scodi_unlock_code"
                inputMode="text"
                placeholder={unlockWithMatricule ? "Mot de passe ou matricule" : "Mot de passe de connexion"}
                value={displayedValue}
                style={maskedStyle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleUnlock();
                  }
                }}
                onChange={(e) => handleSecretChange(e.target.value)}
                disabled={isVerifying || isLoggingOut}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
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
              type="button"
              onClick={() => void handleUnlock()}
              className="w-full"
              disabled={isVerifying || isLoggingOut || !password.trim()}
            >
              {isVerifying ? "Vérification…" : "Déverrouiller"}
            </Button>
          </div>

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
