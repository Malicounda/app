import { NextFunction, Request, Response } from 'express';
import { storage } from '../../storage.js';
import { TtlCache } from '../../lib/ttlCache.js';
import {
  pilotageCoversDomains,
  resolveUserTerritorialPilotage,
} from '../../lib/territorialPilotage.js';

const userDomainsCache = new TtlCache<any[]>(2 * 60_000, 5000);

export function invalidateUserDomainsCache(userId?: number): void {
  if (typeof userId === 'number' && Number.isFinite(userId)) {
    userDomainsCache.delete(String(userId));
  } else {
    userDomainsCache.clear();
  }
}

interface CheckDomainOptions {
  domain?: string;
  allowedDomains?: string[];
  roles?: string[];
  headerName?: string; // default 'x-domain'
}

export function checkDomain(arg?: string | CheckDomainOptions) {
  const opts: CheckDomainOptions = typeof arg === 'string' ? { domain: arg } : (arg || {});
  const headerName = (opts.headerName || 'x-domain').toLowerCase();

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const currentUser: any = (req as any).user || (req.session as any)?.user;
      if (!currentUser?.id) {
        return res.status(401).json({ message: 'Authentification requise' });
      }

      const roleLower = String(currentUser?.role || '').toLowerCase();
      if (
        currentUser?.isSuperAdmin === true ||
        currentUser?.is_super_admin === true ||
        roleLower === 'superadmin' ||
        roleLower === 'super_admin'
      ) {
        return next();
      }

      // Vérification de sécurité en base (dédupliquée par requête si déjà vérifiée par isAuthenticated)
      const uid = Number(currentUser.id);
      const cachedSuper = (req as any).__superAdminChecked as { userId: number; value: boolean } | undefined;
      const isSuper =
        cachedSuper && cachedSuper.userId === uid
          ? cachedSuper.value
          : await storage.isSuperAdmin(uid);
      if (!cachedSuper || cachedSuper.userId !== uid) {
        (req as any).__superAdminChecked = { userId: uid, value: isSuper };
      }
      if (isSuper) {
        (req as any).user = { ...currentUser, isSuperAdmin: true };
        return next();
      }

      // Cache mémoire TTL 2 min + déduplication par requête des domaines utilisateur
      const cachedDomains = (req as any).__userDomainsChecked as { userId: number; domains: any[] } | undefined;
      let domains: any[];
      if (cachedDomains && cachedDomains.userId === uid) {
        domains = cachedDomains.domains;
      } else {
        const fromTtl = userDomainsCache.get(String(uid));
        if (fromTtl) {
          domains = fromTtl;
        } else {
          domains = await (storage as any).getUserDomainsByUserId(uid, { skipSuperAdminCheck: true });
          userDomainsCache.set(String(uid), Array.isArray(domains) ? domains : []);
        }
        (req as any).__userDomainsChecked = { userId: uid, domains };
      }
      const activeUserDomains = Array.isArray(domains)
        ? domains.filter((d) => (d as any).active !== false)
        : [];

      const headers = req.headers || {};
      const fromHeader = (headers[headerName] || headers[headerName.toUpperCase()]) as string | string[] | undefined;
      const requestedDomainRaw = Array.isArray(fromHeader) ? fromHeader[0] : (fromHeader || '');
      const requestedDomain = String(requestedDomainRaw).trim().toUpperCase();

      const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
      const tryAttachPilotageAccess = async (requiredTargets: string[]): Promise<boolean> => {
        if (!isReadMethod) return false;
        const pilotage = await resolveUserTerritorialPilotage(Number(currentUser.id));
        if (!pilotage?.level) return false;
        if (!pilotageCoversDomains(pilotage.domains, requiredTargets)) return false;
        (req as any).territorialPilotage = pilotage;
        return true;
      };

      // Cas 1 : Domaine fixe exigé par la route (ex: checkDomain('CHASSE'))
      if (opts.domain && opts.domain.trim()) {
        const required = opts.domain.trim().toUpperCase();
        // Si X-Domain est fourni et ne correspond pas au domaine de la route (ni PILOTAGE), on refuse
        if (requestedDomain && requestedDomain !== required && requestedDomain !== 'PILOTAGE') {
          return res.status(403).json({ message: 'Accès refusé.' });
        }
        const match = activeUserDomains.find(
          (d) => String((d as any).domain || '').trim().toUpperCase() === required
        );
        if (!match) {
          if (await tryAttachPilotageAccess([required])) {
            (req as any).domain = required;
            return next();
          }
          return res.status(403).json({ message: 'Accès refusé.' });
        }
        if (opts.roles && opts.roles.length > 0) {
          const role = String((match as any).role || '').toLowerCase();
          const allowed = opts.roles.map((r) => r.toLowerCase());
          if (!allowed.includes(role)) {
            return res.status(403).json({ message: 'Accès refusé.' });
          }
        }
        (req as any).domain = required;
        (req as any).userDomain = match;
        return next();
      }

      // Cas 2 : Liste de domaines autorisés pour une route multi-domaines (ex: alertes, infractions)
      if (Array.isArray(opts.allowedDomains) && opts.allowedDomains.length > 0) {
        const allowedList = opts.allowedDomains.map((d) => d.trim().toUpperCase());
        const allowedSet = new Set(allowedList);
        if (requestedDomain) {
          if (!allowedSet.has(requestedDomain)) {
            if (requestedDomain === 'PILOTAGE' && (await tryAttachPilotageAccess(allowedList))) {
              (req as any).domain = 'PILOTAGE';
              return next();
            }
            return res.status(403).json({ message: 'Accès refusé.' });
          }
          const match = activeUserDomains.find(
            (d) => String((d as any).domain || '').trim().toUpperCase() === requestedDomain
          );
          if (!match) {
            if (await tryAttachPilotageAccess([requestedDomain])) {
              (req as any).domain = requestedDomain;
              return next();
            }
            return res.status(403).json({ message: 'Accès refusé.' });
          }
          (req as any).domain = requestedDomain;
          (req as any).userDomain = match;
          return next();
        }
        const firstAllowedMatch = activeUserDomains.find((d) =>
          allowedSet.has(String((d as any).domain || '').trim().toUpperCase())
        );
        if (!firstAllowedMatch) {
          if (await tryAttachPilotageAccess(allowedList)) {
            (req as any).domain = allowedList[0];
            return next();
          }
          return res.status(403).json({ message: 'Accès refusé.' });
        }
        (req as any).domain = String((firstAllowedMatch as any).domain || '').trim().toUpperCase();
        (req as any).userDomain = firstAllowedMatch;
        return next();
      }

      // Cas 3 : Domaine dynamique via X-Domain uniquement
      if (!requestedDomain) {
        return res.status(400).json({ message: 'En-tête X-Domain requis' });
      }

      const match = activeUserDomains.find(
        (d) => String((d as any).domain || '').trim().toUpperCase() === requestedDomain
      );

      if (!match) {
        return res.status(403).json({ message: 'Accès refusé.' });
      }

      if (opts.roles && opts.roles.length > 0) {
        const role = String((match as any).role || '').toLowerCase();
        const allowed = opts.roles.map((r) => r.toLowerCase());
        if (!allowed.includes(role)) {
          return res.status(403).json({ message: 'Accès refusé.' });
        }
      }

      (req as any).domain = requestedDomain;
      (req as any).userDomain = match;
      return next();
    } catch (err) {
      console.error('[checkDomain] erreur middleware:', err);
      return res.status(500).json({ message: 'Erreur serveur lors de la validation du domaine' });
    }
  };
}
