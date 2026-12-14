import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { useToast } from "@/hooks/use-toast";
import { useAppearanceStore } from "@/stores/useAppearanceStore";
import { isElectronDesktop } from "@/utils/environment";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, PawPrint, RefreshCw, Settings, SlidersHorizontal, User } from "lucide-react";
import { useEffect, useState } from "react";
import { MdLogout, MdMenu } from 'react-icons/md';
import { useLocation } from "wouter";

interface HeaderProps {
  hideMenuToggle?: boolean;
  isPilotage?: boolean;
}

export default function Header({ hideMenuToggle = false, isPilotage = false }: HeaderProps) {
  const { logout, user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { isMenuPageVisible } = useNavMenuPolicy();
  const openAppearancePanel = useAppearanceStore((s) => s.openPanel);
  const [showRefresh, setShowRefresh] = useState<boolean>(true);
  const [showLogout, setShowLogout] = useState<boolean>(true);

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;
  const isDesktopApp = isElectronDesktop();
  const canOpenAppearance = isSuperAdmin || isMenuPageVisible('appearance');

  // Écouter les événements globaux pour masquer/afficher le bouton Actualiser
  useEffect(() => {
    const hide = () => setShowRefresh(false);
    const show = () => setShowRefresh(true);
    window.addEventListener('hide-refresh', hide as EventListener);
    window.addEventListener('show-refresh', show as EventListener);
    return () => {
      window.removeEventListener('hide-refresh', hide as EventListener);
      window.removeEventListener('show-refresh', show as EventListener);
    };
  }, []);

  // Écouter les événements globaux pour masquer/afficher le bouton Déconnexion
  useEffect(() => {
    const hide = () => setShowLogout(false);
    const show = () => setShowLogout(true);
    window.addEventListener('hide-logout', hide as EventListener);
    window.addEventListener('show-logout', show as EventListener);
    return () => {
      window.removeEventListener('hide-logout', hide as EventListener);
      window.removeEventListener('show-logout', show as EventListener);
    };
  }, []);

  // Fonction pour rafraîchir toutes les données
  const handleRefreshAll = async () => {
    // Animation de chargement
    const refreshButton = document.getElementById('refresh-button');
    if (refreshButton) {
      refreshButton.classList.add('animate-spin');
    }

    try {
      // Rafraîchir toutes les requêtes
      await queryClient.refetchQueries();

      window.dispatchEvent(new CustomEvent('refresh-map-data'));

      toast({
        title: "Actualisation réussie",
        description: "Toutes les données ont été mises à jour",
        variant: "default",
      });
    } catch (error) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
      toast({
        title: "Erreur d'actualisation",
        description: "Impossible de mettre à jour les données",
        variant: "destructive",
       });
    } finally {
      // Arrêter l'animation
      if (refreshButton) {
        refreshButton.classList.remove('animate-spin');
      }
    }
  };

  // Fonction pour ouvrir/fermer la sidebar depuis le header
  const toggleSidebar = () => {
    // On émet un événement personnalisé pour communiquer avec MainLayout
    window.dispatchEvent(new CustomEvent('toggle-sidebar'));
  };

  const isLightPilotageHeader = isPilotage && !isSuperAdmin;

  return (
    <header
      id="app-header"
      className={`${
        isSuperAdmin
          ? 'bg-[#131b2e] text-white'
          : isLightPilotageHeader
            ? 'bg-gradient-to-r from-emerald-100 via-green-100 to-emerald-100 text-emerald-950 border-b-2 border-emerald-300 shadow-xs'
            : 'bg-[#0b6b3a] text-white'
      } px-2 sm:px-4 py-1 sm:py-1.5 flex justify-between items-center fixed w-full z-[210] top-0`}
    >
      <div className="flex items-center">
        {/* Bouton hamburger pour mobile uniquement */}
        {!hideMenuToggle && (
          <button
            className="md:hidden text-white bg-white/15 hover:bg-white/25 rounded-t-sm rounded-b-md p-0.5 mr-1 flex items-center justify-center transition-colors shadow-sm"
            onClick={toggleSidebar}
            aria-label="Menu"
          >
            <MdMenu className="text-lg leading-none" />
          </button>
        )}

        {/* Drapeau visible en mode mobile (à côté du menu) - non cliquable */}
        <div className="flex md:hidden items-center mr-1" aria-hidden>
          <img
            src="/assets/Flag_of_Senegal.svg"
            alt="Drapeau du Sénégal"
            width="24"
            height="16"
            className="block"
            draggable={false}
          />
        </div>

        {/* Bouton avec le drapeau du Sénégal pour desktop (ne doit pas ouvrir la sidebar) */}
        <button
          className="hidden md:flex text-white bg-transparent border-none cursor-default mr-2 items-center shrink-0"
          onClick={(e) => e.stopPropagation()}
          aria-label="Drapeau du Sénégal"
          type="button"
        >
          <img src="/assets/Flag_of_Senegal.svg" alt="Drapeau du Sénégal" width="30" height="24" className="header-flag-img mr-2 transition-all" />
        </button>

        <div className="leading-snug py-0.5">
          <h1 className="uppercase text-[9px] sm:text-xs font-semibold leading-tight">République du Sénégal</h1>
          <p className="header-ministry-line2 uppercase text-[7px] sm:text-[10px] leading-tight whitespace-normal break-words">
            Ministère de l&apos;Environnement
            <br className="md:hidden" />
            {' '}et de la Transition Écologique
          </p>
          <p className="header-ministry-line3 uppercase text-[9px] leading-tight hidden sm:block">Direction des Eaux et Forêts, Chasse et Conservation des Sols</p>
        </div>
      </div>

      {/* Titre centré dynamique selon le rôle */}
      <div className="absolute left-1/2 -translate-x-1/2 hidden md:flex items-center justify-center pointer-events-none">
        <div
          className={`header-center-pill flex items-center gap-2 px-3.5 py-1.5 rounded-full border backdrop-blur-sm transition-all ${
            isLightPilotageHeader
              ? 'bg-white/85 border-emerald-300 text-emerald-950 shadow-xs'
              : 'bg-black/20 border-white/10'
          }`}
        >
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
              isLightPilotageHeader ? 'bg-emerald-100' : 'bg-white/20'
            }`}
          >
            {isSuperAdmin ? (
              <Settings className="w-4 h-4 text-white" />
            ) : (
                <img src="/assets/logoprojets/Sans fond_Scodi/android-chrome-512x512.png" alt="Logo Scodi" className="h-6 w-6 object-contain" />
            )}
          </div>
          <div className="leading-tight">
            <div className="font-bold text-[11px] sm:text-xs tracking-wide uppercase">
              {isSuperAdmin ? "Super-Administrateur Central" : isPilotage ? "Pilotage Territorial" : "Gestion de la Faune"}
            </div>
            <div
              className={`header-pill-subtitle text-[9px] sm:text-[10px] font-medium ${
                isSuperAdmin
                  ? 'text-teal-200 opacity-90'
                  : isLightPilotageHeader
                    ? 'text-emerald-700'
                    : 'text-green-100 opacity-90'
              }`}
            >
              {isSuperAdmin ? "Système de Contrôle et de Digitalisation" : isPilotage ? "Tableau de bord KPI" : "Division FAUNE"}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 z-[101] relative">
        {isDesktopApp && user ? (() => {
          const fullName = [
            user.grade ? String(user.grade).trim() : "",
            `${user.firstName ?? ""} ${typeof user.lastName === "string" ? user.lastName.toUpperCase() : ""}`.trim(),
          ]
            .filter(Boolean)
            .join(" ") || user.username || "Utilisateur";
          const initials = `${(user.firstName || user.username || "U").charAt(0)}${(user.lastName || "").charAt(0)}`.toUpperCase();
          const roleSubtitle = isSuperAdmin
            ? "Super-Administrateur"
            : user.roleMetierLabel ||
              (user.role === "admin"
                ? "Administrateur"
                : user.role === "agent" && user.type === "secteur"
                  ? "Agent Secteur"
                  : user.role === "agent"
                    ? "Agent Régional"
                    : user.role === "sub-agent"
                      ? "Agent Secteur"
                      : user.role === "hunting-guide"
                        ? "Guide de Chasse"
                        : user.role === "amodiataire"
                          ? "Amodiataire"
                          : user.role === "hunter"
                            ? "Chasseur"
                            : "");

          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={`${fullName}${roleSubtitle ? ` — ${roleSubtitle}` : ""}`}
                  aria-label="Menu du compte"
                  className="relative flex items-center justify-center w-9 h-9 rounded-full bg-white/95 hover:bg-white text-slate-700 border-2 border-white/70 shadow-sm transition-transform active:scale-95 focus:outline-none shrink-0"
                >
                  <span className="text-xs font-bold tracking-tight text-emerald-900 select-none">
                    {initials}
                  </span>
                  <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-slate-100 border border-white flex items-center justify-center shadow-xs">
                    <ChevronDown className="w-2.5 h-2.5 text-slate-800 stroke-[2.5]" />
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-64 z-[260] rounded-xl p-1.5">
                <div className="px-2.5 py-2 flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs shrink-0">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{fullName}</div>
                    {roleSubtitle && (
                      <div className="text-[11px] text-slate-500 truncate">{roleSubtitle}</div>
                    )}
                  </div>
                </div>
                <DropdownMenuSeparator />
                {!isSuperAdmin && (
                  <DropdownMenuItem
                    onSelect={() => setLocation('/profile')}
                    className="gap-2 cursor-pointer rounded-lg text-xs"
                  >
                    <User className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                    <span>Mon Profil</span>
                  </DropdownMenuItem>
                )}
                {canOpenAppearance && (
                  <DropdownMenuItem
                    onSelect={() => openAppearancePanel()}
                    className="gap-2 cursor-pointer rounded-lg text-xs"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>Apparence</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {showLogout && (
                  <DropdownMenuItem
                    onSelect={() => logout()}
                    className="gap-2 cursor-pointer rounded-lg text-xs font-semibold text-red-600 focus:text-red-700 focus:bg-red-50"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" />
                    <span>Déconnexion</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })() : (
          <>
            {showRefresh && (
              <Button
                variant="outline"
                size="sm"
                className={`flex items-center ${
                  isSuperAdmin
                    ? 'bg-[#222a3d] text-teal-300 hover:bg-[#2d3449] border-[#3d4947]'
                    : isLightPilotageHeader
                      ? 'bg-white text-emerald-800 hover:bg-emerald-50 border-emerald-300'
                      : 'bg-white text-[#0b6b3a] hover:bg-gray-100'
                } px-2 sm:px-3`}
                onClick={handleRefreshAll}
              >
                <RefreshCw id="refresh-button" className="h-4 w-4 mr-1" />
                <span className="hidden sm:inline">Actualiser</span>
              </Button>
            )}
            {/* Identité de l'utilisateur entre Actualiser et Déconnexion */}
            {user && !isSuperAdmin && (() => {
              const displayName = [
                user.grade ? String(user.grade).trim() : "",
                `${user.firstName ?? ""} ${typeof user.lastName === "string" ? user.lastName.toUpperCase() : ""}`.trim(),
              ]
                .filter(Boolean)
                .join(" ");
              const roleSubtitle =
                user.roleMetierLabel ||
                (user.role === "admin"
                  ? "Administrateur"
                  : user.role === "agent" && user.type === "secteur"
                    ? "Agent Secteur"
                    : user.role === "agent"
                      ? "Agent Régional"
                      : user.role === "sub-agent"
                        ? "Agent Secteur"
                        : user.role === "hunting-guide"
                          ? "Guide de Chasse"
                          : user.role === "amodiataire"
                            ? "Amodiataire"
                            : user.role === "hunter"
                              ? "Chasseur"
                              : "");
              return (
                <div
                  className={`hidden sm:inline-flex items-center gap-2 rounded-full pl-1.5 pr-3.5 py-1 text-left whitespace-nowrap ${
                    isLightPilotageHeader
                      ? 'bg-white text-emerald-900 border border-emerald-300'
                      : 'bg-green-50 text-green-700 border border-green-200/80'
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                      isLightPilotageHeader
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-green-100 text-green-700'
                    }`}
                  >
                    <User className="h-3.5 w-3.5" aria-hidden />
                  </div>
                  <div className="leading-tight min-w-0">
                    <div
                      className={`text-xs font-semibold whitespace-nowrap truncate max-w-[200px] ${
                        isLightPilotageHeader ? 'text-emerald-950' : 'text-green-800'
                      }`}
                    >
                      {displayName}
                    </div>
                    {roleSubtitle && (
                      <div
                        className={`text-[10px] whitespace-nowrap truncate max-w-[200px] ${
                          isLightPilotageHeader ? 'text-emerald-700/80' : 'text-green-700/80'
                        }`}
                      >
                        {roleSubtitle}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {showLogout && (
              <Button
                variant="destructive"
                size="sm"
                className={`flex items-center px-2 sm:px-3 ${isSuperAdmin ? 'bg-amber-600 hover:bg-amber-700 text-white' : ''}`}
                onClick={logout}
              >
                <MdLogout className="text-sm mr-1" />
                <span className="hidden sm:inline">Déconnexion</span>
              </Button>
            )}
          </>
        )}
      </div>
    </header>
  );
}
