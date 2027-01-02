import {
    AccountManagementIcon,
    AffectationsIcon,
    AgentIcon,
    AlertsIcon,
    DashboardIcon,
    DomainesIcon,
    GuideDeclarationsIcon,
    GuidesIcon,
    HistoryIcon,
    HomeIcon,
    HuntersIcon,
    HuntingActivitiesIcon,
    HuntingReportsIcon,
    InfractionsIcon,
    MapIcon,
    MessagingIcon,
    PermitRequestsIcon,
    PermitsIcon,
    ProfileChangeIcon,
    RegionsZonesIcon,
    RolesMetierIcon,
    SettingsIcon,
    StatsIcon,
    TaxesIcon,
    ThemeIcon,
    UserProfileIcon,
    WildlifeIcon,
} from '@/components/icons/CustomIcons';
import { useAuth } from '@/contexts/AuthContext';
import { apiRequest } from '@/lib/api';
import { useUnreadNotificationsCount } from '@/lib/hooks/useUnreadNotifications';
import { SLOW_POLLING_FALLBACK_MS, useSocketConnected } from '@/hooks/use-notifications';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { cn } from '@/lib/utils';
import { getUserSubType, isUserSuperAdmin } from '@/utils/navigation';
import { useQuery } from '@tanstack/react-query';
import { FileText, Activity, Server, Database, Folder, FolderOpen, SlidersHorizontal, Globe, Lock, MonitorSmartphone, Sparkles, Rocket, ShieldCheck } from 'lucide-react';
import { useAppearanceStore } from '@/stores/useAppearanceStore';
import { resolvePageIconForPath, usePageIcons } from '@/lib/domainIcons';
import { Children, cloneElement, isValidElement, type ComponentProps, type ReactElement, useCallback, useEffect, useState } from 'react';
import { Link as WouterLink, useLocation } from 'wouter';
import { authenticatedFetch } from '@/lib/authenticatedFetch';

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
  collapsed?: boolean;
}

export default function Sidebar({ isOpen = true, onClose = () => {}, collapsed = false }: SidebarProps) {
  const { user } = useAuth();
  const [location] = useLocation();
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const isSuperAdminNav = isUserSuperAdmin(user);
  const subType = getUserSubType(user);
  const { disabledSet, lockedSet, hasActiveDomain, isPathVisible, isPathLocked, isMenuPageVisible, isMenuPageLocked, isLoading: isNavPolicyLoading } = useNavMenuPolicy();
  const pageIcons = usePageIcons();
  const canShowCitesSidebarLink =
    !isSuperAdminNav &&
    ['admin', 'agent', 'sub-agent'].includes(String(user?.role || '').toLowerCase()) &&
    hasActiveDomain('CITES');
  const openAppearancePanel = useAppearanceStore((s) => s.openPanel);
  const canShowAppearanceButton = isSuperAdminNav || isMenuPageVisible('appearance');
  const isAppearanceLocked = !isSuperAdminNav && isMenuPageLocked('appearance');

  // Enveloppe légère autour de Wouter Link : masque les pages désactivées, verrouille (cadenas) les pages verrouillées
  // et applique les icônes de pages personnalisées depuis la page Thème.
  const Link = useCallback(
    (props: ComponentProps<typeof WouterLink>) => {
      const targetHref = typeof props.href === 'string' ? props.href : '';
      if (!isSuperAdminNav && targetHref && !isPathVisible(targetHref)) {
        return null;
      }
      const locked = !isSuperAdminNav && Boolean(targetHref) && isPathLocked(targetHref);
      const CustomIcon = targetHref ? resolvePageIconForPath(targetHref, pageIcons) : null;
      const renderedChildren =
        CustomIcon && props.children
          ? Children.toArray(props.children).map((child, idx) => {
              if (idx === 0 && isValidElement(child)) {
                const innerKids = Children.toArray((child.props as any)?.children);
                if (innerKids.length === 1) {
                  return cloneElement(child as ReactElement<any>, {}, <CustomIcon className={cn(iconSize, 'text-current')} />);
                }
                if (innerKids.length > 1) {
                  const nextInner = [<CustomIcon key="custom-icon" className={cn(iconSize, 'text-current')} />, ...innerKids.slice(1)];
                  return cloneElement(child as ReactElement<any>, {}, nextInner);
                }
              }
              return child;
            })
          : props.children;

      if (locked) {
        const rawCls = (props as any)?.className;
        return (
          <div
            aria-disabled="true"
            title="Verrouillé"
            className={cn(
              typeof rawCls === 'string' ? rawCls : '',
              'opacity-50 cursor-not-allowed select-none pointer-events-none relative'
            )}
          >
            {renderedChildren}
            <Lock className="w-3.5 h-3.5 shrink-0 ml-auto opacity-80" />
          </div>
        );
      }

      return <WouterLink {...(props as any)}>{renderedChildren}</WouterLink>;
    },
    [disabledSet, lockedSet, isSuperAdminNav, isNavPolicyLoading, pageIcons, isPathVisible, isPathLocked]
  );

  // Fermer les sections au changement de page
  useEffect(() => {
    setActiveSection(null);
  }, [location]);

  // Fonction pour gérer le clic sur une section
  const toggleSection = (section: string) => {
    setActiveSection(activeSection === section ? null : section);
  };

  // Fonction pour fermer le menu sur mobile après un clic
  const handleLinkClick = () => {
    if (window.innerWidth < 768) {
      onClose();
    }
  };

  // Définir les couleurs par rôle (pour hover et active)
  const getRoleColors = () => {
    if (isSuperAdminNav) {
      return {
        hover: 'hover:bg-teal-900/30 hover:text-teal-300',
        active: 'bg-teal-900/40 text-teal-300',
      };
    }

    switch (user?.role) {
      case 'admin':
        return {
          hover: 'hover:bg-blue-50 hover:text-blue-700',
          active: 'bg-blue-100 text-blue-700',
        };
      case 'agent':
        return {
          hover: 'hover:bg-green-50 hover:text-green-700',
          active: 'bg-green-100 text-green-700',
        };
      case 'sub-agent':
        return {
          hover: 'hover:bg-teal-50 hover:text-teal-700',
          active: 'bg-teal-100 text-teal-700',
        };
      case 'hunter':
        return {
          hover: 'hover:bg-amber-50 hover:text-amber-700',
          active: 'bg-amber-100 text-amber-700',
        };
      case 'hunting-guide':
        return {
          hover: 'hover:bg-orange-50 hover:text-orange-700',
          active: 'bg-orange-100 text-orange-700',
        };
      case 'amodiataire':
        return {
          hover: 'hover:bg-emerald-50 hover:text-emerald-700',
          active: 'bg-emerald-100 text-emerald-700',
        };
      default:
        return {
          hover: 'hover:bg-gray-50 hover:text-gray-700',
          active: 'bg-gray-100 text-gray-700',
        };
    }
  };

  const colors = getRoleColors();

  // Taille des icônes : identique en mode déplié et replié et non réductible (shrink-0)
  const iconSize = 'h-6 w-6 shrink-0';

  // Style commun pour les liens
  const linkStyle = cn(
    'flex items-center p-2 text-gray-700 rounded-md transition-all duration-300 ease-in-out',
    colors.hover,
    isSuperAdminNav ? 'border-l-4 border-transparent rounded-l-none text-slate-400' : '',
    collapsed ? 'justify-center px-2 overflow-visible whitespace-nowrap' : ''
  );
  const activeLinkStyle = cn(
    'flex items-center p-2 rounded-md font-medium transition-all duration-300 ease-in-out',
    colors.active,
    isSuperAdminNav ? 'border-l-4 border-teal-500 rounded-l-none' : '',
    collapsed ? 'justify-center px-2 overflow-visible whitespace-nowrap' : ''
  );

  // Style pour les sections
  const sectionStyle = cn('flex items-center justify-between p-2 text-gray-700 hover:bg-gray-100 rounded-md cursor-pointer transition-all duration-300 ease-in-out', collapsed ? 'px-2' : '');
  const activeSectionStyle = cn('flex items-center justify-between p-2 bg-gray-100 text-gray-800 rounded-md font-medium cursor-pointer transition-all duration-300 ease-in-out', collapsed ? 'px-2' : '');

  // Style pour le conteneur
  const sidebarStyle = cn(
    // Container base + smoother GPU transform
    'h-full transform-gpu will-change-transform transition-transform duration-300 ease-in-out',
    // Mobile (default): off-canvas with slide using translateX
    isOpen ? 'translate-x-0' : '-translate-x-full',
    'fixed inset-y-0 left-0 z-40 w-64 p-3',
    // Desktop and up: stay in flow and never slide out, keep collapsed width
    'md:static md:translate-x-0',
    isSuperAdminNav ? 'bg-[#0d1220]' : 'bg-white',
    collapsed ? 'md:px-2 md:w-16' : 'md:p-3 md:w-64'
  );

  const labelCls = cn(
    'transition-all duration-300 ease-in-out overflow-hidden whitespace-nowrap',
    collapsed ? 'opacity-0 translate-x-2 max-w-0 ml-0' : 'opacity-100 translate-x-0 max-w-[200px] ml-2'
  );

  const iconGap = collapsed ? '' : 'mr-2';

  const iconWrapCls = cn('w-6 shrink-0 flex items-center justify-center', iconGap);

  // Unread alerts count (événementiel Socket.IO + fallback lent)
  const { data: unreadData } = useUnreadNotificationsCount();
  const socketConnected = useSocketConnected();
  const unread = unreadData?.count ?? 0;
  const unreadDisplay = unread > 99 ? '99+' : unread;

  // Détecter le domaine actif pour la messagerie
  const currentDomaineId = location.startsWith('/reboisement') || location.startsWith('/reforestation') ? 33 : 1;

  // Unread internal messages count (événementiel Socket.IO + fallback 120 s si WebSocket coupée)
  const { data: unreadMsgCount } = useQuery({
    queryKey: ['messages-unread-count', isSuperAdminNav ? 'superadmin' : currentDomaineId],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch(isSuperAdminNav ? '/api/messages/unread-count?domaineId=null' : `/api/messages/unread-count?domaineId=${currentDomaineId}`);
        if (!res.ok) return { total: 0 };
        return await res.json();
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
        return { total: 0  };
      }
    },
    enabled: !!user,
    refetchInterval: !!user && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });
  const unreadMsg = unreadMsgCount?.total ?? 0;
  const unreadMsgDisplay = unreadMsg > 99 ? '99+' : unreadMsg;

  // Pastille SuperAdmin : demandes de suppression / réactivation de comptes Chasseurs et Guides
  const { data: deletionSummary } = useQuery<{
    pendingDeletionCount: number;
    pendingReactivationCount: number;
    totalAttentionCount: number;
  }>({
    queryKey: ['superadmin-account-deletion-summary'],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch('/api/hunters/superadmin/deletion-summary');
        if (!res.ok) return { pendingDeletionCount: 0, pendingReactivationCount: 0, totalAttentionCount: 0 };
        return await res.json();
      } catch {
        return { pendingDeletionCount: 0, pendingReactivationCount: 0, totalAttentionCount: 0 };
      }
    },
    enabled: Boolean(user && isSuperAdminNav),
    refetchInterval: Boolean(user && isSuperAdminNav) ? 60_000 : false,
    refetchIntervalInBackground: false,
    staleTime: 30_000,
  });
  const pendingReactivationCount = deletionSummary?.pendingReactivationCount ?? 0;
  const pendingDeletionTotal = deletionSummary?.totalAttentionCount ?? 0;
  const deletionBadgeCount = pendingReactivationCount > 0 ? pendingReactivationCount : pendingDeletionTotal;
  const deletionBadgeDisplay = deletionBadgeCount > 99 ? '99+' : deletionBadgeCount;

  // Count pending permit requests for admin/agents (fallback 120 s si WebSocket coupée)
  const { data: pendingRequestsCount = 0 } = useQuery({
    queryKey: ['pending-permit-requests-count'],
    queryFn: async () => {
      if (user?.role !== 'admin' && user?.role !== 'agent' && user?.role !== 'sub-agent') return 0;
      const response = await apiRequest('GET', '/api/permit-requests');
      const data = Array.isArray(response) ? response : (response as any)?.data || [];
      return data.filter((r: any) => r.status === 'pending').length;
    },
    enabled: !!user && !isSuperAdminNav && (user.role === 'admin' || user.role === 'agent' || user.role === 'sub-agent') && isOnline,
    refetchInterval: !!user && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });

  // Vérifier si le chasseur a des permis actifs
  const { data: hunterPermits = [] } = useQuery({
    queryKey: ['hunter-permits'],
    queryFn: async () => {
      if (user?.role !== 'hunter') return [];
      const response = await apiRequest('GET', '/api/permits/hunter/my-permits');
      return Array.isArray(response) ? response : (response as any)?.data || [];
    },
    enabled: user?.role === 'hunter' && isOnline,
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });

  const hasActivePermits = Array.isArray(hunterPermits)
    ? hunterPermits.some((permit: any) => permit?.status === 'active')
    : false;

  // Vérifier l'association avec un guide + mode validation directe pour les chasseurs
  const { data: guideAssociationResp } = useQuery({
    queryKey: [`/api/guide-hunter-associations/hunter/${user?.hunterId}`],
    queryFn: () => apiRequest('GET', `/api/guide-hunter-associations/hunter/${user?.hunterId}`),
    enabled: user?.role === 'hunter' && !!user?.hunterId && isOnline,
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });

  const { data: guideValidationResp } = useQuery({
    queryKey: ['/api/settings/guide-declaration-validation', 'sidebar'],
    queryFn: () => apiRequest<{ autoApproveImmediate?: boolean }>('GET', '/api/settings/guide-declaration-validation'),
    enabled: user?.role === 'hunter' && isOnline,
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });

  const rawGuideAssoc = (guideAssociationResp as any)?.data ?? guideAssociationResp;
  const hasActiveGuideAssociation = Boolean(
    rawGuideAssoc && typeof rawGuideAssoc === 'object' && rawGuideAssoc.guide
  );
  const guideAutoApproveImmediate = Boolean(
    ((guideValidationResp as any)?.data ?? guideValidationResp)?.autoApproveImmediate
  );
  // Déterminer l'onglet courant pour la page unifiée des demandes de permis
  const currentSearch = typeof window !== 'undefined' ? window.location.search : '';
  let currentPermitTab: 'create' | 'list' = 'create';
  try {
    const sp = new URLSearchParams(currentSearch);
    const tab = sp.get('tab');
    if (tab === 'list') currentPermitTab = 'list';
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

  const profileHref = (() => {
    if (subType === 'sous-secteur') return '/sous-secteur/profile';
    if (subType === 'brigade') return '/brigade/profile';
    if (subType === 'triage') return '/triage/profile';
    if (subType === 'poste-control') return '/poste-control/profile';
    return '/profile';
  })();

  return (
    <nav className={cn(sidebarStyle, 'sidebar')}>
      <div className="flex flex-col h-full">
        {/* Zone de navigation scrollable (barre subtile visible uniquement au survol si débordement) */}
        <div
          className={cn(
            'flex flex-col space-y-0.5 pb-1 flex-1 min-h-0 overflow-y-auto overflow-x-hidden sidebar-hover-scroll',
            isSuperAdminNav && 'sidebar-hover-scroll-dark'
          )}
        >
        {/* Section Profil - commune à tous les utilisateurs (sauf guides de chasse et amodiataires qui ont leur bloc dédié) */}
        {user?.role !== 'hunting-guide' && user?.role !== 'amodiataire' && !isUserSuperAdmin(user) && (
          <Link
            href={profileHref}
            onClick={handleLinkClick}
            className={location === profileHref ? activeLinkStyle : linkStyle}
          >
            <span className={iconWrapCls}>
              <UserProfileIcon className={cn(iconSize, user?.role === 'hunter' ? 'text-amber-500' : 'text-gray-600')} />
            </span>
            <span className={labelCls}>Mon Profil</span>
          </Link>
        )}

        {/* Accès direct au Pilotage Territorial KPI (National / Régional / Départemental / Arrondissement) */}
        {!isUserSuperAdmin(user) && Boolean((user as any)?.territorialScope) && (
          <Link
            href="/pilotage"
            onClick={handleLinkClick}
            className={location === '/pilotage' ? activeLinkStyle : linkStyle}
          >
            <span className={iconWrapCls}>
              <StatsIcon className={cn('text-teal-600', iconSize)} />
            </span>
            <span className={labelCls}>Pilotage KPI</span>
          </Link>
        )}

        {/* Sections spécifiques aux administrateurs */}
        {user?.role === 'admin' && !isUserSuperAdmin(user) && (
          <>
            <Link
              href="/admin"
              onClick={handleLinkClick}
              className={location === '/admin' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/statistics"
              onClick={handleLinkClick}
              className={location === '/statistics' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <StatsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Statistiques Nationales</span>
            </Link>
            {/* Nouvel ordre demandé */}
            <Link
              href="/agents"
              onClick={handleLinkClick}
              className={location === '/agents' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AgentIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Agents</span>
            </Link>

            <Link
              href="/guides"
              onClick={handleLinkClick}
              className={location === '/guides' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <GuidesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Guides de Chasse</span>
            </Link>

            <Link
              href="/amodiataires"
              onClick={handleLinkClick}
              className={location.startsWith('/amodiataire') ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-purple-600', iconSize)} />
              </span>
              <span className={labelCls}>Amodiataires</span>
            </Link>

            <Link
              href="/hunters"
              onClick={handleLinkClick}
              className={location === '/hunters' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntersIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Chasseurs</span>
            </Link>

            <Link
              href="/permit-requests-reception"
              onClick={handleLinkClick}
              className={location === '/permit-requests-reception' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <PermitRequestsIcon className={cn('text-amber-500', iconSize)} />
                {collapsed && pendingRequestsCount > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-[10px] font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex flex-1 items-center justify-between pr-2')}>
                <span>Demandes de Permis</span>
                {!collapsed && pendingRequestsCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-xs font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/permits"
              onClick={handleLinkClick}
              className={location === '/permits' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <PermitsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Permis</span>
            </Link>

            <Link
              href="/taxes"
              onClick={handleLinkClick}
              className={location === '/taxes' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <TaxesIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Taxes d'Abattage</span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/map"
              onClick={handleLinkClick}
              className={location === '/map' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Carte</span>
            </Link>

            <Link
              href="/regions-zones"
              onClick={handleLinkClick}
              className={location === '/regions-zones' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <RegionsZonesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Régions et Zones</span>
            </Link>

            <Link
              href="/especes-fauniques"
              onClick={handleLinkClick}
              className={location === '/especes-fauniques' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <WildlifeIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Espèces Fauniques</span>
            </Link>

            <Link
              href="/infractions"
              onClick={handleLinkClick}
              className={location === '/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>


            {/* Placer Historique avant Paramètres pour qu'il soit visible en bas de viewport */}
            <Link
              href="/history"
              onClick={handleLinkClick}
              className={location === '/history' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HistoryIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Historique</span>
            </Link>

            <Link
              href="/archives"
              onClick={handleLinkClick}
              className={location === '/archives' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                {location === '/archives' ? (
                  <FolderOpen className={cn('text-emerald-700', iconSize)} />
                ) : (
                  <Folder className={cn('text-emerald-700', iconSize)} />
                )}
              </span>
              <span className={labelCls}>Archives</span>
            </Link>
          </>
        )}

        {user?.role === 'admin' && isUserSuperAdmin(user) && (
          <>
            <Link
              href="/superadmin/profil"
              onClick={handleLinkClick}
              className={location === '/superadmin/profil' ? activeLinkStyle : linkStyle}
              title="Mon Profil et 2FA"
            >
              <span className={iconWrapCls}>
                <ShieldCheck className={cn('text-emerald-400', iconSize)} />
              </span>
              <span className={labelCls}>Mon Profil et 2FA</span>
            </Link>

            <Link
              href="/superadmin/agents"
              onClick={handleLinkClick}
              className={location === '/superadmin/agents' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AgentIcon className={cn('text-teal-400', iconSize)} />
              </span>
              <span className={labelCls}>Agents</span>
            </Link>

            <Link
              href="/superadmin/affectations"
              onClick={handleLinkClick}
              className={location === '/superadmin/affectations' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AffectationsIcon className={cn('', iconSize)} />
              </span>
              <span className={labelCls}>Affectations</span>
            </Link>

            <Link
              href="/superadmin/domaines"
              onClick={handleLinkClick}
              className={location === '/superadmin/domaines' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DomainesIcon className={cn('text-slate-400', iconSize)} />
              </span>
              <span className={labelCls}>Domaines</span>
            </Link>

            <Link
              href="/superadmin/roles-metier"
              onClick={handleLinkClick}
              className={location === '/superadmin/roles-metier' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <RolesMetierIcon className={cn('text-slate-400', iconSize)} />
              </span>
              <span className={labelCls}>Rôles métier</span>
            </Link>

            <Link
              href="/changeprofil"
              onClick={handleLinkClick}
              className={location === '/changeprofil' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <ProfileChangeIcon className={cn('text-slate-400', iconSize)} />
                {collapsed && deletionBadgeCount > 0 && (
                  <span
                    className={cn(
                      'absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full text-white text-[10px] font-semibold',
                      pendingReactivationCount > 0 ? 'bg-amber-500' : 'bg-rose-500'
                    )}
                    title={
                      pendingReactivationCount > 0
                        ? `${pendingReactivationCount} demande(s) de réactivation en attente`
                        : `${pendingDeletionTotal} compte(s) en attente de clôture`
                    }
                  >
                    {deletionBadgeDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Changement Profil
                {!collapsed && deletionBadgeCount > 0 && (
                  <span
                    className={cn(
                      'ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1.5 rounded-full text-white text-[10px] font-semibold',
                      pendingReactivationCount > 0 ? 'bg-amber-500' : 'bg-rose-500'
                    )}
                    title={
                      pendingReactivationCount > 0
                        ? `${pendingReactivationCount} demande(s) de réactivation en attente`
                        : `${pendingDeletionTotal} compte(s) en attente de clôture`
                    }
                  >
                    {deletionBadgeDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/superadmin/messagerie"
              onClick={handleLinkClick}
              className={location === '/superadmin/messagerie' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-slate-400', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-teal-500 text-white text-[10px] font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1.5 rounded-full bg-teal-500 text-white text-[10px] font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/accounts"
              onClick={handleLinkClick}
              className={location === '/accounts' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AccountManagementIcon className={cn('text-slate-400', iconSize)} />
              </span>
              <span className={labelCls}>Gestion des Comptes</span>
            </Link>

            <Link
              href="/settings"
              onClick={handleLinkClick}
              className={location === '/settings' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <SettingsIcon className={cn('text-slate-400', iconSize)} />
              </span>
              <span className={labelCls}>Paramètres</span>
            </Link>

            <Link
              href="/cites"
              onClick={handleLinkClick}
              className={location === '/cites' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <Globe className={cn('text-teal-400', iconSize)} />
              </span>
              <span className={labelCls}>e-CITES</span>
            </Link>

            <Link
              href="/map"
              onClick={handleLinkClick}
              className={location === '/map' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-slate-400', iconSize)} />
              </span>
              <span className={labelCls}>Carte Nationale</span>
            </Link>

            <Link
              href="/superadmin/api-center"
              onClick={handleLinkClick}
              className={location === '/superadmin/api-center' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <Server className={cn('text-emerald-400', iconSize)} />
              </span>
              <span className={labelCls}>Centre API</span>
            </Link>

            <Link
              href="/superadmin/database"
              onClick={handleLinkClick}
              className={location === '/superadmin/database' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <Database className={cn('text-teal-400', iconSize)} />
              </span>
              <span className={labelCls}>Base de données</span>
            </Link>

            {!collapsed && (
              <div className="mt-3 rounded-lg border border-[#3d4947] bg-[#171f33] p-2 shadow-sm">
                <div className="text-xs font-semibold text-slate-400 mb-2">Super-Admin Tools</div>
                <div className="grid grid-cols-1 gap-2">
                  <Link
                    href="/admin/history"
                    onClick={handleLinkClick}
                    className="rounded-md border border-[#3d4947] bg-[#222a3d] hover:bg-[#2d3449] p-2 flex flex-col items-center justify-center text-center"
                  >
                    <FileText className="h-5 w-5 text-slate-400" />
                    <div className="mt-1 text-[10px] leading-tight text-slate-400">Audit System Log (Détaillé)</div>
                  </Link>
                  <Link
                    href="/superadmin/apk-history"
                    onClick={handleLinkClick}
                    className="rounded-md border border-[#3d4947] bg-[#222a3d] hover:bg-[#2d3449] p-2 flex flex-col items-center justify-center text-center"
                  >
                    <Activity className="h-5 w-5 text-orange-400" />
                    <div className="mt-1 text-[10px] leading-tight text-slate-400">Audit APK_Alerte</div>
                  </Link>
                  <Link
                    href="/superadmin/devices"
                    onClick={handleLinkClick}
                    className={cn(
                      "rounded-md border p-2 flex flex-col items-center justify-center text-center transition-colors",
                      location === '/superadmin/devices'
                        ? "border-emerald-500/70 bg-emerald-950/60"
                        : "border-[#3d4947] bg-[#222a3d] hover:bg-[#2d3449]"
                    )}
                  >
                    <MonitorSmartphone className="h-5 w-5 text-emerald-400" />
                    <div className="mt-1 text-[10px] leading-tight text-slate-300 font-medium">Device</div>
                  </Link>
                  <Link
                    href="/superadmin/ia-especes"
                    onClick={handleLinkClick}
                    className={cn(
                      "rounded-md border p-2 flex flex-col items-center justify-center text-center transition-colors",
                      location === '/superadmin/ia-especes'
                        ? "border-emerald-500/70 bg-emerald-950/60"
                        : "border-[#3d4947] bg-[#222a3d] hover:bg-[#2d3449]"
                    )}
                  >
                    <Sparkles className="h-5 w-5 text-amber-400" />
                    <div className="mt-1 text-[10px] leading-tight text-slate-300 font-medium">Assistant Espèces</div>
                  </Link>
                  <Link
                    href="/superadmin/mises-a-jour"
                    onClick={handleLinkClick}
                    className={cn(
                      "rounded-md border p-2 flex flex-col items-center justify-center text-center transition-colors",
                      location === '/superadmin/mises-a-jour'
                        ? "border-emerald-500/70 bg-emerald-950/60"
                        : "border-[#3d4947] bg-[#222a3d] hover:bg-[#2d3449]"
                    )}
                  >
                    <Rocket className="h-5 w-5 text-sky-400" />
                    <div className="mt-1 text-[10px] leading-tight text-slate-300 font-medium">Mises à jour</div>
                  </Link>
                </div>
              </div>
            )}
            {collapsed && (
              <>
                <Link
                  href="/superadmin/devices"
                  onClick={handleLinkClick}
                  className={location === '/superadmin/devices' ? activeLinkStyle : linkStyle}
                  title="Device"
                >
                  <span className={iconWrapCls}>
                    <MonitorSmartphone className={cn('text-emerald-400', iconSize)} />
                  </span>
                  <span className={labelCls}>Device</span>
                </Link>
                <Link
                  href="/superadmin/ia-especes"
                  onClick={handleLinkClick}
                  className={location === '/superadmin/ia-especes' ? activeLinkStyle : linkStyle}
                  title="Assistant Espèces"
                >
                  <span className={iconWrapCls}>
                    <Sparkles className={cn('text-amber-400', iconSize)} />
                  </span>
                  <span className={labelCls}>Assistant Espèces</span>
                </Link>
                <Link
                  href="/superadmin/mises-a-jour"
                  onClick={handleLinkClick}
                  className={location === '/superadmin/mises-a-jour' ? activeLinkStyle : linkStyle}
                  title="Mises à jour par canal"
                >
                  <span className={iconWrapCls}>
                    <Rocket className={cn('text-sky-400', iconSize)} />
                  </span>
                  <span className={labelCls}>Mises à jour</span>
                </Link>
              </>
            )}
          </>
        )}

        {/* Sections spécifiques aux agents régionaux */}
        {user?.role === 'agent' && user?.type !== 'secteur' && (
          <>
            <Link
              href="/regional"
              onClick={handleLinkClick}
              className={location === '/regional' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/subaccounts"
              onClick={handleLinkClick}
              className={location === '/subaccounts' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AgentIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Agents Secteur</span>
            </Link>

            <Link
              href="/regional-guides"
              onClick={handleLinkClick}
              className={location === '/regional-guides' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <GuidesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Guides de Chasse</span>
            </Link>

            <Link
              href="/amodiataires"
              onClick={handleLinkClick}
              className={location.startsWith('/amodiataire') ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-purple-600', iconSize)} />
              </span>
              <span className={labelCls}>Amodiataires</span>
            </Link>

            <Link
              href="/hunters"
              onClick={handleLinkClick}
              className={location === '/hunters' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntersIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Chasseurs</span>
            </Link>

            <Link
              href="/permit-requests-reception"
              onClick={handleLinkClick}
              className={location === '/permit-requests-reception' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <PermitRequestsIcon className={cn('text-amber-500', iconSize)} />
                {collapsed && pendingRequestsCount > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-[10px] font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex flex-1 items-center justify-between pr-2')}>
                <span>Demandes de Permis</span>
                {!collapsed && pendingRequestsCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-xs font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/permits"
              onClick={handleLinkClick}
              className={location === '/permits' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <PermitsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Permis</span>
            </Link>

            <Link
              href="/taxes"
              onClick={handleLinkClick}
              className={location === '/taxes' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <TaxesIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Taxes d'Abattage</span>
            </Link>

            <Link
              href="/regional-sms"
              onClick={handleLinkClick}
              className={location === '/regional-sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/map"
              onClick={handleLinkClick}
              className={location === '/map' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Carte</span>
            </Link>

            <Link
              href="/regions-zones"
              onClick={handleLinkClick}
              className={location === '/regions-zones' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <RegionsZonesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Zones Région</span>
            </Link>

            <Link
              href="/infractions"
              onClick={handleLinkClick}
              className={location === '/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>

            <Link
              href="/history"
              onClick={handleLinkClick}
              className={location === '/history' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HistoryIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Historique</span>
            </Link>

            <Link
              href="/archives"
              onClick={handleLinkClick}
              className={location === '/archives' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                {location === '/archives' ? (
                  <FolderOpen className={cn('text-emerald-700', iconSize)} />
                ) : (
                  <Folder className={cn('text-emerald-700', iconSize)} />
                )}
              </span>
              <span className={labelCls}>Archives</span>
            </Link>
          </>
        )}

        {/* ═══ Sections spécifiques aux agents secteur (Agent Secteur uniquement, hors sous-secteur/brigade/triage/poste) ═══ */}
        {((user?.role === 'sub-agent' && subType === 'sub-agent') || (user?.role === 'agent' && user?.type === 'secteur')) && (
          <>
            <Link
              href="/sector"
              onClick={handleLinkClick}
              className={location === '/sector' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/sector-agents"
              onClick={handleLinkClick}
              className={location === '/sector-agents' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AgentIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Agents</span>
            </Link>

            <Link
              href="/sector-guides"
              onClick={handleLinkClick}
              className={location === '/sector-guides' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <GuidesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Guides de Chasse</span>
            </Link>

            <Link
              href="/amodiataires"
              onClick={handleLinkClick}
              className={location.startsWith('/amodiataire') ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-purple-600', iconSize)} />
              </span>
              <span className={labelCls}>Amodiataires</span>
            </Link>

            <Link
              href="/sector-hunters"
              onClick={handleLinkClick}
              className={location === '/sector-hunters' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntersIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Chasseurs</span>
            </Link>

            <Link
              href="/sector-requests"
              onClick={handleLinkClick}
              className={location === '/sector-requests' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <PermitRequestsIcon className={cn('text-amber-500', iconSize)} />
                {collapsed && pendingRequestsCount > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-[10px] font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex flex-1 items-center justify-between pr-2')}>
                <span>Demandes</span>
                {!collapsed && pendingRequestsCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-100/80 text-amber-700 border border-amber-200/50 text-xs font-bold">
                    {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/sector-permits"
              onClick={handleLinkClick}
              className={location === '/sector-permits' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <PermitsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Permis</span>
            </Link>

            <Link
              href="/taxes"
              onClick={handleLinkClick}
              className={location === '/taxes' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <TaxesIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Taxes d'Abattage</span>
            </Link>

            <Link
              href="/sector-sms"
              onClick={handleLinkClick}
              className={location === '/sector-sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/map"
              onClick={handleLinkClick}
              className={location === '/map' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Carte</span>
            </Link>

            <Link
              href="/regions-zones"
              onClick={handleLinkClick}
              className={location === '/regions-zones' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <RegionsZonesIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Zones</span>
            </Link>

            <Link
              href="/infractions"
              onClick={handleLinkClick}
              className={location === '/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>

            <Link
              href="/history"
              onClick={handleLinkClick}
              className={location === '/history' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HistoryIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Historique</span>
            </Link>

            <Link
              href="/archives"
              onClick={handleLinkClick}
              className={location === '/archives' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                {location === '/archives' ? (
                  <FolderOpen className={cn('text-emerald-700', iconSize)} />
                ) : (
                  <Folder className={cn('text-emerald-700', iconSize)} />
                )}
              </span>
              <span className={labelCls}>Archives</span>
            </Link>
          </>
        )}

        {/* ═══ Sous-Secteur ═══ */}
        {subType === 'sous-secteur' && (
          <>
            <Link
              href="/sous-secteur"
              onClick={handleLinkClick}
              className={location === '/sous-secteur' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/sous-secteur/sms"
              onClick={handleLinkClick}
              className={location === '/sous-secteur/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/sous-secteur/infractions"
              onClick={handleLinkClick}
              className={location === '/sous-secteur/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>

            <Link
              href="/sous-secteur/carte"
              onClick={handleLinkClick}
              className={location === '/sous-secteur/carte' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Carte</span>
            </Link>

            <Link
              href="/sous-secteur/alertes"
              onClick={handleLinkClick}
              className={location === '/sous-secteur/alertes' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/sous-secteur/statistiques"
              onClick={handleLinkClick}
              className={location === '/sous-secteur/statistiques' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <StatsIcon className={cn('text-teal-600', iconSize)} />
              </span>
              <span className={labelCls}>Statistiques</span>
            </Link>

            <Link
              href="/history"
              onClick={handleLinkClick}
              className={location === '/history' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HistoryIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Historique</span>
            </Link>
          </>
        )}

        {/* ═══ Brigade ═══ */}
        {subType === 'brigade' && (
          <>
            <Link
              href="/brigade"
              onClick={handleLinkClick}
              className={location === '/brigade' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/brigade/sms"
              onClick={handleLinkClick}
              className={location === '/brigade/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/brigade/infractions"
              onClick={handleLinkClick}
              className={location === '/brigade/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>
          </>
        )}

        {/* ═══ Triage ═══ */}
        {subType === 'triage' && (
          <>
            <Link
              href="/triage"
              onClick={handleLinkClick}
              className={location === '/triage' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/triage/sms"
              onClick={handleLinkClick}
              className={location === '/triage/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/triage/infractions"
              onClick={handleLinkClick}
              className={location === '/triage/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>
          </>
        )}

        {/* ═══ Poste de Contrôle ═══ */}
        {subType === 'poste-control' && (
          <>
            <Link
              href="/poste-control"
              onClick={handleLinkClick}
              className={location === '/poste-control' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/poste-control/sms"
              onClick={handleLinkClick}
              className={location === '/poste-control/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/poste-control/infractions"
              onClick={handleLinkClick}
              className={location === '/poste-control/infractions' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <InfractionsIcon className={cn('text-red-600', iconSize)} />
              </span>
              <span className={labelCls}>Infractions</span>
            </Link>
          </>
        )}

        {/* Agent avec rôle métier par défaut : Profil, Alertes, Messages uniquement */}
        {(user as any)?.isDefaultRole && !isUserSuperAdmin(user) && !['admin', 'agent', 'sub-agent', 'hunter', 'hunting-guide'].includes(user?.role || "") && (
          <>
            <Link
              href="/default-home"
              onClick={handleLinkClick}
              className={location === '/default-home' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-amber-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Mes Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/profile"
              onClick={handleLinkClick}
              className={location === '/profile' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Mon Profil</span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>
          </>
        )}

        {/* Superviseur : Alertes, Messages, Carte */}
        {(user as any)?.isSupervisorRole && !isUserSuperAdmin(user) && !(user as any)?.isDefaultRole && !['admin', 'agent', 'sub-agent', 'hunter', 'hunting-guide'].includes(user?.role || "") && (
          <>
            <Link
              href="/supervisor"
              onClick={handleLinkClick}
              className={location === '/supervisor' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Espace Superviseur</span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-gray-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/map"
              onClick={handleLinkClick}
              className={location === '/map' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <MapIcon className={cn('text-green-600', iconSize)} />
              </span>
              <span className={labelCls}>Carte</span>
            </Link>
          </>
        )}

        {/* Sections spécifiques aux chasseurs */}
        {user?.role === 'hunter' && (
          <>
            <Link
              href="/hunter"
              onClick={handleLinkClick}
              className={location === '/hunter' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <DashboardIcon className={cn('text-amber-500', iconSize)} />
              </span>
              <span className={labelCls}>Espace Chasseur</span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-amber-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            {hasActivePermits ? (
              <Link
                href="/hunting-reports"
                onClick={handleLinkClick}
                className={location === '/hunting-reports' ? activeLinkStyle : linkStyle}
              >
                <span className={iconWrapCls}>
                  <HuntingReportsIcon className={cn('text-gray-600', iconSize)} />
                </span>
                <span className={labelCls}>Rapports de Chasse</span>
              </Link>
            ) : (
              <div className={cn(
                "flex items-center px-3 py-2 text-gray-400 cursor-not-allowed opacity-50",
                collapsed ? 'justify-center px-2 overflow-hidden whitespace-nowrap text-[0]' : ''
              )}>
                <span className={iconWrapCls}>
                  <HuntingReportsIcon className={cn('text-gray-400', iconSize)} />
                </span>
                <span className={labelCls}>Rapports de Chasse</span>
              </div>
            )}

            <Link
              href="/hunting-activities"
              onClick={handleLinkClick}
              className={location === '/hunting-activities' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntingActivitiesIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Activités de Chasse</span>
            </Link>

            {!guideAutoApproveImmediate && (hasActiveGuideAssociation ? (
              <Link
                href="/hunting-declarations"
                onClick={handleLinkClick}
                className={location === '/hunting-declarations' ? activeLinkStyle : linkStyle}
              >
                <span className={iconWrapCls}>
                  <GuideDeclarationsIcon className={cn('text-gray-600', iconSize)} />
                </span>
                <span className={labelCls}>Déclarations Guide</span>
              </Link>
            ) : (
              <div className={cn(
                "flex items-center px-3 py-2 text-gray-400 cursor-not-allowed opacity-50",
                collapsed ? 'justify-center px-2 overflow-hidden whitespace-nowrap text-[0]' : ''
              )} title="Aucune association avec un guide de chasse">
                <span className={iconWrapCls}>
                  <GuideDeclarationsIcon className={cn('text-gray-400', iconSize)} />
                </span>
                <span className={labelCls}>Déclarations Guide</span>
              </div>
            ))}


            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Alertes</span>
            </Link>
          </>
        )}

        {/* Sections spécifiques aux guides de chasse */}
        {user?.role === 'hunting-guide' && (
          <>
            <Link
              href="/profile"
              onClick={handleLinkClick}
              className={location === '/profile' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Mon Profil</span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-blue-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/guide"
              onClick={handleLinkClick}
              className={location === '/guide' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HomeIcon className={cn('text-yellow-600', iconSize)} />
              </span>
              <span className={labelCls}>Tableau de Bord</span>
            </Link>

            <Link
              href="/guides/associate-hunters"
              onClick={handleLinkClick}
              className={location === '/guides/associate-hunters' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <GuidesIcon className={cn('text-yellow-600', iconSize)} />
              </span>
              <span className={labelCls}>Associer Chasseurs</span>
            </Link>

            <Link
              href="/hunting-reports"
              onClick={handleLinkClick}
              className={location === '/hunting-reports' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntingReportsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Rapports de Chasse</span>
            </Link>

            <Link
              href="/hunting-activities"
              onClick={handleLinkClick}
              className={location === '/hunting-activities' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HuntingActivitiesIcon className={cn('text-yellow-600', iconSize)} />
              </span>
              <span className={labelCls}>Activités de Chasse</span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <AlertsIcon className={cn('text-gray-600', iconSize)} />
              </span>
              <span className={labelCls}>Alertes</span>
            </Link>
          </>
        )}

        {/* Sections spécifiques aux amodiataires */}
        {user?.role === 'amodiataire' && (
          <>
            <Link
              href="/amodiataire"
              onClick={handleLinkClick}
              className={location.startsWith('/amodiataire') ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <HomeIcon className={cn('text-emerald-600', iconSize)} />
              </span>
              <span className={labelCls}>Mon Espace Amodiataire</span>
            </Link>

            <Link
              href="/sms"
              onClick={handleLinkClick}
              className={location === '/sms' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <MessagingIcon className={cn('text-blue-600', iconSize)} />
                {collapsed && unreadMsg > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Messagerie
                {!collapsed && unreadMsg > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-blue-100/80 text-blue-700 border border-blue-200/50 text-xs font-semibold">
                    {unreadMsgDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/alerts"
              onClick={handleLinkClick}
              className={location === '/alerts' ? activeLinkStyle : linkStyle}
            >
              <span className={cn(iconWrapCls, collapsed && 'relative')}>
                <AlertsIcon className={cn('text-amber-600', iconSize)} />
                {collapsed && unread > 0 && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
              <span className={cn(labelCls, 'flex items-center gap-2')}>
                Alertes
                {!collapsed && unread > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-5 px-1 rounded-full bg-red-100/80 text-red-700 border border-red-200/50 text-xs font-semibold">
                    {unreadDisplay}
                  </span>
                )}
              </span>
            </Link>

            <Link
              href="/profile"
              onClick={handleLinkClick}
              className={location === '/profile' ? activeLinkStyle : linkStyle}
            >
              <span className={iconWrapCls}>
                <UserProfileIcon className={cn('text-blue-600', iconSize)} />
              </span>
              <span className={labelCls}>Mon Profil</span>
            </Link>
          </>
        )}

        {/* Volet dynamique Permis CITES : visible uniquement si l'agent est habilité au domaine CITES ET autorisé dans Menus & Visibilité des pages */}
        {canShowCitesSidebarLink && (
          <Link
            href="/cites"
            onClick={handleLinkClick}
            className={location === '/cites' ? activeLinkStyle : linkStyle}
          >
            <span className={iconWrapCls}>
              <Globe className={cn('text-teal-600', iconSize)} />
            </span>
            <span className={labelCls}>Permis CITES</span>
          </Link>
        )}
        </div>

        {/* Raccourci Apparence (contrôlable par le Super-Admin via Menus & Visibilité des pages) + Thème (SuperAdmin) */}
        {(canShowAppearanceButton || isSuperAdminNav) && (
          <div className={cn(
            "shrink-0 border-t px-2 py-2 space-y-1",
            isSuperAdminNav ? 'border-[#3d4947]' : 'border-gray-200'
          )}>
            {canShowAppearanceButton && (
              <button
                type="button"
                disabled={isAppearanceLocked}
                onClick={() => {
                  if (isAppearanceLocked) return;
                  handleLinkClick();
                  openAppearancePanel();
                }}
                title={isAppearanceLocked ? "Verrouillé" : "Apparence et affichage"}
                className={cn(
                  "w-full flex items-center rounded-lg transition-colors whitespace-nowrap",
                  collapsed ? "justify-center px-2 py-2" : "gap-3 px-3 py-2 text-sm font-medium",
                  isAppearanceLocked
                    ? "opacity-50 cursor-not-allowed text-gray-500"
                    : isSuperAdminNav
                      ? "text-slate-300 hover:bg-teal-900/30 hover:text-teal-300"
                      : "text-gray-700 hover:bg-gray-100 hover:text-gray-900"
                )}
              >
                <SlidersHorizontal className="h-5 w-5 shrink-0 text-emerald-600" />
                {!collapsed && <span className="truncate">Apparence</span>}
                {!collapsed && isAppearanceLocked && <Lock className="w-3.5 h-3.5 shrink-0 ml-auto opacity-80" />}
              </button>
            )}
            {isSuperAdminNav && (
              <Link
                href="/superadmin/theme"
                onClick={handleLinkClick}
                title="Thème"
                className={cn(
                  "w-full flex items-center rounded-lg transition-colors whitespace-nowrap",
                  collapsed ? "justify-center px-2 py-2" : "gap-3 px-3 py-2 text-sm font-medium",
                  location === '/superadmin/theme'
                    ? "bg-teal-900/40 text-teal-300"
                    : "text-slate-300 hover:bg-teal-900/30 hover:text-teal-300"
                )}
              >
                <ThemeIcon className="h-5 w-5 shrink-0 text-slate-400" />
                {!collapsed && <span className="truncate">Thème</span>}
              </Link>
            )}
          </div>
        )}

        {/* Bloc branding SCODI collé en bas */}
        <div className={cn(
          "mt-auto shrink-0 border-t px-3 py-3",
          isSuperAdminNav ? 'border-[#3d4947]' : 'border-gray-200',
          collapsed ? 'px-2' : ''
        )}>
          <div className={cn(
            "flex items-center gap-2.5",
            collapsed ? 'flex-col justify-center' : ''
          )}>
            <div className={cn(
              "shrink-0 rounded-full overflow-hidden shadow-sm",
              collapsed ? 'w-10 h-10' : 'w-12 h-12'
            )}>
              <img
                src="/scodi-logo-badge.webp"
                alt="Logo SCODI"
                decoding="async"
                className="w-full h-full object-cover scale-[1.48]"
              />
            </div>
            <div className={cn(
              "overflow-hidden whitespace-nowrap",
              collapsed ? 'hidden' : ''
            )}>
              <div className={cn("text-sm font-bold leading-tight tracking-wide", isSuperAdminNav ? 'text-slate-200' : 'text-gray-800')}>SCODI</div>
              <div className={cn("text-[10px] leading-tight", isSuperAdminNav ? 'text-slate-400' : 'text-gray-400')}>v1.0</div>
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
