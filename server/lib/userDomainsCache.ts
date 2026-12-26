import { TtlCache } from './ttlCache.js';

export const userDomainsCache = new TtlCache<any[]>(2 * 60_000, 5000, 'user_domains');

/** Invalide le cache des domaines utilisateur après toute mutation (ajout, mise à jour ou révocation). */
export function invalidateUserDomainsCache(userId?: number): void {
  if (typeof userId === 'number' && Number.isFinite(userId)) {
    userDomainsCache.delete(String(userId));
  } else {
    userDomainsCache.clear();
  }
}
