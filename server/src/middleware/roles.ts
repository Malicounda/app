import { NextFunction, Request, Response } from 'express';

// Generic role guard (reconnaît systématiquement isSuperAdmin pour les gardes staff)
function requireRole(roles: string[], allowSuperAdmin = true) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const user: any = (req as any)?.user;
      if (!user) {
        return res.status(401).json({ message: 'Non authentifié' });
      }
      const roleLower = String(user?.role || '').trim().toLowerCase();
      const isSuper = Boolean(user?.isSuperAdmin) || roleLower === 'superadmin' || roleLower === 'super_admin';
      if (allowSuperAdmin && isSuper) {
        return next();
      }
      if (!roleLower) {
        return res.status(401).json({ message: 'Non authentifié' });
      }
      if (!roles.includes(roleLower)) {
        return res.status(403).json({ message: 'Accès refusé' });
      }
      return next();
    } catch {
      return res.status(401).json({ message: 'Non authentifié' });
    }
  };
}

export const isAdmin = requireRole(['admin']);
export const isAgent = requireRole(['agent', 'sub-agent']);
export const isSubAgent = requireRole(['sub-agent']);
export const isHuntingGuide = requireRole(['hunting-guide'], false);

// Combinaisons de rôles couramment utilisées
export const isAdminOrAgent = requireRole(['admin', 'agent', 'sub-agent']);
export const isAgentOrSubAgent = requireRole(['agent', 'sub-agent']);
export const isAdminAgentOrSubAgent = requireRole(['admin', 'agent', 'sub-agent']);
