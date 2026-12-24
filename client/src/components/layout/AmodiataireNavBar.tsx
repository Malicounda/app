import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import LicenseDialog from "@/components/layout/LicenseDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useUnreadMessagesCount } from "@/lib/hooks/useUnreadMessages";
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  Info,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  RefreshCw,
  User,
  UserCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";

interface AmodiataireNavBarProps {
  smsChatOpen?: boolean;
}

export default function AmodiataireNavBar({ smsChatOpen = false }: AmodiataireNavBarProps) {
  const [location, setLocation] = useLocation();
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const displayUserName =
    `${user?.firstName ?? ""} ${typeof user?.lastName === "string" ? user.lastName.toUpperCase() : ""}`.trim() ||
    user?.username ||
    "Amodiataire";

  const { data: unreadAlertsData } = useUnreadNotificationsCount();
  const unreadAlerts = unreadAlertsData?.count ?? 0;
  const { data: unreadMessagesData } = useUnreadMessagesCount();
  const unreadMessages = unreadMessagesData?.total ?? 0;

  const handleRefreshAll = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await queryClient.refetchQueries();
      window.dispatchEvent(new CustomEvent("refresh-map-data"));
      toast({
        title: "Actualisation réussie",
        description: "Toutes les données ont été mises à jour.",
      });
    } catch {
      toast({
        title: "Erreur d'actualisation",
        description: "Impossible de mettre à jour les données.",
        variant: "destructive",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const navItems = [
    {
      path: "/amodiataire",
      label: "Mon Espace",
      shortLabel: "Espace",
      icon: LayoutDashboard,
      badge: 0,
      match: (loc: string) => loc === "/amodiataire" || loc === "/amodiataires",
    },
    {
      path: "/map",
      label: "Ma Carte",
      shortLabel: "Carte",
      icon: MapIcon,
      badge: 0,
      match: (loc: string) => loc.startsWith("/map"),
    },
    {
      path: "/sms",
      label: "Messagerie",
      shortLabel: "SMS",
      icon: MessageSquare,
      badge: unreadMessages,
      match: (loc: string) => loc === "/sms",
    },
    {
      path: "/alerts",
      label: "Alertes",
      shortLabel: "Alertes",
      icon: Bell,
      badge: unreadAlerts,
      match: (loc: string) => loc === "/alerts",
    },
    {
      path: "/profile",
      label: "Mon Profil",
      shortLabel: "Profil",
      icon: UserCircle,
      badge: 0,
      match: (loc: string) => loc === "/profile",
    },
  ];

  return (
    <>
      {/* Entête unique verte institutionnelle et barre de navigation unifiée Amodiataire */}
      <header
        id="app-header"
        aria-label="Navigation Espace Amodiataire"
        className="shrink-0 h-12 w-full flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-5 lg:px-6 bg-gradient-to-r from-[#005a1e] via-[#006b24] to-[#005a1e] text-white border-b border-emerald-950/40 shadow-sm z-[95]"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        {/* Gauche : Drapeau du Sénégal + Identité Espace Amodiataire */}
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/assets/Flag_of_Senegal.svg"
            alt="Drapeau du Sénégal"
            width={28}
            height={19}
            className="w-7 h-[19px] object-cover rounded-[2px] shadow-xs shrink-0"
            draggable={false}
          />
          <span className="text-xs sm:text-sm font-bold tracking-tight text-white whitespace-nowrap">
            Espace Amodiataire
          </span>
        </div>

        {/* Centre : Onglets de navigation haute visibilité (blanc & doré sur fond vert) */}
        <nav
          aria-label="Menu principal Amodiataire"
          className="hidden sm:flex items-center h-full gap-1 overflow-x-auto no-scrollbar"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match(location);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => setLocation(item.path)}
                aria-current={active ? "page" : undefined}
                className={`relative h-full inline-flex items-center gap-2 px-3.5 lg:px-4 text-[13px] whitespace-nowrap transition-all focus-visible:outline-none ${
                  active
                    ? "text-amber-300 font-semibold bg-white/15"
                    : "text-white/90 font-medium hover:text-white hover:bg-white/10"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    active ? "text-amber-300" : "text-white/90"
                  }`}
                />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none shadow-xs">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-2 right-2 h-[3px] rounded-t-full bg-amber-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Droite : Actualiser + Menu Identité (En ligne, À propos, Déconnexion) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={refreshing}
            title="Actualiser les données"
            aria-label="Actualiser les données"
            className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-white/25 bg-white hover:bg-emerald-50 text-[#005a1e] text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">Actualiser</span>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Menu du compte"
                title={displayUserName}
                className="inline-flex items-center gap-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 pl-1 pr-2.5 py-0.5 text-left text-white transition-colors focus:outline-none focus:ring-2 focus:ring-amber-300/60 shrink-0"
              >
                <div className="w-7 h-7 rounded-full bg-white/20 text-white flex items-center justify-center shrink-0">
                  <User className="h-3.5 w-3.5" aria-hidden />
                </div>
                <div className="hidden sm:block leading-tight min-w-0">
                  <div className="text-xs font-semibold text-white whitespace-nowrap truncate max-w-[160px]">
                    {displayUserName}
                  </div>
                  <div className="text-[10px] text-emerald-100/90 whitespace-nowrap truncate max-w-[160px]">
                    Amodiataire
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-white/90 shrink-0" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={8}
              className="w-52 z-[260] rounded-xl p-1.5 shadow-lg border border-slate-200"
            >
              <div className="px-2.5 py-2 space-y-1.5">
                <div className="sm:hidden min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">{displayUserName}</div>
                  <div className="text-[11px] text-slate-500 truncate">Amodiataire</div>
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    isOnline
                      ? "border-emerald-200/90 bg-emerald-50/90 text-emerald-700"
                      : "border-red-200/90 bg-red-50/90 text-red-700"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isOnline ? "bg-emerald-500" : "bg-red-500"
                    }`}
                    aria-hidden
                  />
                  <span>{isOnline ? "En ligne" : "Hors ligne"}</span>
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setLicenseOpen(true)}
                className="gap-2 cursor-pointer rounded-lg text-xs"
              >
                <Info className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                <span>À propos</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => logout()}
                className="gap-2 cursor-pointer rounded-lg text-xs font-semibold text-red-600 focus:text-red-700 focus:bg-red-50"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span>Déconnexion</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <LicenseDialog isOpen={licenseOpen} onClose={() => setLicenseOpen(false)} />

      {/* Barre fixe inférieure (Mobile uniquement) */}
      {!smsChatOpen && (
        <nav
          aria-label="Navigation mobile Amodiataire"
          className="sm:hidden fixed bottom-0 left-0 right-0 z-[110] bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-4px_16px_rgba(15,23,42,0.08)]"
          style={{ paddingBottom: "var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))" }}
        >
          <div className="grid grid-cols-5 h-14">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = item.match(location);
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => setLocation(item.path)}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? "text-emerald-700" : "text-slate-500"
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-3 right-3 h-[2.5px] rounded-b-full bg-emerald-600"
                    />
                  )}
                  <span className="relative">
                    <Icon className="h-[18px] w-[18px]" />
                    {item.badge > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 inline-flex items-center justify-center min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-bold leading-none">
                        {item.badge > 9 ? "9+" : item.badge}
                      </span>
                    )}
                  </span>
                  <span className={`text-[10px] leading-tight ${active ? "font-semibold" : "font-medium"}`}>
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </>
  );
}
