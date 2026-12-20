import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearOfflineUnlockVerifier,
  hasValidOfflineUnlockVerifier,
  MAX_OFFLINE_UNLOCK_ATTEMPTS,
  OFFLINE_UNLOCK_TTL_MS,
  saveOfflineUnlockVerifier,
  verifyOfflineUnlockSecret,
} from "../offlineSessionUnlock";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("offlineSessionUnlock (Desktop Chasse PBKDF2)", () => {
  const originalWindow = (globalThis as any).window;
  const originalLocalStorage = (globalThis as any).localStorage;

  beforeEach(() => {
    const memStorage = createMemoryStorage();
    (globalThis as any).window = {};
    (globalThis as any).localStorage = memStorage;
  });

  afterEach(() => {
    clearOfflineUnlockVerifier();
    if (originalWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = originalWindow;
    if (originalLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = originalLocalStorage;
  });

  it("stocke une empreinte PBKDF2 salée (jamais en clair) et valide le bon mot de passe hors-ligne", async () => {
    const secret = "MonMotDePasseSuperSecret!2026";
    const saved = await saveOfflineUnlockVerifier(42, secret, { forceEnableForTest: true });
    expect(saved).toBe(true);
    expect(hasValidOfflineUnlockVerifier(42, { forceEnableForTest: true })).toBe(true);

    // Vérifier qu'aucun mot de passe en clair n'est stocké
    const rawStored = localStorage.getItem("scodi_desktop_unlock_verifier_v1") || "";
    expect(rawStored).not.toContain(secret);

    const okRes = await verifyOfflineUnlockSecret(42, secret, { forceEnableForTest: true });
    expect(okRes.ok).toBe(true);
  });

  it("isole strictement les utilisateurs et bloque un autre compte", async () => {
    await saveOfflineUnlockVerifier(42, "SecretUser42", { forceEnableForTest: true });
    expect(hasValidOfflineUnlockVerifier(99, { forceEnableForTest: true })).toBe(false);

    const res = await verifyOfflineUnlockSecret(99, "SecretUser42", { forceEnableForTest: true });
    expect(res.ok).toBe(false);
  });

  it("applique la limite anti-force-brute de 5 tentatives hors-ligne", async () => {
    await saveOfflineUnlockVerifier(7, "BonMotDePasse", { forceEnableForTest: true });

    for (let i = 1; i <= MAX_OFFLINE_UNLOCK_ATTEMPTS; i++) {
      const attempt = await verifyOfflineUnlockSecret(7, `Mauvais_${i}`, {
        forceEnableForTest: true,
      });
      expect(attempt.ok).toBe(false);
      if (i === MAX_OFFLINE_UNLOCK_ATTEMPTS) {
        expect(attempt.exhausted).toBe(true);
      }
    }

    // Même le bon mot de passe est bloqué une fois les 5 essais épuisés
    expect(hasValidOfflineUnlockVerifier(7, { forceEnableForTest: true })).toBe(false);
    const blocked = await verifyOfflineUnlockSecret(7, "BonMotDePasse", {
      forceEnableForTest: true,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.exhausted).toBe(true);
  });

  it("expire automatiquement après 7 jours sans authentification serveur et se purge à la déconnexion", async () => {
    await saveOfflineUnlockVerifier(11, "Secret11", { forceEnableForTest: true });
    const futureNow = Date.now() + OFFLINE_UNLOCK_TTL_MS + 1000;

    expect(hasValidOfflineUnlockVerifier(11, { forceEnableForTest: true, now: futureNow })).toBe(
      false
    );
    const expiredRes = await verifyOfflineUnlockSecret(11, "Secret11", {
      forceEnableForTest: true,
      now: futureNow,
    });
    expect(expiredRes.ok).toBe(false);

    clearOfflineUnlockVerifier();
    expect(hasValidOfflineUnlockVerifier(11, { forceEnableForTest: true })).toBe(false);
  });
});
