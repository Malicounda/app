import { getLoginRoute } from "./getLoginRoute";

// Fonction utilitaire robuste pour vérifier si un utilisateur est super admin
export const isUserSuperAdmin = (user?: any): boolean => {
  if (!user) return false;
  // Gère les cas où isSuperAdmin est un booléen, une chaîne "true" ou un nombre 1
  return user.isSuperAdmin === true || String(user.isSuperAdmin).toLowerCase() === 'true' || user.isSuperAdmin === 1;
};

/**
 * Détermine le sous-type effectif d'un sub-agent à partir de serviceLocation.
 * Hiérarchie : Agent Secteur (sub-agent) → Sous-Secteur → Brigade → Triage → Poste de contrôle
 *
 * @returns 'sous-secteur' | 'brigade' | 'triage' | 'poste-control' | 'sub-agent'
 */
export const getUserSubType = (user?: any): string => {
  if (!user) return 'sub-agent';
  const role = String(user.role || '').toLowerCase();
  if (role !== 'sub-agent') return role; // pas un sub-agent, retourner le rôle tel quel

  const sl = String(user.serviceLocation || user.sousService || '').trim().toLowerCase();
  if (sl.includes('brigade')) return 'brigade';
  if (sl.includes('triage')) return 'triage';
  if (sl.includes('poste') && sl.includes('contr')) return 'poste-control';
  if (sl.includes('sous') && sl.includes('sect')) return 'sous-secteur';
  return 'sub-agent'; // Agent secteur standard (serviceLocation = "Secteur")
};

// Fonction centralisée pour déterminer la page d'accueil selon le rôle
export const getHomePage = (role?: string, type?: string, isSuperAdmin?: boolean | string | number, isDefaultRole?: boolean, isSupervisorRole?: boolean, user?: any): string => {
  if (!role) return getLoginRoute();

  const superAdminFlag = isSuperAdmin === true || String(isSuperAdmin).toLowerCase() === 'true' || isSuperAdmin === 1;

  if (superAdminFlag) {
    return '/superadmin/agents';
  }

  let domain = '';
  try {
    domain = (localStorage.getItem('domain') || '').toUpperCase();
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

  // Redirection Alerte : priorité absolue lorsque l'agent est connecté sur le domaine ALERTE
  // (Superviseur -> /supervisor, agent Standard affecté à ALERTE -> /default-home)
  const isAlerteDomain = domain === 'ALERTE';
  if (isAlerteDomain) {
    if (isSupervisorRole) {
      return '/supervisor';
    } else {
      return '/default-home';
    }
  }

  // Redirection e-CITES : priorité absolue lorsque l'utilisateur est connecté sur le domaine CITES
  if (domain === 'CITES' || role === 'cites-applicant') {
    return '/cites';
  }

  // Cadre avec portée de pilotage KPI (National / Régional / Départemental / Arrondissement) :
  // sur les autres portails (Chasse, Reboisement, etc.), redirection directe vers /pilotage
  if (user?.territorialScope) {
    return '/pilotage';
  }

  if (domain === 'REBOISEMENT') {
    switch (role) {
      case 'admin':
        return '/reboisement/admin';
      case 'agent':
        return '/reboisement/regional';
      case 'sub-agent':
        return '/reboisement/departement';
      default:
        return '/reboisement';
    }
  }

  // Domaine CHASSE ou par défaut
  switch (role) {
    case 'admin':
      return '/admin';
    case 'agent':
      return type === 'secteur' ? '/sector' : '/regional';
    case 'sub-agent': {
      // Déterminer la page selon le sous-type (serviceLocation)
      const subType = getUserSubType(user);
      const subRoleHomePages: Record<string, string> = {
        'sous-secteur': '/sous-secteur',
        'brigade': '/brigade',
        'triage': '/triage',
        'poste-control': '/poste-control',
      };
      return subRoleHomePages[subType] || '/sector-agents';
    }
    case 'hunter':
      return '/hunter';
    case 'hunting-guide':
      return '/guide';
    case 'amodiataire':
      return '/amodiataire';
    default:
      return getLoginRoute();
  }
};

// Vérifie si un rôle est un sous-rôle secteur (sub-agent ou ses déclinaisons)
export const isSectorSubRole = (role?: string, user?: any): boolean => {
  if (!role) return false;
  if (role === 'sub-agent') return true;
  // Compatibilité : si un ancien code passe encore 'brigade' etc. comme role
  return ['brigade', 'triage', 'poste-control', 'sous-secteur'].includes(role);
};

// Détermine si un utilisateur chasseur doit impérativement compléter son profil (étape 2)
export const needsHunterProfileCompletion = (user?: { role?: string; hunterId?: number | null }): boolean => {
  try {
    if (!user) return false;
    if (user.role !== 'hunter') return false;
    const profileCompleted = localStorage.getItem('profileCompleted') === 'true';
    const hasHunterId = !!user.hunterId;
    return !(profileCompleted && hasHunterId);
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    // Par sûreté, si localStorage inaccessible, exiger la complétion
    return !!user && user.role === 'hunter' && !user.hunterId;
   }
};
