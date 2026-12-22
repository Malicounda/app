import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import CitesProfileDrawer from '@/pages/Cites/CitesProfileDrawer';
import type { CitesReferenceItem } from '@shared/cites';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronDown,
  Globe,
  LogOut,
  MessageSquare,
  RefreshCw,
  User,
} from 'lucide-react';
import React, { useState } from 'react';
import { Link } from 'wouter';
import { getHomePage, isUserSuperAdmin } from '@/utils/navigation';
import { toast } from 'sonner';

interface CitesLayoutProps {
  children: React.ReactNode;
  bottomNav?: React.ReactNode;
  lockMobileViewport?: boolean;
  onOpenSms?: () => void;
  unreadSmsCount?: number;
  myProfile?: {
    photoData?: string | null;
    pendingPhotoData?: string | null;
    photoStatus?: string;
  } | null;
  portalLogoData?: string | null;
  isApplicantOnly?: boolean;
  applicantProfile?: any | null;
  identityDocTypes?: CitesReferenceItem[];
  profileOpen?: boolean;
  onProfileOpenChange?: (open: boolean) => void;
  onProfileUpdated?: () => void;
}

export default function CitesLayout({
  children,
  bottomNav,
  lockMobileViewport = false,
  onOpenSms,
  unreadSmsCount = 0,
  myProfile,
  portalLogoData,
  isApplicantOnly = false,
  applicantProfile = null,
  identityDocTypes = [],
  profileOpen: controlledProfileOpen,
  onProfileOpenChange,
  onProfileUpdated,
}: CitesLayoutProps) {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const isSA = isUserSuperAdmin(user);
  const storedDomain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
  const returnHomePath =
    !isSA && storedDomain && storedDomain !== 'CITES'
      ? getHomePage(
          user?.role,
          user?.type,
          false,
          Boolean((user as any)?.isDefaultRole),
          Boolean((user as any)?.isSupervisorRole),
          user
        )
      : null;

  const [internalProfileOpen, setInternalProfileOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const profileOpen = controlledProfileOpen !== undefined ? controlledProfileOpen : internalProfileOpen;
  const setProfileOpen = (next: boolean) => {
    if (onProfileOpenChange) onProfileOpenChange(next);
    else setInternalProfileOpen(next);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cites'] }),
        new Promise((resolve) => setTimeout(resolve, 650)),
      ]);
      toast.success('Données e-CITES actualisées.');
    } catch {
      toast.error("Impossible d'actualiser les données.");
    } finally {
      setRefreshing(false);
    }
  };

  const displayName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.username ||
    'Utilisateur';

  const avatarSrc = myProfile?.photoData || null;
  const needsIdentityAttention = Boolean(
    isApplicantOnly && applicantProfile && !applicantProfile?.identityStatus?.complete
  );

  return (
    <div className="h-[100dvh] overflow-hidden w-full max-w-full flex flex-col bg-slate-50">
      <div
        className="shrink-0 z-30 bg-teal-900 text-white shadow-sm border-b border-teal-800"
        style={{ paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))' }}
      >
        {/* Bandeau tricolore Sénégal */}
        <div className="h-1 w-full flex shrink-0">
          <div className="flex-1 bg-[#00853F]" />
          <div className="flex-1 bg-[#FDEF42]" />
          <div className="flex-1 bg-[#E31B23]" />
        </div>

        <header
          style={{
            paddingLeft: 'var(--app-safe-left)',
            paddingRight: 'var(--app-safe-right)',
          }}
        >
          <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <img
                src="/assets/Flag_of_Senegal.svg"
                alt="Drapeau du Sénégal"
                className="w-7 h-5 sm:w-8 sm:h-6 rounded-sm shadow-sm shrink-0 object-cover"
              />
              <div className="border-l border-white/20 pl-2 sm:pl-2.5 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="hidden sm:inline text-[11px] uppercase tracking-wider font-semibold text-teal-200 truncate">
                    République du Sénégal - DEFCCS
                  </span>
                  <Badge className="bg-teal-700/90 text-white border-teal-500/50 text-[10px] px-1.5 py-0 whitespace-nowrap shrink-0">
                    {portalLogoData ? (
                      <img src={portalLogoData} alt="" className="w-3.5 h-3.5 mr-1 object-contain rounded-xs" />
                    ) : (
                      <Globe className="w-3 h-3 mr-1" />
                    )}
                    e-CITES
                  </Badge>
                </div>
                <h1 className="text-[11px] sm:text-sm font-bold text-white truncate">
                  <span className="sm:hidden">Permis CITES - Sénégal</span>
                  <span className="hidden sm:inline">Système de Délivrance Informatisée des Permis CITES</span>
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {isSA && (
                <Link href="/superadmin/agents">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-teal-100 hover:text-white hover:bg-teal-800 h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap shrink-0"
                    title="Retour SuperAdmin"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 sm:mr-1" />
                    <span className="hidden sm:inline">SuperAdmin</span>
                  </Button>
                </Link>
              )}

              {returnHomePath && returnHomePath !== '/cites' && (
                <Link href={returnHomePath}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-teal-100 hover:text-white hover:bg-teal-800 h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap shrink-0"
                    title="Retour"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 sm:mr-1" />
                    <span className="hidden sm:inline">Retour</span>
                  </Button>
                </Link>
              )}

              {onOpenSms && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onOpenSms}
                  className={`${bottomNav ? 'hidden md:inline-flex' : 'inline-flex'} relative text-teal-100 hover:text-white hover:bg-teal-800 h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap shrink-0`}
                  title="Messagerie SMS e-CITES"
                >
                  <MessageSquare className="w-3.5 h-3.5 sm:mr-1" />
                  <span className="hidden sm:inline">SMS</span>
                  {unreadSmsCount > 0 && (
                    <span className="ml-1 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">
                      {unreadSmsCount > 99 ? '99+' : unreadSmsCount}
                    </span>
                  )}
                </Button>
              )}

              <Button
                variant="ghost"
                size="sm"
                disabled={refreshing}
                onClick={handleRefresh}
                className="text-teal-100 hover:text-white hover:bg-teal-800 h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap shrink-0"
                title="Actualiser"
                aria-label="Actualiser"
              >
                <RefreshCw className={`w-3.5 h-3.5 sm:mr-1 ${refreshing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{refreshing ? 'Actualisation...' : 'Actualiser'}</span>
              </Button>

              {/* Menu compte unifié (Profil + Photo + Mot de passe + Déconnexion) */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="relative bg-teal-950/70 hover:bg-teal-950 text-white border border-teal-600/60 h-8 pl-1.5 pr-1.5 sm:pr-2 text-xs gap-1 sm:gap-1.5 whitespace-nowrap shrink-0"
                    aria-label="Menu du compte"
                  >
                    {needsIdentityAttention && (
                      <span
                        className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-teal-900"
                        title="Profil d'identité à compléter"
                      />
                    )}
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={displayName}
                        className="w-5 h-5 rounded-full object-cover shrink-0 border border-white/30"
                      />
                    ) : (
                      <span className="w-5 h-5 rounded-full bg-emerald-500/25 text-emerald-200 flex items-center justify-center shrink-0">
                        <User className="w-3 h-3" />
                      </span>
                    )}
                    <span className="hidden sm:inline max-w-[140px] truncate font-medium">{displayName}</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-80 shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 max-w-[calc(100vw-1rem)]">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-0.5">
                      <p className="text-sm font-semibold text-slate-900 truncate">{displayName}</p>
                      <p className="text-[11px] text-slate-500 truncate">{user?.email || user?.username}</p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setProfileOpen(true)} className="cursor-pointer">
                    <User className="w-4 h-4 mr-2 text-teal-700" />
                    <span>Mon profil</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      queryClient.removeQueries({ queryKey: ['cites'] });
                      logout();
                    }}
                    className="cursor-pointer text-red-600 focus:text-red-700 focus:bg-red-50"
                  >
                    <LogOut className="w-4 h-4 mr-2" />
                    <span>Déconnexion</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>
      </div>

      <div
        className={`flex-1 min-h-0 w-full overflow-x-hidden ${
          lockMobileViewport
            ? 'flex flex-col overflow-hidden md:block md:overflow-y-auto md:overscroll-y-contain'
            : 'overflow-y-auto overscroll-y-contain'
        }`}
      >
        <main
          className={`w-full max-w-[1440px] mx-auto px-3 sm:px-6 pt-2.5 sm:pt-5 min-w-0 ${
            lockMobileViewport
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden pb-0 md:block md:flex-none md:overflow-visible md:pb-5'
              : bottomNav
                ? 'pb-[calc(5.25rem+var(--app-safe-bottom))] md:pb-5'
                : 'pb-[calc(1.25rem+var(--app-safe-bottom))] md:pb-5'
          }`}
          style={{
            paddingLeft: 'max(0.75rem, var(--app-safe-left))',
            paddingRight: 'max(0.75rem, var(--app-safe-right))',
          }}
        >
          {children}
        </main>
      </div>

      {bottomNav && (
        <nav
          aria-label="Navigation principale e-CITES"
          className={`md:hidden ${
            lockMobileViewport ? 'shrink-0 relative' : 'fixed inset-x-0 bottom-0'
          } z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_rgba(15,23,42,0.07)]`}
          style={{
            paddingBottom: 'max(0.35rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
            paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
            paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
          }}
        >
          {bottomNav}
        </nav>
      )}

      {/* Panneau latéral coulissant de gauche à droite : Mon profil e-CITES + KYC pièce d'identité */}
      <CitesProfileDrawer
        open={profileOpen}
        onOpenChange={setProfileOpen}
        myProfile={myProfile}
        isApplicantOnly={isApplicantOnly}
        applicantProfile={applicantProfile}
        identityDocTypes={identityDocTypes}
        onProfileUpdated={onProfileUpdated}
      />
    </div>
  );
}
