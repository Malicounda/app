import { ComponentType, lazy } from "react";
import { isElectronDesktop } from "@/utils/environment";

const RELOAD_STORAGE_KEY = "scodi_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadError(error: unknown): boolean {
  const msg = String((error as any)?.message ?? error ?? "");
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Loading chunk [\w-]+ failed/i.test(msg) ||
    /Loading CSS chunk [\w-]+ failed/i.test(msg) ||
    (error as any)?.name === "ChunkLoadError"
  );
}

/**
 * Tente un rechargement unique de l'application lorsqu'un chunk Vite obsolète
 * n'existe plus après un déploiement, en évitant toute boucle infinie hors-ligne.
 */
export function tryReloadOnceForStaleChunk(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  // Sur Desktop Electron, ne jamais déclencher un reload complet automatique sur erreur de chunk
  // (sur Windows sans Internet derrière un routeur, navigator.onLine peut rester true et le reload
  // renverrait vers l'écran hors-ligne Electron).
  if (isElectronDesktop()) return false;

  try {
    const rawLast = sessionStorage.getItem(RELOAD_STORAGE_KEY);
    const last = rawLast ? Number(rawLast) : 0;
    const now = Date.now();
    if (Number.isFinite(last) && now - last < RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Continuer même si sessionStorage est indisponible
  }

  window.location.reload();
  return true;
}

/**
 * Enveloppe React.lazy avec rechargement automatique unique si un déploiement
 * récent a remplacé le fichier JS hashé demandé par un onglet ouvert.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      const mod = await importer();
      try {
        sessionStorage.removeItem(RELOAD_STORAGE_KEY);
      } catch {
        // ignore
      }
      return mod;
    } catch (error) {
      if (isChunkLoadError(error) && tryReloadOnceForStaleChunk()) {
        // Garder le Suspense actif le temps que le navigateur recharge la page
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}
