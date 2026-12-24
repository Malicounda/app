import { resolveApiUrl } from "@/utils/environment";
import { reportApiFailure } from "./apkCrashReporter";
import { inspectResponseUpdateHeader } from "./deviceSecurityClient";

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

  if (response.status >= 500) {
    reportApiFailure(url || fullUrl, response.status, `Erreur HTTP ${response.status} sur ${init?.method || 'GET'} ${url}`);
  }

  return response;
};
