import { resolveApiUrl } from "@/utils/environment";
import { reportApiFailure } from "./apkCrashReporter";
import { inspectResponseUpdateHeader } from "./deviceSecurityClient";
import { syncTrustedClockFromResponse } from "./trustedClock";

export const authenticatedFetch = async (url: string, init?: RequestInit): Promise<Response> => {
  const fullUrl = resolveApiUrl(url || '');

  const headers = new Headers(init?.headers || {});
  const token = localStorage.getItem('token');
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const domain = localStorage.getItem('domain');
  if (domain && !headers.has('X-Domain')) {
    headers.set('X-Domain', domain);
  }
  
  const response = await fetch(fullUrl, {
    credentials: 'include',
    ...init,
    headers,
  });

  inspectResponseUpdateHeader(response);
  syncTrustedClockFromResponse(response);

  const urlStr = String(url || '');
  const isNonSessionAuthEndpoint =
    urlStr.includes('/auth/login') ||
    urlStr.includes('/auth/verify-password') ||
    urlStr.includes('/auth/forgot-password') ||
    urlStr.includes('/auth/reset-password') ||
    urlStr.includes('/auth/verify-reset-otp');

  if (response.status === 401 && !isNonSessionAuthEndpoint) {
    try {
      const cloned = response.clone();
      const body: any = await cloned.json().catch(() => ({}));
      const code = body?.code || '';
      if (
        code === 'SESSION_REPLACED' ||
        code === 'SESSION_REVOKED' ||
        code === 'TOKEN_OUTDATED' ||
        localStorage.getItem('token')
      ) {
        window.dispatchEvent(
          new CustomEvent('sessionExpired', {
            detail: {
              code: code || 'SESSION_EXPIRED',
              message: body?.message || 'Votre session a expiré. Veuillez vous reconnecter.',
            },
          })
        );
      }
    } catch {}
  }

  if (response.status >= 500) {
    reportApiFailure(url || fullUrl, response.status, `Erreur HTTP ${response.status} sur ${init?.method || 'GET'} ${url}`);
  }

  return response;
};
