import { useAuth } from "@/contexts/AuthContext";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { DashboardIcon, TaxesIcon } from "@/components/icons/CustomIcons";
import { useUnreadMessagesCount } from "@/lib/hooks/useUnreadMessages";
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import {
  Bell,
  FilePlus2,
  FileText,
  History,
  MessageSquare,
  UserCircle,
  Users,
} from "lucide-react";
import { useLocation } from "wouter";

interface NavbarProps {
  compact?: boolean;
}

export default function Navbar({ compact = false }: NavbarProps) {
  const [location, navigate] = useLocation();
  const { user } = useAuth();
  const { isPathAllowed } = useNavMenuPolicy();
  const { data: unreadAlertsData } = useUnreadNotificationsCount();
  const unreadAlerts = unreadAlertsData?.count ?? 0;
  const { data: unreadMessagesData } = useUnreadMessagesCount();
  const unreadMessages = unreadMessagesData?.total ?? 0;

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;

  // Normaliser le rôle utilisateur pour la sélection de menu (insensible à la casse/accents/underscores)
  const normalizedRole = (user?.role || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\s]+/g, "-");

  const isActive = (path: string) => location === path;

  const iconCls = "h-3.5 w-3.5 shrink-0";

  const adminNavItems = [
    { path: "/admin", label: "Tableau de Bord", icon: <DashboardIcon className={iconCls} /> },
    { path: "/hunters", label: "Chasseurs", icon: <Users className={iconCls} /> },
    { path: "/permits", label: "Permis", icon: <FileText className={iconCls} /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className={iconCls} /> },
    { path: "/sms", label: "SMS", icon: <MessageSquare className={iconCls} /> },
    { path: "/history", label: "Historique", icon: <History className={iconCls} /> },
  ];

  const regionalAgentNavItems = [
    { path: "/regional", label: "Tableau de Bord", icon: <DashboardIcon className={iconCls} /> },
    { path: "/hunters", label: "Chasseurs", icon: <Users className={iconCls} /> },
    { path: "/permits", label: "Permis", icon: <FileText className={iconCls} /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className={iconCls} /> },
    { path: "/taxes", label: "Taxes", icon: <TaxesIcon className={iconCls} /> },
    { path: "/regional-sms", label: "SMS", icon: <MessageSquare className={iconCls} /> },
    { path: "/history", label: "Historique", icon: <History className={iconCls} /> },
  ];

  const sectorAgentNavItems = [
    { path: "/sector", label: "Tableau de Bord", icon: <DashboardIcon className={iconCls} /> },
    { path: "/sector-hunters", label: "Chasseurs", icon: <Users className={iconCls} /> },
    { path: "/sector-permits", label: "Permis", icon: <FileText className={iconCls} /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className={iconCls} /> },
    { path: "/taxes", label: "Taxes", icon: <TaxesIcon className={iconCls} /> },
    { path: "/sector-sms", label: "SMS", icon: <MessageSquare className={iconCls} /> },
    { path: "/history", label: "Historique", icon: <History className={iconCls} /> },
  ];

  const hunterNavItems = [
    { path: "/profile", label: "Mon Profil", icon: <UserCircle className={iconCls} /> },
    { path: "/permit-request", label: "Demande Permis", icon: <FilePlus2 className={iconCls} /> },
    { path: "/sms", label: "Messagerie", icon: <MessageSquare className={iconCls} /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className={iconCls} /> },
  ];

  const guideNavItems = [
    { path: "/profile", label: "Mon Profil", icon: <UserCircle className={iconCls} /> },
    { path: "/sms", label: "Messagerie", icon: <MessageSquare className={iconCls} /> },
    { path: "/alerts", label: "Alertes", icon: <Bell className={iconCls} /> },
  ];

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
    navItems = isSuperAdmin ? [] : adminNavItems;
  }

  navItems = navItems.filter((item) => isPathAllowed(item.path));

  if (navItems.length === 0) return null;

  return (
    <nav aria-label="Raccourcis rapides" className="min-w-0 max-w-full overflow-x-auto no-scrollbar">
      <ul className="flex items-center gap-1 lg:gap-1.5 flex-nowrap">
        {navItems.map((item) => {
          const active = isActive(item.path);
          const isAlerts = item.path === "/alerts";
          const isSms =
            item.path === "/sms" ||
            item.path === "/regional-sms" ||
            item.path === "/sector-sms";
          const badgeCount = isAlerts ? unreadAlerts : isSms ? unreadMessages : 0;

          return (
            <li key={item.path} className="shrink-0">
              <button
                type="button"
                className={`inline-flex items-center justify-center gap-1.5 ${
                  compact ? "h-7 px-2 text-[11px]" : "h-8 px-2.5 text-xs"
                } rounded-lg border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                  active
                    ? "border-amber-400 bg-amber-50/70 text-slate-950 font-semibold shadow-2xs"
                    : "border-slate-200/80 bg-white text-slate-700 font-medium hover:text-slate-950 hover:border-amber-300/90 hover:bg-slate-50"
                }`}
                onClick={() => navigate(item.path)}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
              >
                <span className={active ? "text-amber-600" : "text-emerald-700"}>
                  {item.icon}
                </span>
                <span className="hidden lg:inline whitespace-nowrap">{item.label}</span>
                {badgeCount > 0 && (
                  <span
                    className={`inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold tabular-nums ${
                      isAlerts
                        ? "bg-red-50 text-red-700 border border-red-200"
                        : "bg-blue-50 text-blue-700 border border-blue-200"
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
