import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { storage } from '../../storage.js';
import { getJwtSecret } from '../../lib/securitySecrets.js';
import { verifyActiveSessionForUser } from '../../lib/singleSession.js';
import { getUserTokenVersion } from '../../lib/deviceSecurity.js';

async function resolveSuperAdminOnce(req: Request, userId: number): Promise<boolean> {
  const cached = (req as any).__superAdminChecked as { userId: number; value: boolean } | undefined;
  if (cached && cached.userId === userId) {
    return cached.value;
  }
  const isSuper = await storage.isSuperAdmin(userId);
  (req as any).__superAdminChecked = { userId, value: isSuper };
  return isSuper;
}

export const isAuthenticated = async (req: Request, res: Response, next: NextFunction) => {
  const sessionUser = (req.session as any)?.user;
  const currentUser = sessionUser || req.user;

  if (!currentUser) {
    // Fallback: accepter un JWT dans l'en-tête Authorization ou via le paramètre de requête 'token'
    const authHeader = req.headers['authorization'];
    let token = '';
    
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    } else if (req.query && typeof req.query.token === 'string') {
      token = req.query.token;
    }

    if (token) {
      try {
        const decoded: any = jwt.verify(token, getJwtSecret());
        // Vérifier que ce JWT correspond toujours à la session active unique de l'utilisateur
        if (decoded?.id) {
          const jwtUserId = Number(decoded.id);
          const jwtSid =
            typeof decoded.sid === 'string' && decoded.sid.trim().length > 0
              ? decoded.sid.trim()
              : null;
          const sessionCheck = await verifyActiveSessionForUser(jwtUserId, jwtSid);
          if (!sessionCheck.valid) {
            return res.status(401).json({
              code: sessionCheck.code,
              message: sessionCheck.message,
            });
          }

          // Vérification stricte de token_version (révocation instantanée et rejet des anciens JWT sans version)
          if (process.env.NODE_ENV !== 'test') {
            try {
              const hasVersionClaim =
                typeof decoded.token_version === 'number' &&
                Number.isInteger(decoded.token_version) &&
                decoded.token_version > 0;
              if (!hasVersionClaim) {
                return res.status(401).json({
                  code: 'TOKEN_OUTDATED',
                  message: 'Session expirée suite à une mise à jour de sécurité, veuillez vous reconnecter.',
                });
              }
              const currentVersion = await getUserTokenVersion(jwtUserId);
              if (decoded.token_version !== currentVersion) {
                return res.status(401).json({
                  code: 'TOKEN_OUTDATED',
                  message: 'Session expirée suite à une mise à jour de sécurité, veuillez vous reconnecter.',
                });
              }
            } catch {
              // Ne pas bloquer en cas d'erreur transitoire de cache/DB
            }
          }

          if (decoded.update_recommended === true) {
            res.setHeader('X-Update-Recommended', 'true');
          }

          if (decoded.isSuperAdmin === true) {
            (req as any).__superAdminChecked = { userId: jwtUserId, value: true };
          } else {
            try {
              const isSuper = await resolveSuperAdminOnce(req, jwtUserId);
              decoded.isSuperAdmin = isSuper;
              if (!decoded.role) {
                const dbUser: any = await storage.getUser(jwtUserId);
                if (dbUser?.role) decoded.role = dbUser.role;
              }
            } catch {}
          }
        }
        req.user = decoded as any;
        return next();
      } catch (err) {
        console.warn(`[AUTH] JWT verify failed for ${req.path}:`, err);
        return res.status(401).json({ message: "Token invalide ou expiré" });
      }
    }
    console.warn(`[AUTH] Rejet 401: Aucun utilisateur connecté pour ${req.path}. token présent: ${!!token}`);
    return res.status(401).json({ message: "Vous devez être connecté pour accéder à cette ressource" });
  }

  // Vérifier la session active unique pour les requêtes authentifiées par cookie/session
  if ((currentUser as any)?.id) {
    const uid = Number((currentUser as any).id);
    const requestSid =
      typeof (currentUser as any)?.sid === 'string' && (currentUser as any).sid.trim().length > 0
        ? (currentUser as any).sid.trim()
        : null;
    const sessionCheck = await verifyActiveSessionForUser(uid, requestSid);
    if (!sessionCheck.valid) {
      try {
        req.session?.destroy?.(() => {});
        res.clearCookie('connect.sid');
      } catch {}
      return res.status(401).json({
        code: sessionCheck.code,
        message: sessionCheck.message,
      });
    }

    // Vérification stricte de token_version lorsque le JWT a été pré-décodé par le middleware global
    if (!sessionUser && process.env.NODE_ENV !== 'test') {
      try {
        const claimedVersion = (currentUser as any)?.token_version;
        const hasVersionClaim =
          typeof claimedVersion === 'number' &&
          Number.isInteger(claimedVersion) &&
          claimedVersion > 0;
        if (!hasVersionClaim) {
          return res.status(401).json({
            code: 'TOKEN_OUTDATED',
            message: 'Session expirée suite à une mise à jour de sécurité, veuillez vous reconnecter.',
          });
        }
        const currentVersion = await getUserTokenVersion(uid);
        if (claimedVersion !== currentVersion) {
          return res.status(401).json({
            code: 'TOKEN_OUTDATED',
            message: 'Session expirée suite à une mise à jour de sécurité, veuillez vous reconnecter.',
          });
        }
      } catch {
        // Ne pas bloquer en cas d'erreur transitoire de cache/DB
      }
    }

    if ((currentUser as any).update_recommended === true) {
      res.setHeader('X-Update-Recommended', 'true');
    }

    if (typeof (currentUser as any).isSuperAdmin !== 'boolean') {
      try {
        const isSuper = await resolveSuperAdminOnce(req, uid);
        (currentUser as any).isSuperAdmin = isSuper;
        if (sessionUser) {
          sessionUser.isSuperAdmin = isSuper;
        }
      } catch {}
    } else if ((currentUser as any).isSuperAdmin === true) {
      (req as any).__superAdminChecked = { userId: uid, value: true };
    }
  }

  req.user = currentUser;
  next();
};

// Nouveau middleware pour vérifier si l'utilisateur est un administrateur
export const isAdmin = (req: Request, res: Response, next: NextFunction) => {
  const role = String((req.user as any)?.role || '').toLowerCase();
  const isSuper = !!(req.user as any)?.isSuperAdmin;
  const allowed = role === 'admin' || role === 'superadmin' || role === 'super_admin' || isSuper;
  if (!req.user || !allowed) {
    return res.status(403).json({ message: 'Accès refusé.' });
  }
  next();
};

export const isSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ message: "Non authentifié" });
  }
  if (!(req.user as any).isSuperAdmin) {
    return res.status(403).json({ message: "Accès refusé" });
  }
  next();
};

export const isAgentOrAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'agent') {
    return res.status(403).json({ message: "Accès refusé." });
  }
  next();
};

// Middleware pour vérifier si l'utilisateur est un agent régional
export const isRegionalAgent = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'agent') { // 'agent' est le rôle pour les agents régionaux
    return res.status(403).json({ message: 'Accès refusé.' });
  }
  next();
};

// Nouveau: autoriser admin, agent et sub-agent (agent de secteur)
export const isAdminAgentOrSubAgent = (req: Request, res: Response, next: NextFunction) => {
  const role = (req.user as any)?.role as string | undefined;
  if (!role || !['admin', 'agent', 'sub-agent'].includes(role)) {
    return res.status(403).json({ message: "Accès refusé." });
  }
  next();
};
