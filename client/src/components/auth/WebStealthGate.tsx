import { Suspense, useEffect, useState } from "react";
import { lazyWithRetry } from "@/utils/lazyWithRetry";

const MaintenanceAccessForm = lazyWithRetry(() => import("@/pages/SystemLogin"));

interface WebStealthGateProps {
  /** Nettoie silencieusement la barre d'adresse vers la racine `/` (ex: `syscodi.org`) sans exposer `/login`. */
  cleanUrlToRoot?: boolean;
}

/**
 * Écran public neutre affiché sur navigateur Web classique lorsque l'accès Web est désactivé.
 * Le module d'authentification est chargé exclusivement en lazy-loading lors de la combinaison
 * clavier dédiée (Ctrl + Shift + G), sans aucun code d'administration dans le bundle initial.
 */
export default function WebStealthGate({ cleanUrlToRoot = true }: WebStealthGateProps = {}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!cleanUrlToRoot || typeof window === "undefined") return;
    if (window.location.pathname !== "/" || window.location.search || window.location.hash) {
      try {
        window.history.replaceState(null, "", "/");
      } catch {
        // ignore
      }
    }
  }, [cleanUrlToRoot]);

  useEffect(() => {
    if (!revealed) {
      document.title = "Page en maintenance";
    }
  }, [revealed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = (event.key || "").toLowerCase();
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && key === "g") {
        event.preventDefault();
        event.stopPropagation();
        setRevealed(true);
        return;
      }
      if (revealed && key === "escape") {
        setRevealed(false);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [revealed]);

  if (revealed) {
    return (
      <Suspense fallback={<div className="min-h-[100svh] w-full bg-[#f5f5f5]" />}>
        <MaintenanceAccessForm stealthMode onExitStealth={() => setRevealed(false)} />
      </Suspense>
    );
  }

  return (
    <main className="min-h-[100svh] w-full bg-[#f5f5f5] flex items-center justify-center p-4 select-none">
      <img
        src="/maintenance-lion.webp"
        alt="Page en maintenance - Nous serons de retour très bientôt."
        width={1024}
        height={576}
        decoding="async"
        fetchPriority="high"
        draggable={false}
        className="w-full max-w-3xl h-auto object-contain"
      />
    </main>
  );
}
