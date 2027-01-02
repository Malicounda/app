import { resolveApiUrl } from "@/utils/environment";
import AlerteApkNotifications from "@/components/AlerteApkNotifications";
import { AuthWrapper } from "@/components/auth/AuthWrapper";
import ChasseRoute from "@/components/auth/ChasseRoute";
import DashboardRedirector from "@/components/auth/DashboardRedirector";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import ReforestRoute from "@/components/auth/ReforestRoute";
import CitesRoute from "@/components/auth/CitesRoute";
import DebugInfo from "@/components/debug/DebugInfo";
import ErrorBoundary from "@/components/debug/ErrorBoundary";
import MainLayout from "@/components/layout/MainLayout";
import ReforestLayout from "@/components/layout/ReforestLayout";
import SessionLockOverlay from "@/components/layout/SessionLockOverlay";
import { Toaster } from "@/components/ui/sonner"; // Changé de toaster à sonner
import { toast as sonnerToast } from "sonner";
import { App as CapacitorApp } from "@capacitor/app";
import { useAuth } from "@/contexts/AuthContext";
import { useDisableContextMenu } from "@/hooks/useDisableContextMenu";
import { usePageSeo } from "@/hooks/usePageSeo";
import { usePortalDomains } from "@/hooks/usePortalDomains";
import { useSessionHeartbeat } from "@/hooks/useSessionHeartbeat";
import { ArrowLeft, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import NotFound from "@/pages/not-found";
import { getHomePage, isUserSuperAdmin } from "@/utils/navigation";
import { getLoginRoute } from "@/utils/getLoginRoute";
import { getClientChannel, isCapacitorNative, isChasseAPK, isCitesAPK, isElectronDesktop } from "@/utils/environment";
import WebStealthGate from "@/components/auth/WebStealthGate";
import { QueryClientProvider } from "@tanstack/react-query";
import { Suspense, useEffect, useRef, useState } from "react";
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from "wouter";
import { formatOpaqueHref, useOpaqueBrowserLocation } from "@/lib/opaqueRouter";
import { OPAQUE_BLOCKED_INTERNAL_PATH, isPublicRoutePath } from "@shared/opaqueRoutes";
import { lazyWithRetry as lazy } from "@/utils/lazyWithRetry";
import { PwaUpdatePrompt } from "@/components/ui/PwaUpdatePrompt";
import { OtaUpdatePrompt } from "@/components/ui/OtaUpdatePrompt";
import { initOtaUpdater } from "@/lib/otaUpdater";
import { applyAppBrandingToDocument } from "@/lib/domainIcons";
import { applyTypographyToDocument } from "@/lib/appTypography";
import { syncMobileStatusBar } from "@/lib/mobileStatusBar";
import {
  consumePendingDeepLink,
  initNativeDeepLinkListeners,
  normalizeDeepLinkUrl,
  setPendingDeepLink,
} from "@/lib/mobileDeepLink";
import { startHarvestOutboxWorker } from "@/lib/harvestOutboxWorker";
import { LogoutPendingGuardDialog } from "@/components/carnet/LogoutPendingGuardDialog";
import { SplashScreen } from "@/components/ui/SplashScreen";
import ChasseApkLoader from "@/components/ui/ChasseApkLoader";
import PageLoader from "@/components/ui/PageLoader";
import NetworkStatusBanner from "@/components/ui/NetworkStatusBanner";

// Page d'entrée gardée en import direct pour un démarrage instantané
import HomePageWrapper from "@/components/auth/HomePageWrapper";

// Pages de connexion et tableaux de bord chargés à la demande (réduit fortement le bundle initial)
const Login = lazy(() => import("@/pages/Login"));
const SystemLogin = lazy(() => import("@/pages/SystemLogin"));
const AlerteLogin = lazy(() => import("@/pages/AlerteLogin"));
const ReboisementLogin = lazy(() => import("@/pages/ReboisementLogin"));
const CitesLogin = lazy(() => import("@/pages/Cites/CitesLogin"));
const CitesWorkspacePage = lazy(() => import("@/pages/Cites/CitesWorkspacePage"));
const CitesPublicVerifyPage = lazy(() => import("@/pages/Cites/CitesPublicVerifyPage"));
const AdminDashboard = lazy(() => import("@/pages/admin/AdminDashboard"));
const RegionalAgentDashboard = lazy(() => import("@/pages/Regional/regional-dashboard"));
const SectorAgentDashboard = lazy(() => import("@/pages/agents-secteur/Dashboard"));
const HunterDashboard = lazy(() => import("@/pages/Hunter/Dashboard"));

// Code-splitting (lazy-loading) des pages métier : charge uniquement ce que l'utilisateur ouvre
const RegisterForm = lazy(() => import("@/components/auth/RegisterForm"));
const HuntingActivities = lazy(() => import("@/pages/Activites chasse/HuntingActivities"));
const HuntingDeclarations = lazy(() => import("@/pages/Activites chasse/HuntingDeclarations"));
const HuntingReports = lazy(() => import("@/pages/Activites chasse/HuntingReports"));
const CreateAgentForm = lazy(() => import("@/pages/admin/CreateAgentForm"));
const GestiondesAgents = lazy(() => import("@/pages/admin/GestiondesAgents"));
const RegionsZones = lazy(() => import("@/pages/admin/RegionsZones"));
const SectorSubAgentsPage = lazy(() => import("@/pages/agents-secteur/SectorSubAgents"));
const ChangeprofilPage = lazy(() => import("@/pages/Changeprofil"));
const Accounts = lazy(() => import("@/pages/ConfigSysteme/Accounts"));
const EspecesFauniques = lazy(() => import("@/pages/ConfigSysteme/EspecesFauniques"));
const Infractions = lazy(() => import("@/pages/ConfigSysteme/Infractions"));
const Settings = lazy(() => import("@/pages/ConfigSysteme/Settings"));
const GeoJSONTestPage = lazy(() => import("@/pages/GeoJSONTestPage"));
const AssociateHunters = lazy(() => import("@/pages/Guides/AssociateHunters"));
const GuideDashboard = lazy(() => import("@/pages/Guides/GuideDashboard"));
const Guides = lazy(() => import("@/pages/Guides/Guides"));
const AmodiatairesPage = lazy(() => import("@/pages/Amodiataires/AmodiatairesPage"));
const AdminHistory = lazy(() => import("@/pages/Historique/AdminHistory"));
const History = lazy(() => import("@/pages/Historique/History"));
const MapPage = lazy(() => import("@/pages/MapPage"));
const AlertsPage = lazy(() => import("@/pages/Messagerie/AlertsPage"));
const RegionalSMSPage = lazy(() => import("@/pages/Messagerie/RegionalSMSPage"));
const SectorSMSPage = lazy(() => import("@/pages/Messagerie/SectorSMSPage"));
const SMSPage = lazy(() => import("@/pages/Messagerie/SMSPage"));
const NationalStatistics = lazy(() => import("@/pages/National/NationalStatistics"));
const ArchivesPage = lazy(() => import("@/pages/admin/ArchivesPage"));
const DemandePermisChasse = lazy(() => import("@/pages/Permis/DemandePermisChasse"));
const DetailDemandePermis = lazy(() => import("@/pages/Permis/DetailDemandePermis"));
const GestionPermisPage = lazy(() => import("@/pages/Permis/GestionPermisPage"));
const HunterPermits = lazy(() => import("@/pages/Permis/HunterPermits"));
const PermitRequestReception = lazy(() => import("@/pages/Permis/PermitRequestReception"));
const Permits = lazy(() => import("@/pages/Permis/Permits"));
const ProduitsForestiers = lazy(() => import("@/pages/ProduitsForestiers"));
const ChassePublicPage = lazy(() => import("@/pages/ChassePublicPage"));
const AlertesPublicPage = lazy(() => import("@/pages/AlertesPublicPage"));
const AccountDeletionPublicPage = lazy(() => import("@/pages/AccountDeletionPublicPage"));
const Agents = lazy(() => import("@/pages/Profile/Agents"));
const Hunters = lazy(() => import("@/pages/Profile/Hunters"));
const Profile = lazy(() => import("@/pages/Profile/ProfilePage"));

const AgentDefaultPage = lazy(() => import("@/pages/AgentDefault/AgentDefaultPage"));
const BrigadeDashboard = lazy(() => import("@/pages/brigade/BrigadeDashboard"));
const PosteControlDashboard = lazy(() => import("@/pages/poste-control/PosteControlDashboard"));
const CatalogueEspecesPage = lazy(() => import("@/pages/Reboisement/CatalogueEspecesPage"));
const ReboisementCommunautes = lazy(() => import("@/pages/Reboisement/Communautes"));
const ReboisementDemandes = lazy(() => import("@/pages/Reboisement/Demandes"));
const ReboisementLocalisation = lazy(() => import("@/pages/Reboisement/Localisation"));
const ReforestationAdminDashboard = lazy(() => import("@/pages/Reboisement/ReforestationAdminDashboard"));
const ReforestationDepartementDashboard = lazy(() => import("@/pages/Reboisement/ReforestationDepartementDashboard"));
const ReforestationRegionalDashboard = lazy(() => import("@/pages/Reboisement/ReforestationRegionalDashboard"));
const ReforestationSMSPage = lazy(() => import("@/pages/Reboisement/ReforestationSMSPage"));
const ReforestationReports = lazy(() => import("@/pages/Reboisement/reports/ReforestationReports"));
const ReboisementSuivi = lazy(() => import("@/pages/Reboisement/Suivi"));
const ReboisementPepinieres = lazy(() => import("@/pages/ReboisementPepinieres"));
const RegionalGuidesPage = lazy(() => import("@/pages/Regional/RegionalGuides"));
const SubAccounts = lazy(() => import("@/pages/Regional/SubAccounts"));
const SectorGuidesPage = lazy(() => import("@/pages/Secteur/SectorGuides"));
const SectorHunters = lazy(() => import("@/pages/Secteur/SectorHunters"));
const SectorPermits = lazy(() => import("@/pages/Secteur/SectorPermits"));
const SectorRequests = lazy(() => import("@/pages/Secteur/SectorRequests"));
const SousSecteurDashboard = lazy(() => import("@/pages/sous-secteur/SousSecteurDashboard"));
const AffectationsPage = lazy(() => import("@/pages/SuperAdmin/AffectationsPage"));
const SuperAdminAgentsPage = lazy(() => import("@/pages/SuperAdmin/AgentsPage"));
const AiSpeciesPage = lazy(() => import("@/pages/SuperAdmin/AiSpeciesPage"));
const OtaChannelsPage = lazy(() => import("@/pages/SuperAdmin/OtaChannelsPage"));
const DomainesPage = lazy(() => import("@/pages/SuperAdmin/DomainesPage"));
const RolesMetierPage = lazy(() => import("@/pages/SuperAdmin/RolesMetierPage"));
const ThemePage = lazy(() => import("@/pages/SuperAdmin/ThemePage"));
const ApkHistoryPage = lazy(() => import("@/pages/SuperAdmin/ApkHistoryPage"));
const DevicesPage = lazy(() => import("@/pages/SuperAdmin/DevicesPage"));
const ApiCenterPage = lazy(() => import("@/pages/SuperAdmin/ApiCenterPage"));
const DatabaseExplorerPage = lazy(() => import("@/pages/SuperAdmin/DatabaseExplorerPage"));
const SuperAdminMessagesPage = lazy(() => import("@/pages/SuperAdmin/MessagesPage"));
const SuperAdminProfilePage = lazy(() => import("@/pages/SuperAdmin/SuperAdminProfilePage"));
const TerritorialDashboardPage = lazy(() => import("@/pages/Pilotage/TerritorialDashboardPage"));
const SupervisorPage = lazy(() => import("@/pages/Supervisor/SupervisorPage"));
const Taxes = lazy(() => import("@/pages/Taxes"));
const TriageDashboard = lazy(() => import("@/pages/triage/TriageDashboard"));

import AppErrorDialog from "@/components/ui/AppErrorDialog";
import AppearanceManager from "@/components/appearance/AppearanceManager";
import AppearanceDialog from "@/components/appearance/AppearanceDialog";
import SuperAdminTwoFactorDialog from "@/components/auth/SuperAdminTwoFactorDialog";
import { queryClient } from "./lib/queryClient";

function ProfileRouteGuard() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if ((user as any)?.isSuperAdmin) {
      setLocation('/superadmin/profil');
    }
  }, [user, setLocation]);

  if ((user as any)?.isSuperAdmin) return null;
  return <Profile />;
}

function MyPermitsRedirect() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation("/permit-request?tab=create");
  }, [setLocation]);
  return null;
}

function MyRequestsRedirect() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation("/permit-request?tab=list");
  }, [setLocation]);
  return null;
}

function Router() {
  const [location, setLocation] = useLocation();
  const { user, isLoading, authInitialized } = useAuth();
  const portalDomains = usePortalDomains();
  const clientChannel = getClientChannel();
  const isAuthenticated = !!user;

  // Mémoriser si l'utilisateur était connecté AVANT que isLoading devienne true.
  // Cela évite le flash "Déconnexion en cours..." qui apparaissait lors d'une connexion
  // car l'AuthContext définit user avant de passer isLoading à false.
  const wasAuthenticatedRef = useRef(!!user);
  useEffect(() => {
    if (!isLoading) {
      wasAuthenticatedRef.current = !!user;
    }
  }, [isLoading, user]);

  // Déterminer si l'utilisateur doit avoir le verrouillage désactivé (Alerte, Chasseurs, Guides)
  const _appDomain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
  const isAlerteDomain = _appDomain === 'ALERTE';
  const isHunterOrGuide = user?.role === 'hunter' || user?.role === 'hunting-guide';
  // Désactiver l'écran de verrouillage d'inactivité pour le terrain Alerte, Chasseurs/Guides,
  // toutes les APK mobiles Capacitor et les logiciels Desktop Electron (réservé au navigateur Web)
  const isPilotageUrl = location === '/pilotage' || location.endsWith('/pilotage');
  const disableLockScreen =
    (isAlerteDomain && !isPilotageUrl) ||
    isHunterOrGuide ||
    isCitesAPK() ||
    isCapacitorNative() ||
    isElectronDesktop();

  // Heartbeat de session + verrouillage d'écran après inactivité (durée dynamique isolée par compte)
  const sessionHeartbeat = useSessionHeartbeat(isAuthenticated, disableLockScreen, user?.id);

  const normalizedLocation = location || '/';

  // Synchronisation automatique SEO (index pour les 6 pages vitrines publiques, noindex pour le reste)
  usePageSeo(normalizedLocation);

  const isPublicRoute = isPublicRoutePath(normalizedLocation);

  // Bloquer les gestes de retour (swipe-back) sur mobile quand authentifié,
  // et aussi sur la Home publique ('/') pour éviter les retours indésirables depuis l'accueil
  useEffect(() => {
    if (!isAuthenticated && normalizedLocation !== '/') return;
    const root = document.documentElement;
    const prevOverscroll = root.style.overscrollBehavior;
    // Empêcher les comportements de rebond qui peuvent déclencher des gestuelles de navigation
    root.style.overscrollBehavior = 'none';

    let startX = 0; let startY = 0; let active = false;
    const onTouchStart = (e: TouchEvent) => {
      if (normalizedLocation.startsWith('/login')) return; // autoriser sur login
      if (!e.touches || e.touches.length !== 1) return;
      const t = e.touches[0];
      startX = t.clientX; startY = t.clientY; active = startX <= 20; // bord gauche
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!active) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);
      // Si geste horizontal depuis le bord gauche vers la droite, bloquer
      if (dx > 25 && dy < 80) {
        e.preventDefault();
      }
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });

    return () => {
      root.style.overscrollBehavior = prevOverscroll;
      window.removeEventListener('touchstart', onTouchStart as any, { passive: true } as any);
      window.removeEventListener('touchmove', onTouchMove as any, { passive: false } as any);
    };
  }, [isAuthenticated, normalizedLocation]);

  // La redirection par domaine est désormais centralisée dans DashboardRedirector.tsx
  // Plus aucune logique de redirection globale ici pour éviter les conflits.

  if (isLoading) {
    // Sur APK SN Chasse uniquement : remplacer la page blanche de démarrage / réouverture
    // par le blason WebP SN Chasse entouré de son anneau circulaire de chargement.
    if (isChasseAPK()) {
      return <ChasseApkLoader />;
    }
    // Sur les autres APK mobiles au démarrage à froid, conserver le comportement existant.
    const isNativeMobileBoot =
      !authInitialized &&
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('AlerteAPK') ||
        navigator.userAgent.includes('CitesAPK') ||
        Boolean((window as any)?.Capacitor?.isNativePlatform?.()));
    if (isNativeMobileBoot) {
      return <div className="min-h-screen bg-[#f8fafc]" />;
    }
    const loadingMessage = wasAuthenticatedRef.current
      ? "Déconnexion en cours..."
      : authInitialized
        ? "Connexion en cours..."
        : "Chargement en cours...";
    return <SplashScreen message={loadingMessage} />;
  }

  // Verrouillage de session (overlay au-dessus de tout)
  const lockOverlay = (isAuthenticated && !disableLockScreen) ? (
    <SessionLockOverlay
      lockState={sessionHeartbeat.lockState}
      countdownSeconds={sessionHeartbeat.countdownSeconds}
      reauthenticate={sessionHeartbeat.reauthenticate}
      forceLogout={sessionHeartbeat.forceLogout}
    />
  ) : null;

  // Isolation stricte des routes dans l'APK dédié SN e-CITES (uniquement /cites-login, /cites et /verify/cites)
  if (isCitesAPK()) {
    const isCitesAllowedPath =
      normalizedLocation === '/cites-login' ||
      normalizedLocation === '/cites' ||
      normalizedLocation.startsWith('/cites/') ||
      normalizedLocation === '/verify/cites' ||
      normalizedLocation.startsWith('/verify/cites/');
    if (!isCitesAllowedPath) {
      return <Redirect to={isAuthenticated ? '/cites' : '/cites-login'} replace />;
    }
  }

  if (isPublicRoute) {
    // Sur navigateur Web classique (jamais sur APK ni Electron), masquer la page publique/connexion
    // derrière la page de maintenance si l'accès Web est désactivé pour le domaine ciblé (ou globalement).
    const isPublicCitesVerify =
      normalizedLocation === '/verify/cites' ||
      normalizedLocation.startsWith('/verify/cites/') ||
      normalizedLocation === '/suppression-compte';
    if (!isAuthenticated && clientChannel === 'web' && !isPublicCitesVerify) {
      if (portalDomains.isLoading) {
        return <div className="min-h-[100svh] w-full bg-[#f5f5f5]" />;
      }
      if (portalDomains.isPathWebDisabled(normalizedLocation)) {
        return <WebStealthGate cleanUrlToRoot={portalDomains.areAllVisibleDomainsWebDisabled} />;
      }
    }

    return (
      <>
      {lockOverlay}
      <PwaUpdatePrompt />
      <Switch>
        <Route path="/" component={HomePageWrapper} />
        <Route path="/login" component={Login} />
        <Route path="/connexion">{() => <SystemLogin />}</Route>
        <Route
          path="/select-profile"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => {
              setLocation("/login?selectProfile=1");
            }, [setLocation]);
            return null;
          }}
        />
        {/* Redirection de fallback pour l'ancien tableau de bord régional */}
        <Route
          path="/agent-dashboard"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/regional"); }, [setLocation]);
            return null;
          }}
        />
        <Route
          path="/register"
          component={() => {
            const { user } = useAuth();
            const isAuthenticated = !!user;
            const [, setLocation] = useLocation();
            const { isLoading: domainsLoading, isDomainRegistrationEnabled } = usePortalDomains();
            useEffect(() => {
              if (isAuthenticated) {
                setLocation("/hunter");
              }
            }, [isAuthenticated, setLocation]);
            if (isAuthenticated) return null;
            if (domainsLoading) {
              return <PageLoader />;
            }
            if (!isDomainRegistrationEnabled("chasse")) {
              return (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-50 p-4 overflow-auto">
                  <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-lg">
                    <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
                      <Lock className="h-7 w-7" />
                    </div>
                    <h1 className="text-xl font-bold text-slate-900">
                      Auto-inscription désactivée
                    </h1>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                      L'inscription en ligne sans intermédiaire est actuellement désactivée pour ce domaine.
                      Veuillez vous adresser à un agent habilité pour procéder à votre enregistrement.
                    </p>
                    <Button
                      type="button"
                      onClick={() => setLocation(getLoginRoute())}
                      className="mt-6 w-full bg-green-600 hover:bg-green-700 text-white"
                    >
                      <ArrowLeft className="mr-2 h-4 w-4" />
                      Retour à la connexion
                    </Button>
                  </div>
                </div>
              );
            }
            return (
              <div className="fixed inset-0 z-[100] bg-white overflow-auto">
                <RegisterForm userType={location.includes("guide") ? "guide" : "hunter"} />
              </div>
            );
          }}
        />
        <Route
          path="/permit-simple"
          component={() => (
            <ProtectedRoute>
              <div className="min-h-screen bg-white">
                <DemandePermisChasse />
              </div>
            </ProtectedRoute>
          )}
        />
        <Route path="/chasse" component={ChassePublicPage} />
        <Route path="/alertes" component={AlertesPublicPage} />
        <Route path="/suppression-compte" component={AccountDeletionPublicPage} />
        <Route
          path="/a-propos"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => {
              setLocation("/", { replace: true });
            }, [setLocation]);
            return null;
          }}
        />
        <Route path="/produits-forestiers" component={ProduitsForestiers} />
        <Route path="/reboisement-pepinieres" component={ReboisementPepinieres} />
        <Route path="/reboisement-login" component={ReboisementLogin} />
        <Route path="/cites-login" component={CitesLogin} />
        <Route path="/verify/cites" component={CitesPublicVerifyPage} />
        <Route path="/verify/cites/:token" component={CitesPublicVerifyPage} />
        <Route
          path="/alerte"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => {
              setLocation("/alerte-login");
            }, [setLocation]);
            return null;
          }}
        />
        <Route path="/alerte-login" component={AlerteLogin} />
      </Switch>
      </>
    );
  }

  // Empêcher tout flash 404 sur les routes protégées ou anciennes URLs opaques (/c/<uuid>)
  // lors d'une déconnexion ou d'une réouverture du navigateur après expiration de session.
  if (!isAuthenticated) {
    if (clientChannel === 'web') {
      if (portalDomains.isLoading) {
        return <div className="min-h-[100svh] w-full bg-[#f5f5f5]" />;
      }
      if (portalDomains.areAllVisibleDomainsWebDisabled) {
        return <WebStealthGate cleanUrlToRoot />;
      }
    }
    return <Redirect to={getLoginRoute()} replace />;
  }

  if (
    normalizedLocation === OPAQUE_BLOCKED_INTERNAL_PATH ||
    normalizedLocation.startsWith('/c/') ||
    normalizedLocation === '/index.html'
  ) {
    const safeHome = isUserSuperAdmin(user)
      ? '/superadmin/agents'
      : getHomePage(
          user.role,
          user.type,
          (user as any)?.isSuperAdmin,
          (user as any)?.isDefaultRole,
          (user as any)?.isSupervisorRole,
          user
        );
    return <Redirect to={safeHome} replace />;
  }

  // Routes e-CITES rendues dans leur layout dédié (sans MainLayout CHASSE)
  if (normalizedLocation === '/cites' || normalizedLocation.startsWith('/cites/')) {
    return (
      <>
        {lockOverlay}
        <PwaUpdatePrompt />
        <CitesRoute>
          <CitesWorkspacePage />
        </CitesRoute>
      </>
    );
  }

  // Routes Reboisement rendues dans un layout dédié (sans MainLayout CHASSE)
  if (normalizedLocation.startsWith('/reboisement')) {
    return (
      <>
      {lockOverlay}
      <PwaUpdatePrompt />
      <ReforestLayout>
        <Switch>
          <Route path="/reboisement/admin">
            <ReforestRoute allowedRoles={["admin"]}>
              <ReforestationAdminDashboard />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/regional">
            <ReforestRoute allowedRoles={["agent"]}>
              <ReforestationRegionalDashboard />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/reports">
            <ReforestRoute allowedRoles={["admin", "agent", "sub-agent"]}>
              <ReforestationReports />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/catalogue-especes">
            <ReforestRoute allowedRoles={["admin"]}>
              <CatalogueEspecesPage />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/departement">
            <ReforestRoute allowedRoles={["sub-agent"]}>
              <ReforestationDepartementDashboard />
            </ReforestRoute>
          </Route>
          <Route
            path="/reboisement"
            component={() => {
              const { user } = useAuth();
              const [, setLocation] = useLocation();
              useEffect(() => {
                if (isUserSuperAdmin(user)) {
                  setLocation('/superadmin/agents');
                  return;
                }
                if (user?.role === 'admin') {
                  setLocation('/reboisement/admin');
                } else if (user?.role === 'agent') {
                  setLocation('/reboisement/regional');
                } else if (user?.role === 'sub-agent') {
                  setLocation('/reboisement/departement');
                }
              }, [user, setLocation]);
              return null;
            }}
          />
          <Route path="/reboisement/demandes">
            <ReforestRoute>
              <ReboisementDemandes />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/localisation">
            <ReforestRoute>
              <ReboisementLocalisation />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/suivi">
            <ReforestRoute>
              <ReboisementSuivi />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/messagerie">
            <ReforestRoute allowedRoles={["admin", "agent", "sub-agent"]}>
              <ReforestationSMSPage />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/communautes">
            <ReforestRoute>
              <ReboisementCommunautes />
            </ReforestRoute>
          </Route>
          <Route path="/reboisement/profile">
            <ReforestRoute>
              <ProfileRouteGuard />
            </ReforestRoute>
          </Route>
        </Switch>
      </ReforestLayout>
      </>
    );
  }

  return (
    <>
    {lockOverlay}
    <PwaUpdatePrompt />
    <MainLayout>
      <Switch>
        <Route path="/dashboard">
          <ChasseRoute>
            <DashboardRedirector />
          </ChasseRoute>
        </Route>
        <Route path="/admin">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["admin"]}>
              <AdminDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/regional">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent"]} allowedTypes={["regional"]}>
              <RegionalAgentDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/regional-stats">
          <Redirect to="/regional" />
        </Route>
        <Route path="/subaccounts">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent"]} allowedTypes={["regional"]}>
              <SubAccounts />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/regional-guides">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent"]} allowedTypes={["regional"]}>
              <RegionalGuidesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorAgentDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/sector-agents">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorSubAgentsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector-guides">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorGuidesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector-hunters">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorHunters />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        {/* ═══ Sous-Secteur ═══ */}
        <Route path="/sous-secteur">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <SousSecteurDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/profile">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Profile />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <SectorSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/infractions">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Infractions />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/carte">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sous-secteur"]}>
              <MapPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/alertes">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sous-secteur"]}>
              <AlertsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sous-secteur/statistiques">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sous-secteur"]}>
              <NationalStatistics />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        {/* ═══ Brigade ═══ */}
        <Route path="/brigade">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <BrigadeDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/brigade/profile">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Profile />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/brigade/sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <SectorSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/brigade/infractions">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Infractions />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        {/* ═══ Triage ═══ */}
        <Route path="/triage">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <TriageDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/triage/profile">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Profile />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/triage/sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <SectorSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/triage/infractions">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Infractions />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        {/* ═══ Poste de Contrôle ═══ */}
        <Route path="/poste-control">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <PosteControlDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/poste-control/profile">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Profile />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/poste-control/sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <SectorSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/poste-control/infractions">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["sub-agent"]}>
              <Infractions />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/hunter">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter"]}>
              <HunterDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/hunter/:tab">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter"]}>
              <HunterDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/permit-request">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter"]}>
              <DemandePermisChasse />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/gestion-permis">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter"]}>
              <GestionPermisPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/permit-request/:id">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter"]}>
              <DetailDemandePermis />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/guide">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunting-guide"]}>
              <GuideDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/guide/:tab">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunting-guide"]}>
              <GuideDashboard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/amodiataire">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["amodiataire", "admin", "agent", "sub-agent"]}>
              <AmodiatairesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/amodiataires">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["admin", "agent", "sub-agent", "brigade", "triage", "poste-control", "sous-secteur", "amodiataire"]}>
              <AmodiatairesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        {/* Redirection de fallback pour l'ancien tableau de bord admin */}
        <Route
          path="/dashboard-admin"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/admin"); }, [setLocation]);
            return null;
          }}
        />

        {/* Redirections de fallback vers l'URL canonique du tableau de bord secteur */}
        <Route
          path="/sector-dashboard"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/sector"); }, [setLocation]);
            return null;
          }}
        />
        <Route
          path="/sector-agent/dashboard"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/sector"); }, [setLocation]);
            return null;
          }}
        />
        {/* Redirections de fallback pour chasseurs et guides */}
        <Route
          path="/hunter-dashboard"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/hunter"); }, [setLocation]);
            return null;
          }}
        />
        <Route
          path="/guide-dashboard"
          component={() => {
            const [, setLocation] = useLocation();
            useEffect(() => { setLocation("/guide"); }, [setLocation]);
            return null;
          }}
        />

        <Route path="/especes-fauniques">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <EspecesFauniques />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/settings">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <Settings />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/accounts">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <Accounts />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/changeprofil">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <ChangeprofilPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/superadmin/affectations">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <AffectationsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/superadmin/agents">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <SuperAdminAgentsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/superadmin/domaines">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <DomainesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/superadmin/roles-metier">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <RolesMetierPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>

        <Route path="/superadmin/theme">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <ThemePage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/admin/history">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <AdminHistory />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/apk-history">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <ApkHistoryPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/devices">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <DevicesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/ia-especes">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <AiSpeciesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/mises-a-jour">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <OtaChannelsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/api-center">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <ApiCenterPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/database">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <DatabaseExplorerPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/messagerie">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <SuperAdminMessagesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/superadmin/profil">
          <ChasseRoute>
            <ProtectedRoute adminOnly superAdminOnly>
              <SuperAdminProfilePage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route
          path="/agents"
          component={() => {
            const { user } = useAuth();
            const [, setLocation] = useLocation();

            useEffect(() => {
              if (isUserSuperAdmin(user)) {
                setLocation('/superadmin/agents');
              }
            }, [user, setLocation]);

            if (isUserSuperAdmin(user)) return null;

            return (
              <ChasseRoute>
                <ProtectedRoute adminOrAgentOrSubAgentOnly>
                  <Agents />
                </ProtectedRoute>
              </ChasseRoute>
            );
          }}
        />
        <Route path="/hunters">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOnly>
              <Hunters />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/regions-zones">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOrSubAgentOnly>
              <RegionsZones />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/permits">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOnly>
              <Permits />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/permit-requests">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOnly>
              <PermitRequestReception />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/taxes">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOrSubAgentOnly>
              <Taxes />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/history">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOrSubAgentOnly>
              <History />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sms">
          <ChasseRoute>
            <ProtectedRoute
              allowedRoles={["admin","agent","sub-agent","brigade","triage","poste-control","sous-secteur","hunter","hunting-guide","amodiataire"]}
              allowAlerteRoles
            >
              <SMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/regional-sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent"]} allowedTypes={["regional"]}>
              <RegionalSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector-sms">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorSMSPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/permit-requests-reception">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOnly>
              <PermitRequestReception />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/hunting-declarations">
          <ChasseRoute>
            <ProtectedRoute hunterOnly>
              <HuntingDeclarations />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/hunting-activities">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter", "hunting-guide"]}>
              <HuntingActivities />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/historiquehunterscomptes">
          <ChasseRoute>
            <ProtectedRoute hunterOnly>
              <History />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/guides/associate-hunters">
          <ChasseRoute>
            <ProtectedRoute huntingGuideOnly>
              <AssociateHunters />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/guides">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <Guides />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/admin/gestion-des-agents">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <GestiondesAgents />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/admin/create-agent">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <CreateAgentForm />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/infractions">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOrSubAgentOnly>
              <Infractions />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector-permits">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorPermits />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/sector-requests">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["agent", "sub-agent"]} allowedTypes={["secteur"]}>
              <SectorRequests />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/map">
          <ProtectedRoute
            allowedRoles={["admin", "agent", "sub-agent", "brigade", "triage", "poste-control", "sous-secteur", "amodiataire"]}
            allowSuperAdmin
            allowAlerteRoles
          >
            <MapPage />
          </ProtectedRoute>
        </Route>
        <Route path="/geojson-test">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <GeoJSONTestPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/supervisor">
          <ProtectedRoute requireSupervisor>
            <SupervisorPage />
          </ProtectedRoute>
        </Route>
        <Route path="/default-home">
          <ProtectedRoute requireAlerteDomain>
            <AgentDefaultPage />
          </ProtectedRoute>
        </Route>
        <Route path="/pilotage">
          <ProtectedRoute requireTerritorialPilotage allowSuperAdmin>
            <TerritorialDashboardPage />
          </ProtectedRoute>
        </Route>
        <Route path="/alert/:id">
          {(params) => (
            <ChasseRoute>
              <ProtectedRoute
                allowedRoles={["admin", "agent", "sub-agent", "brigade", "triage", "poste-control", "sous-secteur", "hunter", "hunting-guide", "amodiataire"]}
                allowAlerteRoles
              >
                <Redirect to={`/alerts?alertId=${encodeURIComponent(params.id || "")}`} />
              </ProtectedRoute>
            </ChasseRoute>
          )}
        </Route>
        <Route path="/alerts">
          <ChasseRoute>
            <ProtectedRoute
              allowedRoles={["admin", "agent", "sub-agent", "brigade", "triage", "poste-control", "sous-secteur", "hunter", "hunting-guide", "amodiataire"]}
              allowAlerteRoles
            >
              <AlertsPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/profile">
          <ChasseRoute>
            <ProtectedRoute allowAlerteRoles>
              <ProfileRouteGuard />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/mypermits">
          <ChasseRoute>
            <ProtectedRoute hunterOnly>
              <MyPermitsRedirect />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/hunter-permits">
          <ChasseRoute>
            <ProtectedRoute hunterOnly>
              <HunterPermits />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/hunting-reports">
          <ChasseRoute>
            <ProtectedRoute allowedRoles={["hunter", "hunting-guide"]}>
              <HuntingReports />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/statistics">
          <ChasseRoute>
            <ProtectedRoute adminOnly>
              <NationalStatistics />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path="/archives">
          <ChasseRoute>
            <ProtectedRoute adminOrAgentOrSubAgentOnly>
              <ArchivesPage />
            </ProtectedRoute>
          </ChasseRoute>
        </Route>
        <Route path={OPAQUE_BLOCKED_INTERNAL_PATH}>
          {() => {
            const safeHome = isUserSuperAdmin(user)
              ? '/superadmin/agents'
              : getHomePage(
                  user?.role,
                  user?.type,
                  (user as any)?.isSuperAdmin,
                  (user as any)?.isDefaultRole,
                  (user as any)?.isSupervisorRole,
                  user
                );
            return <Redirect to={isAuthenticated ? safeHome : getLoginRoute()} replace />;
          }}
        </Route>
        <Route>
          {() => {
            if (!isAuthenticated) {
              return <Redirect to={getLoginRoute()} replace />;
            }
            const isNativeOrApk =
              typeof navigator !== 'undefined' &&
              (navigator.userAgent.includes('ChasseAPK') ||
                navigator.userAgent.includes('AlerteAPK') ||
                navigator.userAgent.includes('CitesAPK') ||
                Boolean((window as any)?.Capacitor?.isNativePlatform?.()));
            if (isNativeOrApk || normalizedLocation.startsWith('/c/') || normalizedLocation === '/index.html') {
              const safeHome = isUserSuperAdmin(user)
                ? '/superadmin/agents'
                : getHomePage(
                    user?.role,
                    user?.type,
                    (user as any)?.isSuperAdmin,
                    (user as any)?.isDefaultRole,
                    (user as any)?.isSupervisorRole,
                    user
                  );
              return <Redirect to={safeHome} replace />;
            }
            return <NotFound />;
          }}
        </Route>
      </Switch>
    </MainLayout>
    </>
  );
}

function applyTheme(cfg: any, user: any, location: string) {
  if (typeof window === 'undefined') return;
  const html = document.documentElement;

  // Récupérer le user depuis la session localStorage de secours s'il n'est pas encore chargé dans React
  let effectiveUser = user;
  if (!effectiveUser) {
    try {
      const savedSessionStr = localStorage.getItem('scodi_session');
      if (savedSessionStr) {
        effectiveUser = JSON.parse(savedSessionStr);
      }
    } catch (e) {
      effectiveUser = null;
    }
  }

  const isSuperAdminUser = effectiveUser?.isSuperAdmin === true;
  const isSuperAdminSection = location.startsWith('/superadmin') || 
                              location.startsWith('/admin') || 
                              location === '/settings' || 
                              location === '/accounts' ||
                              location === '/changeprofil';
  const shouldApplySuperAdminTheme = isSuperAdminUser || (isSuperAdminSection && isSuperAdminUser);

  // Détection automatique du domaine par l'URL si non défini ou pour corriger le localStorage au démarrage
  let domainKey = '';
  try {
    domainKey = (localStorage.getItem('domain') || '').toUpperCase();
  } catch (e) {}

  const lowerLoc = location.toLowerCase();
  let pathDomain = '';
  // --- Du00e9tection APK synchrone (prioritu00e9 absolue) ---
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (ua.includes('CitesAPK')) pathDomain = 'CITES';
    else if (ua.includes('ChasseAPK')) pathDomain = 'CHASSE';
    else if (ua.includes('AlerteAPK')) pathDomain = 'ALERTE';
  } catch (e) {}
  if (!pathDomain) {
    if (lowerLoc.startsWith('/reboisement') || lowerLoc.startsWith('/pepinieres') || lowerLoc.startsWith('/zones-reboisees') || lowerLoc.startsWith('/declarations') || lowerLoc.startsWith('/reboisement-login')) {
      pathDomain = 'REBOISEMENT';
    } else if (lowerLoc.startsWith('/alerte') || lowerLoc.startsWith('/alertes') || lowerLoc.startsWith('/supervisor') || lowerLoc.startsWith('/default-home')) {
      pathDomain = 'ALERTE';
    } else if (
      lowerLoc === '/login' || lowerLoc.startsWith('/hunter') || lowerLoc.startsWith('/guide') ||
      lowerLoc.startsWith('/admin') || lowerLoc.startsWith('/regional') || lowerLoc.startsWith('/sector') ||
      lowerLoc.startsWith('/sous-secteur') || lowerLoc.startsWith('/brigade') || lowerLoc.startsWith('/triage') ||
      lowerLoc.startsWith('/poste-control') || lowerLoc.startsWith('/dashboard') || lowerLoc.startsWith('/permits') ||
      lowerLoc.startsWith('/permit-request') || lowerLoc.startsWith('/gestion-permis') || lowerLoc.startsWith('/taxes') ||
      lowerLoc.startsWith('/guides') || lowerLoc.startsWith('/amodiataire') || lowerLoc.startsWith('/agents') || lowerLoc.startsWith('/hunters') ||
      lowerLoc.startsWith('/chasse') || lowerLoc.startsWith('/especes') || lowerLoc.startsWith('/infractions') ||
      lowerLoc.startsWith('/history') || lowerLoc.startsWith('/statistics') || lowerLoc.startsWith('/archives') || lowerLoc.startsWith('/hunting') ||
      lowerLoc.startsWith('/regions-zones') ||
      lowerLoc.startsWith('/accounts') || lowerLoc.startsWith('/settings') || lowerLoc.startsWith('/subaccounts')
    ) {
      pathDomain = 'CHASSE';
    }
  }

  if (!isSuperAdminUser && pathDomain && pathDomain !== domainKey) {
    domainKey = pathDomain;
    try {
      localStorage.setItem('domain', pathDomain);
    } catch (e) {}
  }

  const domainTheme = cfg?.domains?.[domainKey] || {};

  html.classList.remove('superadmin-theme', 'domain-theme', 'dark-superadmin');

  let activeTheme: any = {};
  const isLoginPage = lowerLoc === '/login' || lowerLoc === '/connexion' || lowerLoc === '/alerte-login' || lowerLoc === '/reboisement-login';
  
  if (isLoginPage) {
    // Ne pas injecter les variables CSS globales du domaine sur les pages de login
    // car elles ont leur propre système de personnalisation via inline styles.
    activeTheme = {};
  } else if (shouldApplySuperAdminTheme) {
    activeTheme = cfg?.superAdmin || {};
    html.classList.add('superadmin-theme');
    if (cfg?.superAdmin?.useLegacyDark === true) {
      html.classList.add('dark-superadmin');
    }
  } else if (domainTheme.bg || domainTheme.sidebarBg || domainTheme.headerBg) {
    activeTheme = domainTheme;
    html.classList.add('domain-theme');
  }

  const vars: Record<string, string | undefined> = {
    '--sa-bg': activeTheme.bg,
    '--sa-text': activeTheme.text,
    '--sa-sidebar-bg': activeTheme.sidebarBg,
    '--sa-header-bg': activeTheme.headerBg,
    '--sa-surface': activeTheme.surface,
    '--sa-border': activeTheme.border,
    '--sa-accent': activeTheme.accent,
    '--sa-input-bg': activeTheme.inputBg,
    '--superadmin-bg': activeTheme.bg,
    '--superadmin-text': activeTheme.text,
    '--superadmin-sidebar-bg': activeTheme.sidebarBg,
    '--superadmin-header-bg': activeTheme.headerBg,
    '--superadmin-surface': activeTheme.surface,
    '--superadmin-border': activeTheme.border,
    '--superadmin-accent': activeTheme.accent,
  };

  for (const [k, v] of Object.entries(vars)) {
    if (v) html.style.setProperty(k, v);
    else html.style.removeProperty(k);
  }
}

function GlobalThemeLoader() {
  const { user } = useAuth();
  const [location] = useLocation();
  const [themeVersion, setThemeVersion] = useState(0);

  useEffect(() => {
    const onThemeUpdated = () => setThemeVersion((v) => v + 1);
    window.addEventListener('theme:superadmin:updated', onThemeUpdated);
    return () => window.removeEventListener('theme:superadmin:updated', onThemeUpdated);
  }, []);

  // Lire les configurations de localStorage de manière synchrone pendant le rendu
  let cfg: any = null;
  try {
    const raw = localStorage.getItem('theme:superadmin');
    cfg = raw ? JSON.parse(raw) : null;
  } catch (e) {
    cfg = null;
  }

  // Appliquer le thème directement lors du rendu pour éviter les flashs/FOUC au démarrage du système
  applyTheme(cfg, user, location);
  applyAppBrandingToDocument(cfg?.branding);
  applyTypographyToDocument(cfg?.typography, location);

  // Mettre à jour depuis la base de données de manière asynchrone
  useEffect(() => {
    // Ne pas tenter si hors-ligne : le thème localStorage suffit
    if (!navigator.onLine) return;
    (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/themes/active'), {
          cache: 'no-store',
          credentials: 'include',
        });
        if (res.ok) {
          const theme = await res.json();
          if (theme?.config) {
            localStorage.setItem('theme:superadmin', JSON.stringify(theme.config));
            setThemeVersion((v) => v + 1);
            window.dispatchEvent(new Event('theme:superadmin:updated'));
          }
        }
        // 401/403 ignorés silencieusement : le thème local est suffisant
      } catch (e) { /* Silencieux : le thème est un bonus, pas critique */ }
    })();
  }, []);

  return null;
}

function AppContent() {
  const { user } = useAuth();

  useEffect(() => {
    return initOtaUpdater();
  }, []);

  // Bloquer le menu contextuel et les raccourcis développeur
  // Sauf pour les administrateurs qui ont un accès complet
  // On attend que l'utilisateur soit chargé avant d'appliquer les restrictions
  const isAdmin = user?.role === 'admin';

  // Debug: afficher le rôle de l'utilisateur dans la console
  useEffect(() => {
    if (user) {
      console.log('🔐 Utilisateur connecté:', { role: user.role, isAdmin });
    }
  }, [user, isAdmin]);

  // Précharger silencieusement les pages SuperAdmin en arrière-plan dès la connexion
  // (aucun impact sur le chargement initial des autres utilisateurs)
  useEffect(() => {
    if (!(user as any)?.isSuperAdmin) return;
    const timer = setTimeout(() => {
      import("@/pages/SuperAdmin/AgentsPage").catch(() => {});
      import("@/pages/SuperAdmin/AffectationsPage").catch(() => {});
      import("@/pages/SuperAdmin/DomainesPage").catch(() => {});
      import("@/pages/SuperAdmin/RolesMetierPage").catch(() => {});
      import("@/pages/SuperAdmin/ThemePage").catch(() => {});
      import("@/pages/SuperAdmin/ApkHistoryPage").catch(() => {});
      import("@/pages/SuperAdmin/OtaChannelsPage").catch(() => {});
      import("@/pages/SuperAdmin/DatabaseExplorerPage").catch(() => {});
      import("@/pages/SuperAdmin/MessagesPage").catch(() => {});
      import("@/pages/SuperAdmin/SuperAdminProfilePage").catch(() => {});
      import("@/pages/ConfigSysteme/Accounts").catch(() => {});
      import("@/pages/ConfigSysteme/Settings").catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [(user as any)?.isSuperAdmin]);

  useDisableContextMenu(isAdmin);

  // Désactiver globalement le correcteur orthographique et Microsoft Edge Editor sur tous les champs de saisie
  useEffect(() => {
    const disableSpellcheck = (el: HTMLElement | null) => {
      if (!el) return;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable) {
        el.setAttribute('spellcheck', 'false');
        el.setAttribute('autocorrect', 'off');
        el.setAttribute('data-ms-editor', 'false');
        el.setAttribute('data-gramm', 'false');
        el.setAttribute('data-gramm_editor', 'false');
        el.setAttribute('data-enable-grammarly', 'false');
      }
    };
    const onFocusIn = (e: FocusEvent) => disableSpellcheck(e.target as HTMLElement | null);
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, []);

  // Marquer la racine HTML sur APK natif (Capacitor ou APK SCODI) pour les zones sûres, modales, toasts et Sonar SIG
  useEffect(() => {
    if (typeof document !== "undefined") {
      const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
      const isAnyApk =
        isCapacitorNative() ||
        isChasseAPK() ||
        isCitesAPK() ||
        /AlerteAPK|ReboisementAPK/i.test(ua);
      document.documentElement.classList.toggle("scodi-apk-native", isAnyApk);
    }
  }, []);

  // Masquer le splashscreen HTML une fois que React est chargé
  useEffect(() => {
    // Détection stricte du domaine APK (SN e-CITES, SN Chasse, EF Alerte)
    const isCitesApk = isCitesAPK();
    const isAlerteApk =
      !isCitesApk &&
      typeof window !== 'undefined' &&
      (window.location.search.includes('isApk=true') ||
        navigator.userAgent.includes('AlerteAPK') ||
        (typeof (window as any).Capacitor !== 'undefined' &&
          (window as any).Capacitor.isNativePlatform?.() &&
          !isChasseAPK()));

    if (isCitesApk) {
      try {
        localStorage.setItem('domain', 'CITES');
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[AppContent] Failed to set domain to CITES in localStorage', e);
      }
    } else if (isChasseAPK()) {
      try {
        localStorage.setItem('domain', 'CHASSE');
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[AppContent] Failed to set domain to CHASSE in localStorage', e);
      }
    } else if (isAlerteApk) {
      try {
        localStorage.setItem('domain', 'ALERTE');
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[AppContent] Failed to set domain to ALERTE in localStorage', e);
      }
    }

    // Démarrer le worker outbox 2 étapes du carnet uniquement hors APK CITES
    if (!isCitesApk) {
      startHarvestOutboxWorker();
    }

    // Attendre que l'application soit complètement montée
    const timer = setTimeout(() => {
      if (typeof window.hideSplashScreen === 'function') {
        window.hideSplashScreen();
      }
    }, 500); // Petit délai pour s'assurer que tout est rendu

    return () => clearTimeout(timer);
  }, []);

  return (
    <>
      <GlobalThemeLoader />
      <MobileStatusBarSync />
      <MobileDeepLinkBridge />
      <MobileBackButtonHandler />
      <AppearanceManager />
      <AppearanceDialog />
      <SuperAdminTwoFactorDialog />
      <NetworkStatusBanner />
      <Suspense fallback={<PageLoader />}>
        <Router />
      </Suspense>
      <Toaster />
      <OtaUpdatePrompt />
      <AppErrorDialog />
      <LogoutPendingGuardDialog />
      <DebugInfo />
    </>
  );
}

function MobileStatusBarSync() {
  const [location] = useLocation();
  const { user } = useAuth();

  useEffect(() => {
    const runSync = () => {
      void syncMobileStatusBar();
    };

    const rafId = window.requestAnimationFrame(runSync);
    const settleTimer = window.setTimeout(runSync, 180);

    const observer = new MutationObserver(() => {
      runSync();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      observer.disconnect();
    };
  }, [location, user?.id, user?.role]);

  return null;
}

function MobileDeepLinkBridge() {
  const [, setLocation] = useLocation();
  const { user, isLoading } = useAuth();
  const isAuthenticatedRef = useRef(false);

  useEffect(() => {
    isAuthenticatedRef.current = Boolean(user && !isLoading);
  }, [user, isLoading]);

  const navigateToResolvedDeepLink = (rawTarget: string | null | undefined) => {
    const normalized = normalizeDeepLinkUrl(rawTarget);
    if (!normalized) return;

    if (!isAuthenticatedRef.current) {
      // Conserver la cible en attente jusqu'à la fin de l'authentification (démarrage à froid)
      setPendingDeepLink(normalized);
      return;
    }

    // Consommer toute cible en attente pour éviter une double navigation
    consumePendingDeepLink();
    setLocation(normalized);

    // Si la cible concerne une alerte précise et que l'utilisateur est déjà sur /alerts, notifier la page
    try {
      const parsed = new URL(normalized, window.location.origin);
      const alertId = parsed.searchParams.get("alertId");
      if (parsed.pathname === "/alerts" && alertId) {
        window.dispatchEvent(new CustomEvent("scodi:alert-focus", { detail: { alertId } }));
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    initNativeDeepLinkListeners();

    // Capturer un Universal Link /alert/{id} ouvert directement dans la barre d'adresse ou en cold start
    if (typeof window !== "undefined" && /^\/alert\/[^/?#]+/i.test(window.location.pathname)) {
      const normalized = normalizeDeepLinkUrl(`${window.location.pathname}${window.location.search}`);
      if (normalized) {
        setPendingDeepLink(normalized);
      }
    }

    const handleScodiNavigate = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (typeof detail !== "string") return;
      navigateToResolvedDeepLink(detail);
    };

    window.addEventListener("scodi:navigate", handleScodiNavigate);
    return () => {
      window.removeEventListener("scodi:navigate", handleScodiNavigate);
    };
  }, [setLocation]);

  // Résoudre automatiquement un deep link en attente dès que l'authentification et le routeur sont prêts
  useEffect(() => {
    if (isLoading || !user) return;
    const pending = consumePendingDeepLink();
    if (!pending) return;

    const timer = window.setTimeout(() => {
      setLocation(pending);
      try {
        const parsed = new URL(pending, window.location.origin);
        const alertId = parsed.searchParams.get("alertId");
        if (parsed.pathname === "/alerts" && alertId) {
          window.dispatchEvent(new CustomEvent("scodi:alert-focus", { detail: { alertId } }));
        }
      } catch {
        // ignore
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [user?.id, isLoading, setLocation]);

  return null;
}

const MOBILE_ROOT_ENTRY_PATHS = new Set([
  "/",
  "/login",
  "/alerte",
  "/cites-login",
  "/reboisement",
  "/system-login",
]);

function MobileBackButtonHandler() {
  const [location] = useLocation();
  const { user } = useAuth();
  const locationRef = useRef(location);
  const userRef = useRef(user);
  const lastBackPressAtRef = useRef(0);

  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (!isCapacitorNative()) return;

    let listenerHandle: { remove: () => Promise<void> } | null = null;

    CapacitorApp.addListener("backButton", ({ canGoBack }) => {
      // 1. Fermer d'abord toute modale, alerte ou tiroir ouvert (hors verrouillage de session)
      if (!document.body.hasAttribute("data-session-locked")) {
        const openDialog = document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-scodi-drawer="open"]'
        );
        if (openDialog) {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })
          );
          window.dispatchEvent(new CustomEvent("scodi:close-drawer"));
          return;
        }
      }

      // 2. Fermer ensuite un panneau SIG ou contrôle cartographique ouvert
      const sigCloseEvent = new CustomEvent("scodi:close-sig-panel", { cancelable: true });
      window.dispatchEvent(sigCloseEvent);
      if (sigCloseEvent.defaultPrevented) {
        return;
      }

      // 3. Revenir à la page précédente si l'utilisateur n'est pas sur l'écran d'accueil principal
      const currentPath = (locationRef.current || "/").split("?")[0];
      const u = userRef.current as any;
      const homePath = u
        ? getHomePage(u.role, u.type, u.isSuperAdmin, u.isDefaultRole, u.isSupervisorRole, u).split("?")[0]
        : "/";
      const isOnHomeScreen =
        currentPath === homePath || MOBILE_ROOT_ENTRY_PATHS.has(currentPath);

      if (!isOnHomeScreen && (canGoBack || window.history.length > 1)) {
        window.history.back();
        return;
      }

      // 4. Écran d'accueil : double-tap pour quitter avec toast discret pendant 2 secondes
      const now = Date.now();
      if (now - lastBackPressAtRef.current < 2000) {
        void CapacitorApp.exitApp();
        return;
      }
      lastBackPressAtRef.current = now;
      sonnerToast("Appuyez à nouveau pour quitter", {
        id: "scodi-exit-hint",
        duration: 2000,
      });
    })
      .then((handle) => {
        listenerHandle = handle;
      })
      .catch(() => {});

    return () => {
      if (listenerHandle) {
        void listenerHandle.remove();
      }
    };
  }, []);

  return null;
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <WouterRouter hook={useOpaqueBrowserLocation} hrefs={formatOpaqueHref}>
          <AuthWrapper>
            <AlerteApkNotifications />
            <AppContent />
          </AuthWrapper>
        </WouterRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
