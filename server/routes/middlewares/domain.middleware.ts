import { NextFunction, Request, Response } from 'express';
import { storage } from '../../storage.js';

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

      // Vérification de sécurité en base (users.is_super_admin + table super_admins)
      const isSuper = await storage.isSuperAdmin(Number(currentUser.id));
      if (isSuper) {
        (req as any).user = { ...currentUser, isSuperAdmin: true };
        return next();
      }

      const domains = await storage.getUserDomainsByUserId(Number(currentUser.id));
      const activeUserDomains = Array.isArray(domains)
        ? domains.filter((d) => (d as any).active !== false)
        : [];

      const headers = req.headers || {};
      const fromHeader = (headers[headerName] || headers[headerName.toUpperCase()]) as string | string[] | undefined;
      const requestedDomainRaw = Array.isArray(fromHeader) ? fromHeader[0] : (fromHeader || '');
      const requestedDomain = String(requestedDomainRaw).trim().toUpperCase();

      // Cas 1 : Domaine fixe exigé par la route (ex: checkDomain('CHASSE'))
      if (opts.domain && opts.domain.trim()) {
        const required = opts.domain.trim().toUpperCase();
        // Si X-Domain est fourni et ne correspond pas au domaine de la route, on refuse sauf s'il est vide
        if (requestedDomain && requestedDomain !== required) {
          return res.status(403).json({ message: 'Accès refusé.' });
        }
        const match = activeUserDomains.find(
          (d) => String((d as any).domain || '').trim().toUpperCase() === required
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
        (req as any).domain = required;
        (req as any).userDomain = match;
        return next();
      }

      // Cas 2 : Liste de domaines autorisés pour une route multi-domaines (ex: alertes, infractions)
      if (Array.isArray(opts.allowedDomains) && opts.allowedDomains.length > 0) {
        const allowedSet = new Set(opts.allowedDomains.map((d) => d.trim().toUpperCase()));
        if (requestedDomain) {
          if (!allowedSet.has(requestedDomain)) {
            return res.status(403).json({ message: 'Accès refusé.' });
          }
          const match = activeUserDomains.find(
            (d) => String((d as any).domain || '').trim().toUpperCase() === requestedDomain
          );
          if (!match) {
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
