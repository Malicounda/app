import PageLoader from "@/components/ui/PageLoader";
import { SplashScreen } from "@/components/ui/SplashScreen";
import { useAuth } from "@/contexts/AuthContext";
import { useStats } from "@/lib/hooks/useStats";
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import { SLOW_POLLING_FALLBACK_MS, useSocketConnected } from "@/hooks/use-notifications";
import '@/styles/darkSuperAdmin.css';
import '@/styles/pageFrame.css';
import '@/styles/superAdminTheme.css';
import { getHomePage, isSectorSubRole } from "@/utils/navigation";
import { getLoginRoute } from "@/utils/getLoginRoute";
import { Suspense, useEffect, useRef, useState } from "react";
import { MdDescription, MdGroup, MdNotificationImportant, MdReceipt, MdMessage } from 'react-icons/md';
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Bell, MessageSquare, Map, User, LogOut, Home, CreditCard, FolderOpen, Users, ClipboardList, FilePlus2, Plus, FileCheck2, RefreshCw, Lock } from "lucide-react";
import Header from "./Header";
import Sidebar from "./Sidebar";
import AmodiataireNavBar from "./AmodiataireNavBar";
import UpdateRecommendedBanner from "./UpdateRecommendedBanner";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { useAppearanceStore } from "@/stores/useAppearanceStore";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { useDomainBranding } from "@/lib/domainIcons";

interface MainLayoutProps {
  children: React.ReactNode;
  hideMinistryHeader?: boolean;
}

export default function MainLayout({ children, hideMinistryHeader = false }: MainLayoutProps) {
  const { stats } = useStats();
  const [location, setLocation] = useLocation();
  const { user, isAuthenticated, logout, authInitialized, serverUnavailable } = useAuth();
  const { isMenuPageVisible, isMenuPageLocked } = useNavMenuPolicy();
  const isHunterOrGuideEarly = user?.role === 'hunter' || user?.role === 'hunting-guide';
  const branding = useDomainBranding(isHunterOrGuideEarly ? "CHASSE" : "ALERTE");
  const queryClient = useQueryClient();
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const handleChasseManualRefresh = async () => {
    if (isManualRefreshing) return;
    setIsManualRefreshing(true);
    try {
      window.dispatchEvent(new CustomEvent('scodi:manual-refresh'));
      await queryClient.invalidateQueries();
    } finally {
      window.setTimeout(() => setIsManualRefreshing(false), 650);
    }
  };
  const socketConnected = useSocketConnected();
  const { data: unreadData } = useUnreadNotificationsCount();
  const unread = unreadData?.count ?? 0;

  const { data: unreadMsgCount } = useQuery({
    queryKey: ["messages-unread-count-main"],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch(`/api/messages/unread-count`);
        if (!res.ok) return { total: 0 };
        return await res.json();
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  return { total: 0  }; }
    },
    enabled: !!user,
    refetchInterval: !!user && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });
  const unreadMsg = unreadMsgCount?.total ?? 0;

  const { data: profileCompletion } = useQuery({
    queryKey: ['/api/hunters/me/completion-status'],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch('/api/hunters/me/completion-status');
        if (!res.ok) return { isComplete: false };
        return await res.json();
      } catch (e) {
        return { isComplete: false };
      }
    },
    enabled: user?.role === 'hunter',
  });

  const isProfileComplete = profileCompletion?.isComplete ?? true;

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;
  const isChasseApkRuntime = typeof navigator !== 'undefined' && navigator.userAgent.includes('ChasseAPK');
  const isHunterOrGuide = user?.role === 'hunter' || user?.role === 'hunting-guide';
  const isPilotagePage = location === '/pilotage' || location.endsWith('/pilotage');
  const isAlerteAgent =
    typeof window !== 'undefined' &&
    (localStorage.getItem('domain') || '').trim().toUpperCase() === 'ALERTE' &&
    !isHunterOrGuide;
  const chromeless = (isAlerteAgent || isHunterOrGuide) && !isSuperAdmin && !isPilotagePage;
  const hidePilotageChrome = isPilotagePage && !isSuperAdmin;
  const hideAmodiataireChrome = user?.role === 'amodiataire' && !isSuperAdmin;
  const hideSidebarAndNav = chromeless || hidePilotageChrome || hideAmodiataireChrome;

  const normalizedRole = (user?.role || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\s]+/g, '-');

  // Le thème est géré par GlobalThemeLoader dans App.tsx

  // Utilisation de la fonction getHomePage centralisée depuis utils/navigation

  const isChromelessViewportLocked =
    chromeless &&
    Boolean(location) &&
    (location.includes('sms') ||
      location === '/alerts' ||
      location === '/profile' ||
      location === '/guide' ||
      location.startsWith('/guide/') ||
      location === '/hunter' ||
      location.startsWith('/hunter/') ||
      location === '/hunting-activities' ||
      location === '/hunting-reports' ||
      location === '/guides/associate-hunters');
  const isCarnetViewportLocked =
    chromeless &&
    (location === '/hunting-activities' ||
      location === '/hunting-reports' ||
      location === '/guides/associate-hunters');

  // Gestion de la redirection unifiée
  useEffect(() => {
    // Si l'utilisateur n'est pas authentifié et n'est pas sur la page login cible, redirection immédiate
    if (!isAuthenticated) {
      const loginTarget = getLoginRoute();
      if (location !== loginTarget) {
        setLocation(loginTarget, { replace: true });
      }
      return;
    }

    // L'APK Chasse est strictement réservé aux chasseurs et guides de chasse (pas aux amodiataires)
    if (isChasseApkRuntime && user?.role === 'amodiataire') {
      logout();
      return;
    }

    // Si l'utilisateur est sur la page login ou racine mais qu'il est déjà authentifié
    if (isAuthenticated && (location === '/login' || location === '/')) {
      setLocation(getHomePage(user?.role, user?.type, (user as any)?.isSuperAdmin, !!(user as any)?.isDefaultRole, !!(user as any)?.isSupervisorRole, user));
      return;
    }

    // Fermer automatiquement la sidebar sur mobile lors du changement de page
    if (window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }
    // Toujours garantir que body n'est pas verrouillé en position fixed
    document.body.style.overflow = '';
    document.body.style.position = '';
    document.body.style.width = '';
  }, [isAuthenticated, location, user, chromeless]);

  // État pour gérer la visibilité du menu latéral sur mobile
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  // Remonter en haut de la zone de contenu uniquement lors d'un changement de page
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [location]);
  // Track when SMS chat is open to hide bottom nav (input field overlap)
  const [smsChatOpen, setSmsChatOpen] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => setSmsChatOpen((e as CustomEvent).detail ?? false);
    window.addEventListener('sms:chat-state', handler);
    return () => {
      window.removeEventListener('sms:chat-state', handler);
    };
  }, []);
  // État pour sidebar rétractée (rail à icônes 64px) synchronisé avec le store Zustand d'apparence
  // + rétractation automatique sous 1100px (PC portables 13" / fenêtres redimensionnées)
  const isSidebarCollapsed = useAppearanceStore((s) => s.prefs.sidebarCollapsed);
  const updateAppearancePrefs = useAppearanceStore((s) => s.updatePrefs);
  const [isSidebarHovered, setIsSidebarHovered] = useState<boolean>(false);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1100
  );
  const [compactManualOverride, setCompactManualOverride] = useState<boolean | null>(null);

  useEffect(() => {
    let resizeTimer: number | null = null;
    const onResize = () => {
      document.body.classList.add('is-resizing');
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        document.body.classList.remove('is-resizing');
        resizeTimer = null;
      }, 150);

      const compact = window.innerWidth >= 768 && window.innerWidth < 1100;
      setIsCompactViewport((prev) => {
        if (prev !== compact) setCompactManualOverride(null);
        return compact;
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      document.body.classList.remove('is-resizing');
    };
  }, []);

  // Fermer le tiroir latéral mobile à la touche Échap
  useEffect(() => {
    if (!isSidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSidebarOpen]);

  const effectiveCollapsedBase = isCompactViewport
    ? (compactManualOverride !== null ? compactManualOverride : true)
    : isSidebarCollapsed;
  const isEffectiveSidebarCollapsed = effectiveCollapsedBase && !isSidebarHovered;

  // Fonction pour gérer le toggle du sidebar (sans verrouiller body en position:fixed)
  const toggleSidebar = () => {
    setIsSidebarOpen(prev => !prev);
  };

  // Écouter les événements personnalisés d'ouverture/fermeture de la sidebar depuis le header
  useEffect(() => {
    const handleToggleSidebar = () => {
      setIsSidebarOpen(prev => !prev);
    };

    const handleToggleSidebarCollapse = () => {
      setIsSidebarHovered(false);
      if (window.innerWidth >= 768 && window.innerWidth < 1100) {
        setCompactManualOverride((prev) => !(prev !== null ? prev : true));
        return;
      }
      const current = useAppearanceStore.getState().prefs.sidebarCollapsed;
      updateAppearancePrefs({ sidebarCollapsed: !current });
    };

    window.addEventListener('toggle-sidebar', handleToggleSidebar);
    window.addEventListener('toggle-sidebar-collapse', handleToggleSidebarCollapse);

    // Nettoyage
    return () => {
      window.removeEventListener('toggle-sidebar', handleToggleSidebar);
      window.removeEventListener('toggle-sidebar-collapse', handleToggleSidebarCollapse);
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.width = '';
    };
  }, []);

  // Ajuster la hauteur du header dynamiquement
  const headerHeight = '60px'; // fallback
  const navHeight = '0px';
  const totalTopSpace = `calc(${headerHeight} + ${navHeight})`;

  // Expose fixed top offset as CSS variables for pages & chromeless mobile headers (zero overlap on any device/font-scale)
  useEffect(() => {
    const compute = () => {
      const headerEl = document.getElementById('app-header');
      const rectHeight = headerEl ? Math.ceil(headerEl.getBoundingClientRect().height) : 0;
      const measured = Math.max(rectHeight, headerEl?.offsetHeight || 0);
      const h = measured > 0 ? `${measured}px` : headerHeight;
      const fixedTop = hideMinistryHeader ? navHeight : h;
      document.documentElement.style.setProperty('--fixed-top', fixedTop);
      if (chromeless && measured > 0) {
        document.documentElement.style.setProperty('--scodi-chromeless-header-h', `${measured}px`);
      }
    };
    compute();
    const rafId = requestAnimationFrame(compute);
    const tId = window.setTimeout(compute, 150);
    const headerEl = document.getElementById('app-header');
    let ro: ResizeObserver | null = null;
    if (headerEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => compute());
      ro.observe(headerEl);
    }
    window.addEventListener('resize', compute);
    window.addEventListener('orientationchange', compute);
    if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
      (document as any).fonts.ready.then(() => compute()).catch(() => {});
    }
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(tId);
      window.removeEventListener('resize', compute);
      window.removeEventListener('orientationchange', compute);
      ro?.disconnect();
    };
  }, [hideMinistryHeader, navHeight, chromeless, user?.role]);

  // Expose sidebar width as a CSS variable for pages needing layout offsets (e.g., MapPage)
  useEffect(() => {
    const width = hideSidebarAndNav ? '0px' : (effectiveCollapsedBase ? '4rem' : '15rem'); // 0px, 64px or 240px
    document.documentElement.style.setProperty('--sidebar-width', width);
    return () => {
      document.documentElement.style.removeProperty('--sidebar-width');
    };
  }, [effectiveCollapsedBase, hideSidebarAndNav]);

  // Scroll containment is now handled by the layout structure:
  // - Root div: h-screen overflow-hidden (prevents body scroll)
  // - Right column: overflow-hidden (constrains content)
  // - <main>: flex-1 overflow-y-auto (the only scrollable element)
  // No wheel handler needed anymore.

  const showRestrictedAccess = false;

  const restrictedContent = (
    <div className="w-full min-h-[75vh] flex flex-col items-center justify-center px-4 bg-[#f8fafc]">
      <div className="text-center max-w-sm">
        <h3 className="text-xl font-bold text-slate-800 tracking-tight">Accès restreint</h3>
        <p className="text-sm text-slate-500 mt-2 leading-relaxed">
          Votre rôle n'est pas autorisé à accéder aux alertes. Veuillez contacter un administrateur ou vous déconnecter.
        </p>
      </div>
    </div>
  );

  if (!isAuthenticated) return <SplashScreen message="Déconnexion en cours..." />;

  return (
    <div className="w-full overflow-hidden flex flex-col bg-[#f4f6f9]" style={{ height: '100dvh' }}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:px-3 focus:py-2 focus:rounded-md focus:bg-emerald-700 focus:text-white focus:text-sm focus:font-medium focus:shadow-lg"
      >
        Aller au contenu principal
      </a>
      {/* Header (masqué pour l'amodiataire et le pilotage territorial qui disposent de leur propre entête vert unifié) */}
      {!hideMinistryHeader && !chromeless && !hideAmodiataireChrome && !hidePilotageChrome && (
        <Header
          hideMenuToggle={hideSidebarAndNav}
          isPilotage={isPilotagePage}
          showShortcuts={!hideSidebarAndNav && !isSuperAdmin && !location?.startsWith('/map') && !location?.startsWith('/archives')}
        />
      )}

      {/* Entête verte plein écran pour les agents Alerte et Chasseurs/Guides */}
      {chromeless && (
        <nav 
          id="app-header"
          className="fixed top-0 left-0 right-0 flex items-center justify-between px-4 bg-green-900 text-white z-[100]"
          style={{
            paddingTop: 'calc(var(--app-safe-top, env(safe-area-inset-top, 0px)) + 6px)',
            paddingBottom: '6px',
            minHeight: 'calc(52px + var(--app-safe-top, env(safe-area-inset-top, 0px)))',
          }}
        >
          {/* Gauche : Drapeau + descriptions */}
          <div className="flex items-center gap-2 min-w-0 shrink">
            <img src={branding.headerFlagUrl} alt={branding.republicTitle} width="28" height="19" className="w-7 h-[19px] object-cover rounded-[2px] shrink-0" draggable={false} />
            <div className="leading-tight min-w-0">
              <p className="text-[9px] sm:text-[11px] font-semibold uppercase truncate">{branding.republicTitle}</p>
              <p className="text-[7px] sm:text-[9px] text-green-200 uppercase truncate hidden sm:block">{branding.institutionSubtitle}</p>
              <p className="text-[8px] sm:text-[10px] text-green-300 uppercase truncate">
                {branding.headerSubtitle}
              </p>
            </div>
          </div>

          {/* Droite : Actualiser (Chasseur et Guide) ou Déconnexion (Alerte) */}
          <div className="flex items-center ml-auto pl-4 shrink-0">
            {isHunterOrGuide ? (
              <button
                type="button"
                onClick={() => {
                  void handleChasseManualRefresh();
                }}
                disabled={isManualRefreshing}
                aria-label="Actualiser les données"
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 backdrop-blur-sm active:scale-95 transition-all text-white shadow-sm whitespace-nowrap shrink-0 disabled:opacity-80"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isManualRefreshing ? 'animate-spin' : ''}`} />
                <span className="text-[10px] sm:text-xs font-semibold tracking-wide">Actualiser</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => logout()}
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/90 hover:bg-red-600 active:scale-95 transition-all text-white shadow-sm whitespace-nowrap shrink-0"
              >
                <LogOut className="h-4 w-4" />
                <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wide">Déconnexion</span>
              </button>
            )}
          </div>
        </nav>
      )}

      {/* Spacer to compensate for fixed header with page title */}
      {!hideMinistryHeader && !chromeless && !hideAmodiataireChrome && !hidePilotageChrome && (
        <div style={{ height: 'var(--fixed-top)' }} className="shrink-0 flex items-center justify-center">
          {location === "/sector" && (
            <h2 className="text-responsive-2xl font-bold tracking-tight mt-3 text-green-800">Tableau de bord Agent Secteur</h2>
          )}
          {location === "/sous-secteur" && (
            <h2 className="text-responsive-2xl font-bold tracking-tight mt-3 text-teal-800">Espace Sous-Secteur</h2>
          )}
          {location === "/brigade" && (
            <h2 className="text-responsive-2xl font-bold tracking-tight mt-3 text-orange-800">Espace Brigade</h2>
          )}
          {location === "/triage" && (
            <h2 className="text-responsive-2xl font-bold tracking-tight mt-3 text-indigo-800">Espace Triage</h2>
          )}
          {location === "/poste-control" && (
            <h2 className="text-responsive-2xl font-bold tracking-tight mt-3 text-cyan-800">Espace Poste de Contrôle</h2>
          )}
        </div>
      )}


      {/* Navigation mobile supprimée conformément à la demande */}



      {/* Main Content */}
      <div
        className={hideSidebarAndNav ? "flex flex-1 min-h-0 overflow-hidden" : "flex flex-1 min-h-0 overflow-hidden md:grid md:grid-cols-[auto,1fr]"}
        style={{ 
          ...(!chromeless && !hideAmodiataireChrome && !hidePilotageChrome ? { height: 'calc(100dvh - var(--fixed-top, 56px))' } : { height: '100dvh' }),
          paddingTop: chromeless && (location !== '/sms' || isHunterOrGuide) ? 'calc(52px + var(--app-safe-top, env(safe-area-inset-top, 0px)))' : undefined
        }}
      >
        {/* Sidebar desktop: FIXED (240px étendue / 64px mini-rail sous 1100px ou rétractée) */}
        {!hideSidebarAndNav && (
        <aside
          onMouseEnter={() => {
            if (effectiveCollapsedBase) setIsSidebarHovered(true);
          }}
          onMouseLeave={() => {
            if (isSidebarHovered) setIsSidebarHovered(false);
          }}
          className={`sidebar-desktop hidden md:block fixed left-0 ${isSuperAdmin ? 'bg-[#16212c]' : 'bg-white'} ${effectiveCollapsedBase && isSidebarHovered ? 'shadow-xl' : ''} z-[90] ${isEffectiveSidebarCollapsed ? 'w-16' : 'w-60'} border-r ${isSuperAdmin ? 'border-slate-800/90' : 'border-slate-200/90'} transition-all duration-200 ease-in-out`}
          style={{
            top: 'var(--fixed-top, 48px)',
            height: 'calc(100dvh - var(--fixed-top, 48px))',
            display: 'flex',
            willChange: 'width',
            transform: 'translateZ(0)', // Force GPU acceleration
            backfaceVisibility: 'hidden' // Prevent flickering
          }}
        >
          <Sidebar collapsed={isEffectiveSidebarCollapsed} />
        </aside>
        )}
        {/* Espaceur (colonne fantôme) pour réserver l'espace de la sidebar fixe - MASQUÉ SUR MOBILE ET SUR /pilotage */}
        {!hideSidebarAndNav && (
          <div className={`sidebar-desktop hidden md:block ${effectiveCollapsedBase ? 'w-16' : 'w-60'} transition-all duration-200 ease-in-out shrink-0`} style={{ willChange: 'width' }} />
        )}

        {/* Sidebar mobile avec animation améliorée */}
        {!hideSidebarAndNav && (
        <div
          className={`fixed left-0 ${isSuperAdmin ? 'bg-[#16212c]' : 'bg-white'} shadow-xl z-[200] w-64 md:hidden overflow-hidden
            ${isSidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
            transition-transform duration-300 ease-in-out border-r ${isSuperAdmin ? 'border-slate-800/90' : 'border-slate-200/90'}`}
          style={{
            top: 'var(--fixed-top, 60px)',
            bottom: 0,
            height: 'auto',
            paddingBottom: 'var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))',
            paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
          }}
          onClick={(e) => e.stopPropagation()} // Empêcher la fermeture lors d'un clic à l'intérieur
        >
          <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} collapsed={false} />
        </div>
        )}

        {/* Overlay sombre avec animation pour le menu mobile */}
        {!hideSidebarAndNav && (
        <div
          className={`fixed left-0 right-0 bg-black z-[199] md:hidden transition-opacity duration-300 ${isSidebarOpen ? 'opacity-50' : 'opacity-0 pointer-events-none'}`}
          style={{
            top: 'var(--fixed-top, 60px)',
            bottom: 0,
            transition: 'opacity 0.3s ease-in-out',
            willChange: 'opacity',
            backdropFilter: 'blur(2px)'
          }}
          onClick={() => setIsSidebarOpen(false)}
          aria-hidden={!isSidebarOpen}
        />
        )}

        {/* Colonne droite (desktop): sticky nav + main */}
        <div className="min-w-0 min-h-0 w-full flex-1 flex flex-col overflow-hidden">
          {/* Barre fine unifiée dédiée à l'espace Amodiataire (Desktop haut + Mobile bas) */}
          {hideAmodiataireChrome && <AmodiataireNavBar smsChatOpen={smsChatOpen} />}

          {/* Bandeau non bloquant de mise à jour recommandée (X-Update-Recommended sur APK / Desktop) */}
          <UpdateRecommendedBanner />

          {/* Main Section - responsive */}
          {(() => {
            const normalizedPath = (location || '').replace(/\/+$/, '');
            const isFullHeightTableRoute =
              !chromeless &&
              !hideAmodiataireChrome &&
              !hidePilotageChrome &&
              (
                normalizedPath === '/hunters' ||
                normalizedPath === '/sector-hunters' ||
                normalizedPath === '/permits' ||
                normalizedPath === '/sector-permits' ||
                normalizedPath === '/permit-requests' ||
                normalizedPath === '/permit-requests-reception' ||
                normalizedPath === '/sector-requests' ||
                normalizedPath === '/taxes' ||
                normalizedPath === '/guides' ||
                normalizedPath === '/regional-guides' ||
                normalizedPath === '/sector-guides' ||
                normalizedPath === '/amodiataires' ||
                normalizedPath === '/agents' ||
                normalizedPath === '/subaccounts' ||
                normalizedPath === '/sector-agents' ||
                normalizedPath === '/accounts' ||
                normalizedPath === '/archives' ||
                normalizedPath === '/statistics' ||
                normalizedPath === '/sous-secteur/statistiques' ||
                normalizedPath === '/history' ||
                normalizedPath === '/admin/history' ||
                normalizedPath === '/changeprofil' ||
                normalizedPath === '/superadmin/agents' ||
                normalizedPath === '/superadmin/affectations' ||
                normalizedPath === '/superadmin/roles-metier' ||
                normalizedPath === '/superadmin/apk-history' ||
                normalizedPath === '/superadmin/devices' ||
                normalizedPath === '/superadmin/ia-especes' ||
                normalizedPath === '/superadmin/theme'
              );
            return (
          <main
            id="main-content"
            tabIndex={-1}
            ref={mainScrollRef}
            className={[
              "main-content flex-1 min-h-0 overflow-x-hidden transition-colors duration-200",
              isChromelessViewportLocked || hideAmodiataireChrome || hidePilotageChrome || location === '/especes-fauniques'
                ? "overflow-hidden flex flex-col"
                : isFullHeightTableRoute
                  ? "overflow-y-auto main-content-fullheight"
                  : "overflow-y-auto",
              hideAmodiataireChrome && !smsChatOpen
                ? "pb-14 sm:pb-0"
                : "",
              location && location.startsWith('/map')
                ? "bg-transparent"
                : chromeless ? "bg-[#f8fafc]" : "bg-[#f4f6f9]",
            ].join(' ')}
            style={{
              scrollbarGutter: (isChromelessViewportLocked || hideAmodiataireChrome || hidePilotageChrome || location === '/especes-fauniques' || isFullHeightTableRoute) ? undefined : 'stable',
              WebkitOverflowScrolling: 'touch',
              overscrollBehaviorY: 'contain',
              touchAction: 'pan-x pan-y',
              ...(!chromeless && !hideAmodiataireChrome && !location?.startsWith('/map')
                ? {
                    paddingBottom: 'var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))',
                    paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
                    paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
                  }
                : {}),
            }}
          >
            {/* Contenu principal */}
            {location && location.startsWith('/map') ? (
              <div className={hideAmodiataireChrome ? "w-full h-full flex-1 min-h-0 relative overflow-hidden" : "container-responsive"}>
                <Suspense fallback={<PageLoader />}>
                  {showRestrictedAccess ? restrictedContent : children}
                </Suspense>
              </div>
            ) : hideAmodiataireChrome && location === '/sms' ? (
              <div className="w-full h-full flex-1 min-h-0 relative overflow-hidden">
                <Suspense fallback={<PageLoader />}>
                  {children}
                </Suspense>
              </div>
            ) : chromeless ? (
              <div 
                className={`w-full ${
                  isChromelessViewportLocked
                    ? 'h-full overflow-hidden flex flex-col'
                    : 'min-h-full'
                }`}
                style={{
                  ...(chromeless &&
                  location !== '/sms' &&
                  location !== '/alerts' &&
                  location !== '/profile' &&
                  !isCarnetViewportLocked
                    ? { paddingTop: '1.5rem' }
                    : {}),
                  ...(isChromelessViewportLocked
                    ? isCarnetViewportLocked && !smsChatOpen
                      ? { paddingBottom: 'calc(4rem + var(--app-safe-bottom, 0px))' }
                      : {}
                    : location !== '/sms' && location !== '/alerts'
                      ? { paddingBottom: 'calc(5rem + var(--app-safe-bottom, 0px))' }
                      : {}),
                }}
              >
                <Suspense fallback={<PageLoader />}>
                  {showRestrictedAccess ? restrictedContent : children}
                </Suspense>
              </div>
            ) : hideAmodiataireChrome ? (
              <div className="w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden px-3 sm:px-5 lg:px-6 py-3">
                <Suspense fallback={<PageLoader />}>
                  {children}
                </Suspense>
              </div>
            ) : hidePilotageChrome ? (
              <div className="w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden">
                <Suspense fallback={<PageLoader />}>
                  {children}
                </Suspense>
              </div>
            ) : location === '/especes-fauniques' ? (
              <div className="w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden">
                <Suspense fallback={<PageLoader />}>
                  {children}
                </Suspense>
              </div>
            ) : (
              <div className={isFullHeightTableRoute ? "page-frame-container page-frame-fullheight" : "page-frame-container"}>
                <div className={isPilotagePage ? "page-frame-inner page-frame-wide" : "page-frame-inner"}>
                  <Suspense fallback={<PageLoader />}>
                    {children}
                  </Suspense>
                </div>
              </div>
            )}
          </main>
            );
          })()}
        </div>
      </div>

      {/* Navigation basse unifiée pour agents Alerte (style natif mobile harmonisé e-CITES) */}
      {chromeless && !isHunterOrGuide && !smsChatOpen && (
        <nav
          aria-label="Navigation principale Alerte"
          className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_rgba(15,23,42,0.07)] flex items-center justify-center px-2 z-[250]"
          style={{
            paddingBottom: 'max(0.35rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
            paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
            paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
          }}
        >
          <div className="w-full max-w-xl h-16 flex items-center justify-around">
            <button
              type="button"
              onClick={() => setLocation((user as any)?.isSupervisorRole ? "/supervisor" : "/default-home")}
              className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 active:scale-95 transition-all"
            >
              <span className={`px-3 py-1 rounded-full transition-colors ${location === '/supervisor' || location === '/default-home' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-500'}`}>
                <Bell className="h-5 w-5" />
              </span>
              <span className={`text-[10px] ${location === '/supervisor' || location === '/default-home' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Alertes</span>
            </button>

            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem("domain", "ALERTE");
                } catch {}
                setLocation("/sms");
              }}
              className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 active:scale-95 transition-all"
            >
              <span className={`relative px-3 py-1 rounded-full transition-colors ${location === '/sms' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-500'}`}>
                <MessageSquare className="h-5 w-5" />
                {unreadMsg > 0 && (
                  <span className="absolute -top-0.5 right-0.5 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">
                    {unreadMsg > 99 ? '99+' : unreadMsg}
                  </span>
                )}
              </span>
              <span className={`text-[10px] ${location === '/sms' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>SMS</span>
            </button>

            <button
              type="button"
              onClick={() => setLocation("/profile")}
              className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 active:scale-95 transition-all"
            >
              <span className={`px-3 py-1 rounded-full transition-colors ${location === '/profile' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-500'}`}>
                <User className="h-5 w-5" />
              </span>
              <span className={`text-[10px] ${location === '/profile' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Profil</span>
            </button>
          </div>
        </nav>
      )}

      {/* Navigation basse unifiée pour Chasseurs et Guides (style natif Android harmonisé e-CITES) */}
      {chromeless && isHunterOrGuide && !smsChatOpen && (
        <nav
          aria-label="Navigation principale Chasse"
          className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_rgba(15,23,42,0.07)] flex items-center justify-center px-2 z-[300] pointer-events-auto touch-manipulation select-none"
          style={{
            paddingBottom: 'max(0.35rem, env(safe-area-inset-bottom, 0px))',
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
          }}
        >
          <div className="w-full max-w-xl h-16 flex items-center justify-around px-1">
          {user?.role === 'hunter' ? (() => {
            const showPermits = isMenuPageVisible('permits');
            const lockPermits = isMenuPageLocked('permits');
            const showDeclarePlus = isMenuPageVisible('apk-declare-plus');
            const lockDeclarePlus = isMenuPageLocked('apk-declare-plus');
            const showMessaging = isMenuPageVisible('messaging');
            const lockMessaging = isMenuPageLocked('messaging');
            const showAlerts = isMenuPageVisible('alerts');
            const lockAlerts = isMenuPageLocked('alerts');
            const homeActive =
              location === '/hunter' ||
              location === '/hunter/home' ||
              location === '/hunter/documents' ||
              location === '/hunting-reports' ||
              location === '/hunting-activities';
            return (
            <>
              <button
                type="button"
                onClick={() => setLocation('/hunter')}
                className="flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full active:scale-95 transition-all"
              >
                <span className={`px-2.5 py-1 rounded-full transition-colors ${homeActive ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <Home className="w-5 h-5" />
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${homeActive ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Accueil</span>
              </button>
              {showPermits && (
              <button
                type="button"
                disabled={lockPermits}
                onClick={() => { if (!lockPermits) setLocation('/hunter/permits'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockPermits ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockPermits && location === '/hunter/permits' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <FileCheck2 className="w-5 h-5" />
                  {lockPermits && (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockPermits && location === '/hunter/permits' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Permis</span>
              </button>
              )}
              {showDeclarePlus && (
              <button
                type="button"
                disabled={lockDeclarePlus}
                onClick={() => { if (!lockDeclarePlus) setLocation('/hunting-reports?new=true'); }}
                className={`flex-1 flex flex-col items-center justify-center min-w-0 h-full ${!lockDeclarePlus ? '' : 'opacity-60 cursor-not-allowed'}`}
                aria-label="Nouvelle déclaration de prélèvement"
              >
                <span className={`relative -mt-5 w-12 h-12 rounded-2xl ring-4 ring-white text-white flex items-center justify-center transition-transform ${
                  !lockDeclarePlus
                    ? 'bg-gradient-to-br from-[#0b5d3f] to-emerald-900 shadow-[0_6px_16px_rgba(11,93,63,0.38)] active:scale-95'
                    : 'bg-gradient-to-br from-slate-400 to-slate-500 shadow-none'
                }`}>
                  {!lockDeclarePlus ? <Plus className="w-6 h-6" strokeWidth={2.5} /> : <Lock className="w-5 h-5" strokeWidth={2.2} />}
                </span>
                <span className={`text-[10px] font-semibold mt-0.5 leading-none whitespace-nowrap ${!lockDeclarePlus ? 'text-[#0b5d3f]' : 'text-slate-400'}`}>Déclarer</span>
              </button>
              )}
              {showMessaging && (
              <button
                type="button"
                disabled={lockMessaging}
                onClick={() => { if (!lockMessaging) setLocation('/sms'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockMessaging ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockMessaging && location === '/sms' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <MessageSquare className="w-5 h-5" />
                  {lockMessaging ? (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  ) : unreadMsg > 0 && (
                    <span className="absolute -top-0.5 right-0.5 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">
                      {unreadMsg > 99 ? '99+' : unreadMsg}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockMessaging && location === '/sms' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Messages</span>
              </button>
              )}
              {showAlerts && (
              <button
                type="button"
                disabled={lockAlerts}
                onClick={() => { if (!lockAlerts) setLocation('/alerts'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockAlerts ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockAlerts && location === '/alerts' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <Bell className="w-5 h-5" />
                  {lockAlerts ? (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  ) : unread > 0 && (
                    <span className="absolute -top-0.5 right-0.5 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockAlerts && location === '/alerts' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Alertes</span>
              </button>
              )}
            </>
            );
          })() : (() => {
            const showHunters = isMenuPageVisible('hunters');
            const lockHunters = isMenuPageLocked('hunters');
            const showDeclarePlus = isMenuPageVisible('apk-declare-plus');
            const lockDeclarePlus = isMenuPageLocked('apk-declare-plus');
            const showMessaging = isMenuPageVisible('messaging');
            const lockMessaging = isMenuPageLocked('messaging');
            const showAlerts = isMenuPageVisible('alerts');
            const lockAlerts = isMenuPageLocked('alerts');
            const homeActive =
              location === '/guide' ||
              location === '/guide/home' ||
              location === '/guide/declarations' ||
              location.startsWith('/guides/') ||
              location === '/hunting-reports' ||
              location === '/hunting-activities';
            return (
            <>
              <button
                type="button"
                onClick={() => setLocation('/guide')}
                className="flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full active:scale-95 transition-all"
              >
                <span className={`px-2.5 py-1 rounded-full transition-colors ${homeActive ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <Home className="w-5 h-5" />
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${homeActive ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Accueil</span>
              </button>
              {showHunters && (
              <button
                type="button"
                disabled={lockHunters}
                onClick={() => { if (!lockHunters) setLocation('/guide/hunters'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockHunters ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockHunters && location === '/guide/hunters' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <Users className="w-5 h-5" />
                  {lockHunters && (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockHunters && location === '/guide/hunters' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Chasseurs</span>
              </button>
              )}
              {showDeclarePlus && (
              <button
                type="button"
                disabled={lockDeclarePlus}
                onClick={() => { if (!lockDeclarePlus) setLocation('/hunting-reports?new=true'); }}
                className={`flex-1 flex flex-col items-center justify-center min-w-0 h-full ${!lockDeclarePlus ? '' : 'opacity-60 cursor-not-allowed'}`}
                aria-label="Nouvelle déclaration de prélèvement"
              >
                <span className={`relative -mt-5 w-12 h-12 rounded-2xl ring-4 ring-white text-white flex items-center justify-center transition-transform ${
                  !lockDeclarePlus
                    ? 'bg-gradient-to-br from-[#0b5d3f] to-emerald-900 shadow-[0_6px_16px_rgba(11,93,63,0.38)] active:scale-95'
                    : 'bg-gradient-to-br from-slate-400 to-slate-500 shadow-none'
                }`}>
                  {!lockDeclarePlus ? <Plus className="w-6 h-6" strokeWidth={2.5} /> : <Lock className="w-5 h-5" strokeWidth={2.2} />}
                </span>
                <span className={`text-[10px] font-semibold mt-0.5 leading-none whitespace-nowrap ${!lockDeclarePlus ? 'text-[#0b5d3f]' : 'text-slate-400'}`}>Déclarer</span>
              </button>
              )}
              {showMessaging && (
              <button
                type="button"
                disabled={lockMessaging}
                onClick={() => { if (!lockMessaging) setLocation('/sms'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockMessaging ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockMessaging && location === '/sms' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <MessageSquare className="w-5 h-5" />
                  {lockMessaging ? (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  ) : unreadMsg > 0 && (
                    <span className="absolute -top-0.5 right-0.5 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">
                      {unreadMsg > 99 ? '99+' : unreadMsg}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockMessaging && location === '/sms' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Messages</span>
              </button>
              )}
              {showAlerts && (
              <button
                type="button"
                disabled={lockAlerts}
                onClick={() => { if (!lockAlerts) setLocation('/alerts'); }}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0 h-full transition-all ${!lockAlerts ? 'active:scale-95' : 'opacity-45 cursor-not-allowed'}`}
              >
                <span className={`relative px-2.5 py-1 rounded-full transition-colors ${!lockAlerts && location === '/alerts' ? 'bg-emerald-50 text-[#0b5d3f]' : 'text-slate-400'}`}>
                  <Bell className="w-5 h-5" />
                  {lockAlerts ? (
                    <span className="absolute -top-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center border border-white">
                      <Lock className="w-2 h-2" />
                    </span>
                  ) : unread > 0 && (
                    <span className="absolute -top-0.5 right-0.5 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none whitespace-nowrap ${!lockAlerts && location === '/alerts' ? 'text-[#0b5d3f] font-bold' : 'text-slate-500 font-medium'}`}>Alertes</span>
              </button>
              )}
            </>
            );
          })()}
          </div>
        </nav>
      )}
    </div>
  );
}
