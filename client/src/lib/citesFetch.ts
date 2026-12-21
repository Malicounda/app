import { authenticatedFetch } from './authenticatedFetch';

/**
 * Wrapper fetch dédié au module e-CITES garantissant l'en-tête X-Domain: CITES
 * même lorsqu'un SuperAdmin ou agent ouvre /cites depuis un autre espace.
 */
export function citesFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Domain', 'CITES');
  return authenticatedFetch(url, { ...init, headers });
}
