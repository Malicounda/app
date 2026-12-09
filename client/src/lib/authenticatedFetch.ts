import { getApiBaseUrl } from "@/utils/environment";
import { reportApiFailure } from "./apkCrashReporter";

export const authenticatedFetch = async (url: string, init?: RequestInit): Promise<Response> => {
  let fullUrl = url || '';
  if (!/^https?:\/\//i.test(fullUrl)) {
    const apiBaseUrl = getApiBaseUrl();
    let path = fullUrl;
    if (path.startsWith('/api/')) path = path.slice(4);
    else if (path === '/api') path = '/';
    if (!path.startsWith('/')) path = `/${path}`;
    fullUrl = `${apiBaseUrl}${path}`;
  }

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

  if (response.status >= 500) {
    reportApiFailure(url || fullUrl, response.status, `Erreur HTTP ${response.status} sur ${init?.method || 'GET'} ${url}`);
  }

  return response;
};
