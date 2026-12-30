export type NavRoleKey =
  | 'admin'
  | 'agent'
  | 'sub-agent'
  | 'hunting-guide'
  | 'hunter'
  | 'amodiataire'
  | 'kpi-observer';

export interface NavRoleOption {
  key: NavRoleKey;
  label: string;
}

export const NAV_ROLE_OPTIONS: NavRoleOption[] = [
  { key: 'admin', label: 'Administrateur' },
  { key: 'agent', label: 'Agent Régional' },
  { key: 'sub-agent', label: 'Agent Secteur / Brigade / Triage' },
  { key: 'hunting-guide', label: 'Guide de Chasse' },
  { key: 'hunter', label: 'Chasseur' },
  { key: 'amodiataire', label: 'Amodiataire' },
  { key: 'kpi-observer', label: 'Observateur KPI' },
];

export interface NavMenuCatalogItem {
  key: string;
  label: string;
  category: 'Général' | 'Gestion' | 'Opérations' | 'Suivi' | 'Fonctions';
  kind?: 'page' | 'function';
  description?: string;
  paths: string[];
  roles: NavRoleKey[];
}

export const NAV_MENU_CATALOG: NavMenuCatalogItem[] = [
  {
    key: 'profile',
    label: 'Mon Profil',
    category: 'Général',
    paths: [
      '/profile',
      '/sous-secteur/profile',
      '/brigade/profile',
      '/triage/profile',
      '/poste-control/profile',
    ],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'dashboard',
    label: 'Tableau de Bord',
    category: 'Général',
    paths: [
      '/admin',
      '/regional',
      '/regional-dashboard',
      '/sector',
      '/sector-dashboard',
      '/sous-secteur',
      '/sous-secteur/dashboard',
      '/brigade',
      '/brigade/dashboard',
      '/triage',
      '/triage/dashboard',
      '/poste-control',
      '/poste-control/dashboard',
      '/hunter',
      '/hunter/home',
      '/guide',
      '/guide/home',
      '/amodiataire',
      '/amodiataire/dashboard',
      '/default-home',
      '/supervisor',
      '/reboisement/dashboard',
    ],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire'],
  },
  {
    key: 'pilotage',
    label: 'Pilotage KPI',
    category: 'Général',
    paths: ['/pilotage'],
    roles: ['admin', 'agent', 'sub-agent', 'kpi-observer'],
  },
  {
    key: 'statistics',
    label: 'Statistiques',
    category: 'Suivi',
    paths: ['/statistics', '/sous-secteur/statistiques'],
    roles: ['admin', 'agent', 'sub-agent', 'kpi-observer'],
  },
  {
    key: 'agents',
    label: 'Agents et Sous-comptes',
    category: 'Gestion',
    paths: ['/agents', '/agents-secteur', '/subaccounts', '/sector-agents', '/sector-subagents'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'guides',
    label: 'Guides de Chasse',
    category: 'Gestion',
    paths: ['/guides', '/regional-guides', '/sector-guides'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'associate-hunters',
    label: 'Association de chasseurs',
    category: 'Gestion',
    paths: ['/guides/associate-hunters'],
    roles: ['hunting-guide'],
  },
  {
    key: 'amodiataires',
    label: 'Amodiataires',
    category: 'Gestion',
    paths: ['/amodiataires'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'hunters',
    label: 'Chasseurs',
    category: 'Gestion',
    paths: ['/hunters', '/sector-hunters', '/guide/hunters'],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'amodiataire'],
  },
  {
    key: 'permit-requests',
    label: 'Demandes de Permis',
    category: 'Opérations',
    paths: [
      '/permit-requests-reception',
      '/permit-requests',
      '/sector-permit-requests',
      '/sector-requests',
      '/permit-request',
    ],
    roles: ['admin', 'agent', 'sub-agent', 'hunter'],
  },
  {
    key: 'permits',
    label: 'Permis',
    category: 'Opérations',
    paths: ['/permits', '/sector-permits', '/mypermits', '/hunter-permits', '/hunter/permits'],
    roles: ['admin', 'agent', 'sub-agent', 'hunter', 'amodiataire'],
  },
  {
    key: 'hunter-documents',
    label: 'Mes Documents',
    category: 'Opérations',
    paths: ['/hunter/documents'],
    roles: ['hunter'],
  },
  {
    key: 'apk-declare-plus',
    label: 'Bouton + (Déclarer un prélèvement)',
    category: 'Opérations',
    paths: ['/hunting-reports'],
    roles: ['hunter', 'hunting-guide'],
  },
  {
    key: 'guide-declarations',
    label: 'Déclarations et Taxes (Guide)',
    category: 'Opérations',
    paths: ['/guide/declarations'],
    roles: ['hunting-guide'],
  },
  {
    key: 'cites',
    label: 'Permis CITES',
    category: 'Opérations',
    paths: ['/cites'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'taxes',
    label: "Taxes d'Abattage",
    category: 'Opérations',
    paths: ['/taxes'],
    roles: ['admin', 'agent', 'sub-agent', 'amodiataire'],
  },
  {
    key: 'hunting-activities',
    label: 'Activités et Prélèvements',
    category: 'Opérations',
    paths: [
      '/hunting-activities',
      '/hunting-declarations',
    ],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire'],
  },
  {
    key: 'messaging',
    label: 'Messagerie',
    category: 'Suivi',
    paths: [
      '/sms',
      '/regional-sms',
      '/sector-sms',
      '/sous-secteur/sms',
      '/brigade/sms',
      '/triage/sms',
      '/poste-control/sms',
      '/messages',
      '/messagerie',
    ],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'alerts',
    label: 'Alertes',
    category: 'Suivi',
    paths: ['/alerts', '/sous-secteur/alertes'],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'map',
    label: 'Carte',
    category: 'Suivi',
    paths: ['/map', '/carte', '/sous-secteur/carte'],
    roles: ['admin', 'agent', 'sub-agent', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'sig-workbench',
    label: 'Outil SIG (Atelier et vérification spatiale)',
    category: 'Suivi',
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'zones',
    label: 'Régions et Zones',
    category: 'Gestion',
    paths: ['/regions-zones', '/zones'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'species',
    label: 'Espèces Fauniques',
    category: 'Gestion',
    paths: ['/especes-fauniques'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'infractions',
    label: 'Infractions',
    category: 'Opérations',
    paths: [
      '/infractions',
      '/sous-secteur/infractions',
      '/brigade/infractions',
      '/triage/infractions',
      '/poste-control/infractions',
    ],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'history',
    label: 'Historique',
    category: 'Suivi',
    paths: ['/history'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'archives',
    label: 'Archives',
    category: 'Suivi',
    paths: ['/archives'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'reboisement',
    label: 'Reboisement et Pépinières',
    category: 'Opérations',
    paths: ['/reboisement', '/reforestation'],
    roles: ['admin', 'agent', 'sub-agent'],
  },
  {
    key: 'appearance',
    label: 'Apparence',
    category: 'Général',
    paths: ['/appearance'],
    roles: ['admin', 'agent', 'sub-agent', 'amodiataire', 'kpi-observer'],
  },
  // Fonctions dynamiques gouvernables par rôle ou par compte spécifique (extensible pour toute future capacité)
  {
    key: 'func-sms-send',
    label: 'Envoi de messages (SMS)',
    category: 'Fonctions',
    kind: 'function',
    description: "Autorise la composition et l'envoi de messages individuels ou groupés.",
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'func-sms-attachments',
    label: 'Envoi de pièces jointes (SMS et Groupes)',
    category: 'Fonctions',
    kind: 'function',
    description: "Autorise le choix et l'envoi de fichiers, photos ou documents dans la messagerie.",
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'func-sms-camera',
    label: 'Caméra dans la messagerie (SMS)',
    category: 'Fonctions',
    kind: 'function',
    description: "Autorise la prise de photo directe par caméra depuis la messagerie.",
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'func-sms-audio',
    label: 'Notes vocales (Audio) dans les groupes',
    category: 'Fonctions',
    kind: 'function',
    description: "Autorise l'enregistrement et l'envoi de messages vocaux dans les groupes de discussion.",
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter', 'amodiataire', 'kpi-observer'],
  },
  {
    key: 'func-hunter-groups',
    label: 'Groupes de discussion Chasseurs',
    category: 'Fonctions',
    kind: 'function',
    description: "Affiche et autorise l'accès aux groupes de discussion Chasseurs (création réservée aux agents).",
    paths: [],
    roles: ['admin', 'agent', 'sub-agent', 'hunting-guide', 'hunter'],
  },
];

export const VALID_NAV_PAGE_KEYS = new Set(NAV_MENU_CATALOG.map((item) => item.key));
export const NAV_FUNCTION_KEYS = new Set(
  NAV_MENU_CATALOG.filter((item) => item.kind === 'function').map((item) => item.key),
);

export interface NavMenuRuleRecord {
  id: number;
  targetType: 'ROLE' | 'USER';
  targetRole: string | null;
  targetUserId: number | null;
  pageKey: string;
  isEnabled: boolean;
  isLocked?: boolean;
  updatedAt?: string;
}

export function resolveUserNavRoleKey(user?: {
  role?: string | null;
  territorialScope?: string | null;
  isKpiObserver?: boolean | null;
} | null): NavRoleKey {
  const role = String(user?.role || '').trim().toLowerCase();
  if (
    user?.isKpiObserver ||
    (Boolean(user?.territorialScope) && !['admin', 'agent', 'sub-agent', 'hunter', 'hunting-guide', 'amodiataire'].includes(role))
  ) {
    return 'kpi-observer';
  }
  if (role === 'admin') return 'admin';
  if (role === 'agent') return 'agent';
  if (role === 'sub-agent' || role === 'brigade' || role === 'triage' || role === 'poste-control' || role === 'sous-secteur') {
    return 'sub-agent';
  }
  if (role === 'hunting-guide') return 'hunting-guide';
  if (role === 'hunter') return 'hunter';
  if (role === 'amodiataire') return 'amodiataire';
  return 'agent';
}

/**
 * Résout l'état complet (visibilité + verrouillage cadenas) d'une page de menu pour un utilisateur donné.
 * Priorité : règle spécifique `USER` > règle globale `ROLE` > `{ enabled: true, locked: false }` par défaut.
 */
export function resolveEffectiveNavPageState(
  rules: NavMenuRuleRecord[],
  roleKey: string,
  userId: number | null | undefined,
  pageKey: string,
): { enabled: boolean; locked: boolean; source: 'user' | 'role' | 'default' } {
  if (userId) {
    const userRule = rules.find(
      (r) => r.targetType === 'USER' && Number(r.targetUserId) === Number(userId) && r.pageKey === pageKey,
    );
    if (userRule) {
      return {
        enabled: userRule.isEnabled !== false,
        locked: Boolean(userRule.isLocked),
        source: 'user',
      };
    }
  }
  const roleRule = rules.find(
    (r) => r.targetType === 'ROLE' && String(r.targetRole || '').toLowerCase() === String(roleKey || '').toLowerCase() && r.pageKey === pageKey,
  );
  if (roleRule) {
    return {
      enabled: roleRule.isEnabled !== false,
      locked: Boolean(roleRule.isLocked),
      source: 'role',
    };
  }
  return { enabled: true, locked: false, source: 'default' };
}

/**
 * Résout si une page de menu est active pour un utilisateur donné.
 * Priorité : règle spécifique `USER` > règle globale `ROLE` > `true` par défaut.
 */
export function resolveEffectiveNavPageEnabled(
  rules: NavMenuRuleRecord[],
  roleKey: string,
  userId: number | null | undefined,
  pageKey: string,
): { enabled: boolean; source: 'user' | 'role' | 'default' } {
  const st = resolveEffectiveNavPageState(rules, roleKey, userId, pageKey);
  return { enabled: st.enabled, source: st.source };
}

/** Trouve la clé de page canonique associée à un chemin d'URL (correspondance la plus spécifique / plus longue). */
export function findNavPageKeyForPath(pathname: string): string | null {
  const cleanPath = String(pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
  let bestKey: string | null = null;
  let bestLen = -1;
  for (const item of NAV_MENU_CATALOG) {
    for (const p of item.paths) {
      if (cleanPath === p || cleanPath.startsWith(`${p}/`)) {
        if (p.length > bestLen) {
          bestLen = p.length;
          bestKey = item.key;
        }
      }
    }
  }
  return bestKey;
}

/** Résume proprement le support/appareil utilisé à partir du User-Agent ou device_info. */
export function parseDeviceSummary(userAgent?: string | null, deviceInfo?: string | null): string {
  const raw = `${String(deviceInfo || '')} ${String(userAgent || '')}`.trim();
  if (!raw) return 'Non renseigné';

  if (/ChasseAPK/i.test(raw)) return 'APK Android (Chasse)';
  if (/AlerteAPK/i.test(raw)) return 'APK Android (Alerte)';
  if (/Electron|SYSCODI[- ]?Desktop/i.test(raw)) {
    const os = /Windows/i.test(raw) ? 'Windows' : /Mac OS|Macintosh/i.test(raw) ? 'macOS' : /Linux/i.test(raw) ? 'Linux' : 'Desktop';
    return `Logiciel Desktop (${os})`;
  }
  if (/Capacitor|; wv\)/i.test(raw)) {
    return /iPhone|iPad|iOS/i.test(raw) ? 'App Mobile (iOS)' : 'App Mobile (Android)';
  }

  const browser = /Edg\//i.test(raw)
    ? 'Edge'
    : /OPR\/|Opera/i.test(raw)
      ? 'Opera'
      : /Chrome\//i.test(raw)
        ? 'Chrome'
        : /Firefox\//i.test(raw)
          ? 'Firefox'
          : /Safari\//i.test(raw)
            ? 'Safari'
            : 'Navigateur';

  const os = /iPhone/i.test(raw)
    ? 'iPhone'
    : /iPad/i.test(raw)
      ? 'iPad'
      : /Android/i.test(raw)
        ? 'Android'
        : /Windows/i.test(raw)
          ? 'Windows'
          : /Mac OS X|Macintosh/i.test(raw)
            ? 'macOS'
            : /Linux/i.test(raw)
              ? 'Linux'
              : 'Web';

  return `Web · ${browser} (${os})`;
}
