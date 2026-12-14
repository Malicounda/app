import { useAuth } from "@/contexts/AuthContext";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { CampaignStatusBanner } from "@/components/campaign/CampaignStatusBanner";
import { DashboardIcon, TaxesIcon } from "@/components/icons/CustomIcons";
import { useUnreadMessagesCount } from "@/lib/hooks/useUnreadMessages";
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import { apiRequest } from "@/lib/queryClient";
import { useQuery } from "@tanstack/react-query";
import {
    Bell, FilePlus2,
    FileText,
    History,
    MessageSquare,
    Settings,
    UserCircle,
    Users
} from "lucide-react";
import { useLocation } from "wouter";

export default function Navbar() {
  const [location, navigate] = useLocation();
  const { user } = useAuth();
  const { isPathAllowed } = useNavMenuPolicy();
  const { data: unreadAlertsData } = useUnreadNotificationsCount();
  const unreadAlerts = unreadAlertsData?.count ?? 0;
  const { data: unreadMessagesData } = useUnreadMessagesCount();
  const unreadMessages = unreadMessagesData?.total ?? 0;

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;

  const { data: activeCampaign } = useQuery<any>({
    queryKey: ["/api/settings/campaign"],
    queryFn: () => apiRequest({ url: "/api/settings/campaign", method: "GET" }),
    enabled: Boolean(user && !isSuperAdmin),
    staleTime: 30_000,
  });

  // Normaliser le rôle utilisateur pour la sélection de menu (insensible à la casse/accents/underscores)
  const normalizedRole = (user?.role || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\s]+/g, '-');

  const isActive = (path: string) => {
    return location === path;
  };

  const adminNavItems = [
    { path: "/admin", label: "Tableau de Bord", icon: <DashboardIcon className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/hunters", label: "Chasseurs", icon: <Users className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/permits", label: "Permis", icon: <FileText className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sms", label: "SMS", icon: <MessageSquare className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/history", label: "Historique", icon: <History className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
  ];

  const regionalAgentNavItems = [
    { path: "/regional", label: "Tableau de Bord", icon: <DashboardIcon className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/hunters", label: "Chasseurs", icon: <Users className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/permits", label: "Permis", icon: <FileText className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/taxes", label: "Taxes d'Abattage", icon: <TaxesIcon className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/regional-sms", label: "SMS", icon: <MessageSquare className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/history", label: "Historique", icon: <History className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
  ];

  const sectorAgentNavItems = [
    { path: "/sector", label: "Tableau de Bord", icon: <DashboardIcon className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sector-hunters", label: "Chasseurs", icon: <Users className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sector-permits", label: "Permis", icon: <FileText className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/taxes", label: "Taxes d'Abattage", icon: <TaxesIcon className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sector-sms", label: "SMS", icon: <MessageSquare className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/history", label: "Historique", icon: <History className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
  ];

  const hunterNavItems = [
    { path: "/profile", label: "Mon Profil", icon: <UserCircle className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/permit-request", label: "Demande Permis", icon: <FilePlus2 className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sms", label: "Messagerie", icon: <MessageSquare className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
  ];

  // Guide items de navigation (similaires aux chasseurs mais sans tableau de bord)
  const guideNavItems = [
    { path: "/profile", label: "Mon Profil", icon: <UserCircle className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/sms", label: "Messagerie", icon: <MessageSquare className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className="h-4 w-4 md:h-[18px] md:w-[18px] shrink-0" /> },
  ];

  // Sélectionner les éléments de navigation en fonction du rôle normalisé
  let navItems;
  if (normalizedRole === "hunter") {
    navItems = hunterNavItems;
  } else if (normalizedRole.includes("guide")) {
    navItems = guideNavItems;
  } else if (
    normalizedRole === "sub-agent" ||
    normalizedRole.includes("agent-secteur") ||
    normalizedRole.includes("secteur") ||
    user?.type === "secteur"
  ) {
    navItems = sectorAgentNavItems;
  } else if (
    normalizedRole === "agent" ||
    normalizedRole.includes("regional") ||
    user?.type === "regional"
  ) {
    navItems = regionalAgentNavItems;
  } else {
    // Par défaut: administrateur ou autres rôles assimilés
    navItems = isSuperAdmin ? [] : adminNavItems;
  }

  navItems = navItems.filter((item) => isPathAllowed(item.path));

  return (
    <nav className="sticky top-0 z-50 w-full bg-[#e9edf3] pt-2.5 pb-1.5 px-2 sm:px-4">
      <div className="w-full max-w-[1600px] mx-auto">
        <div className="flex justify-between items-center gap-2">
          <div className="hidden lg:flex items-center shrink-0 min-w-0 max-w-[340px]">
            {!isSuperAdmin && navItems.length > 0 && activeCampaign && (
              <CampaignStatusBanner campaign={activeCampaign} fallbackToDefaultText compact />
            )}
          </div>
          <div className="w-full lg:w-auto flex-1 lg:flex-initial overflow-x-auto no-scrollbar py-1 px-0.5">
            <ul className="flex w-full md:w-auto justify-around md:justify-center items-center gap-1.5 md:gap-2.5">
              {navItems.map((item) => {
                const active = isActive(item.path);
                const isAlerts = item.path === "/alerts";
                const isSms = item.path === "/sms" || item.path === "/regional-sms" || item.path === "/sector-sms";
                const badgeCount = isAlerts ? unreadAlerts : isSms ? unreadMessages : 0;
                return (
                <li key={item.path} className="shrink-0">
                  <button
                    type="button"
                    className={`relative inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 md:px-4 py-1.5 md:py-2 text-xs md:text-sm rounded-xl bg-white border-2 transition-all duration-150 active:border-amber-400 active:ring-2 active:ring-amber-300/60 active:scale-[0.98] focus-visible:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                      active
                        ? "border-amber-400 text-slate-950 font-semibold shadow-sm ring-2 ring-amber-300/45"
                        : "border-slate-200/80 text-slate-700 font-medium shadow-xs hover:text-slate-950 hover:border-amber-300/90 hover:shadow-sm"
                    }`}
                    onClick={() => navigate(item.path)}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                  >
                    <span className="flex items-center justify-center gap-1.5">
                      <span className={`relative flex items-center transition-colors ${active ? "text-amber-600" : "text-emerald-700"}`}>
                        {item.icon}
                        {badgeCount > 0 && (
                          <span className={`md:hidden absolute -top-2 -right-2 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold ${isAlerts ? 'bg-red-600 text-white' : 'bg-blue-600 text-white'}`}>
                            {badgeCount}
                          </span>
                        )}
                      </span>
                      <span className="hidden md:inline-flex items-center gap-1.5 whitespace-nowrap">
                        {item.label}
                        {isAlerts && unreadAlerts > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[18px] h-5 px-1.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-semibold tabular-nums">
                            {unreadAlerts}
                          </span>
                        )}
                        {isSms && unreadMessages > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[18px] h-5 px-1.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold tabular-nums">
                            {unreadMessages}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
                );
              })}
            </ul>
          </div>
          <div className="hidden md:flex flex-1 justify-end items-center gap-2">
            {normalizedRole === "admin" && isSuperAdmin && (
              <button
                type="button"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs md:text-sm font-medium rounded-xl bg-white transition-all duration-150 ${
                  isActive("/settings")
                    ? "border-2 border-amber-400 text-slate-950 shadow-sm ring-2 ring-amber-300/45"
                    : "border border-slate-200/90 text-slate-700 shadow-xs hover:border-amber-300/90 hover:text-slate-950"
                }`}
                onClick={() => navigate("/settings")}
              >
                <Settings className={`h-4 w-4 ${isActive("/settings") ? "text-amber-600" : "text-emerald-700"}`} />
                <span className="hidden md:inline">Paramètres</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
