import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { isElectronDesktop } from "@/utils/environment";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, Menu, RefreshCw, User } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import Navbar from "./Navbar";

interface HeaderProps {
  hideMenuToggle?: boolean;
  isPilotage?: boolean;
  showShortcuts?: boolean;
}

const ROUTE_TITLE_MAP: Array<{ match: (path: string) => boolean; label: string }> = [
  { match: (p) => p === "/superadmin/agents" || p === "/agents" || p.startsWith("/agents/") || p === "/subaccounts" || p === "/sector-agents" || p === "/sector-subagents", label: "Agents" },
  { match: (p) => p.includes("/affectations"), label: "Affectations" },
  { match: (p) => p.includes("/domaines"), label: "Domaines" },
  { match: (p) => p.includes("/roles-metier"), label: "Rôles métier" },
  { match: (p) => p.includes("/api-center"), label: "Centre API" },
  { match: (p) => p.includes("/apk-history"), label: "Sessions et Diagnostics" },
  { match: (p) => p.includes("/superadmin/devices"), label: "Device" },
  { match: (p) => p.includes("/database"), label: "Base de données" },
  { match: (p) => p.includes("/theme"), label: "Thème" },
  { match: (p) => p.includes("/changeprofil") || p.includes("/change-profil") || p.includes("/profile-change"), label: "Changement Profil" },
  { match: (p) => p.includes("/settings") || p.includes("/parametres"), label: "Paramètres" },
  { match: (p) => p === "/map" || p.startsWith("/map/") || p === "/carte" || p.endsWith("/carte"), label: "Carte Nationale" },
  { match: (p) => p.includes("/accounts") || p.includes("/comptes"), label: "Gestion des Comptes" },
  { match: (p) => p.includes("/messagerie") || p.includes("/messages") || p.includes("/sms"), label: "Messagerie" },
  { match: (p) => p.startsWith("/cites"), label: "e-CITES" },
  { match: (p) => p.includes("/admin/history") || p === "/history" || p.startsWith("/history/"), label: "Historique" },
  { match: (p) => p.startsWith("/archives"), label: "Archives" },
  { match: (p) => p.includes("/guides/associate-hunters") || p.includes("/associate-hunters"), label: "Association Chasseurs" },
  { match: (p) => p === "/guides" || p.includes("-guides"), label: "Guides de Chasse" },
  { match: (p) => p === "/amodiataires" || p.startsWith("/amodiataires/"), label: "Amodiataires" },
  { match: (p) => p === "/hunters" || p.startsWith("/hunters/") || p === "/sector-hunters" || p === "/guide-hunters" || p === "/myhunters", label: "Chasseurs" },
  { match: (p) => p.includes("permit-request") || p.includes("sector-requests") || p.includes("guide-requests") || p === "/myrequests", label: "Demandes de Permis" },
  { match: (p) => p === "/permits" || p.startsWith("/permits/") || p.includes("-permits") || p === "/mypermits", label: "Permis" },
  { match: (p) => p.startsWith("/taxes"), label: "Taxes d'Abattage" },
  { match: (p) => p.startsWith("/hunting-declarations") || p.startsWith("/harvest-declarations"), label: "Déclarations de Prélèvements" },
  { match: (p) => p.startsWith("/hunting-reports"), label: "Carnet de Chasse" },
  { match: (p) => p.startsWith("/hunting-activities") || p.startsWith("/carnet"), label: "Activités de Chasse" },
  { match: (p) => p.includes("/alerts") || p.includes("/alertes"), label: "Alertes" },
  { match: (p) => p.includes("/infractions"), label: "Infractions" },
  { match: (p) => p.startsWith("/regions-zones") || p.startsWith("/zones"), label: "Régions et Zones" },
  { match: (p) => p.startsWith("/especes"), label: "Espèces Fauniques" },
  { match: (p) => p.includes("/statistics") || p.includes("/statistiques"), label: "Statistiques" },
  { match: (p) => p.startsWith("/pilotage"), label: "Pilotage Territorial" },
  { match: (p) => p.startsWith("/reboisement") || p.startsWith("/reforestation"), label: "Reboisement et Pépinières" },
  { match: (p) => p.startsWith("/produits-forestiers"), label: "Produits Forestiers" },
  { match: (p) => p === "/profile" || p.endsWith("/profile"), label: "Mon Profil" },
  { match: (p) => p === "/supervisor", label: "Supervision" },
  { match: (p) => p === "/sous-secteur" || p === "/sous-secteur/dashboard", label: "Espace Sous-Secteur" },
  { match: (p) => p === "/brigade" || p === "/brigade/dashboard", label: "Espace Brigade" },
  { match: (p) => p === "/triage" || p === "/triage/dashboard", label: "Espace Triage" },
  { match: (p) => p === "/poste-control" || p === "/poste-control/dashboard", label: "Poste de Contrôle" },
  { match: (p) => p === "/admin" || p === "/regional" || p === "/regional-dashboard" || p === "/sector" || p === "/sector-dashboard" || p === "/hunter" || p === "/dashboard-hunter" || p === "/guide" || p === "/hunting-guide-dashboard" || p === "/amodiataire" || p === "/amodiataire/dashboard" || p === "/default-home", label: "Tableau de Bord" },
];

function resolvePageTitle(pathname: string, isPilotage: boolean): string {
  if (isPilotage) return "Pilotage Territorial";
  const clean = String(pathname || "").split("?")[0].replace(/\/+$/, "").toLowerCase() || "/";
  const found = ROUTE_TITLE_MAP.find((r) => r.match(clean));
  if (found) return found.label;
  // Repli dynamique sur le dernier segment d'URL formaté (jamais "Tableau de Bord" par erreur)
  const lastSeg = clean.split("/").filter(Boolean).pop();
  if (!lastSeg) return "Tableau de Bord";
  return lastSeg
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function resolveBrandTitle(): string {
  try {
    const dom = (localStorage.getItem("domain") || "").trim().toUpperCase();
    if (dom === "ALERTE") return "EF Alerte";
    if (dom === "CITES") return "SN e-CITES";
    if (dom === "REBOISEMENT") return "Reboisement";
  } catch {
    /* ignore */
  }
  return "SN Chasse";
}

export default function Header({ hideMenuToggle = false, isPilotage = false, showShortcuts = false }: HeaderProps) {
  const { logout, user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [location, setLocation] = useLocation();
  const [showRefresh, setShowRefresh] = useState<boolean>(true);
  const [showLogout, setShowLogout] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;
  const isDesktopApp = isElectronDesktop();
  const pageTitle = useMemo(() => resolvePageTitle(location, isPilotage), [location, isPilotage]);
  const brandTitle = useMemo(() => resolveBrandTitle(), []);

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

  useEffect(() => {
    const hide = () => setShowRefresh(false);
    const show = () => setShowRefresh(true);
    window.addEventListener("hide-refresh", hide as EventListener);
    window.addEventListener("show-refresh", show as EventListener);
    return () => {
      window.removeEventListener("hide-refresh", hide as EventListener);
      window.removeEventListener("show-refresh", show as EventListener);
    };
  }, []);

  useEffect(() => {
    const hide = () => setShowLogout(false);
    const show = () => setShowLogout(true);
    window.addEventListener("hide-logout", hide as EventListener);
    window.addEventListener("show-logout", show as EventListener);
    return () => {
      window.removeEventListener("hide-logout", hide as EventListener);
      window.removeEventListener("show-logout", show as EventListener);
    };
  }, []);

  const handleRefreshAll = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await queryClient.refetchQueries();
      window.dispatchEvent(new CustomEvent("refresh-map-data"));
      window.dispatchEvent(new CustomEvent("scodi:refresh-all"));
      toast({
        title: "Actualisation réussie",
        description: "Toutes les données ont été mises à jour.",
      });
    } catch (error) {
      if (import.meta.env.DEV) console.warn("[SCODI-DEBUG] Silenced error", error);
      toast({
        title: "Erreur d'actualisation",
        description: "Impossible de mettre à jour les données.",
        variant: "destructive",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleMenuClick = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      window.dispatchEvent(new CustomEvent("toggle-sidebar"));
    } else {
      window.dispatchEvent(new CustomEvent("toggle-sidebar-collapse"));
    }
  };

  const fullName = user
    ? [
        user.grade ? String(user.grade).trim() : "",
        `${user.firstName ?? ""} ${typeof user.lastName === "string" ? user.lastName.toUpperCase() : ""}`.trim(),
      ]
        .filter(Boolean)
        .join(" ") ||
      user.username ||
      "Utilisateur"
    : "Utilisateur";

  const roleSubtitle = user
    ? isSuperAdmin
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
                      : "")
    : "";

  return (
    <header
      id="app-header"
      className={`fixed top-0 left-0 right-0 z-[210] ${isDesktopApp ? "h-10" : "h-12"} w-full max-w-full bg-white text-slate-900 border-b border-slate-200/90 px-3 sm:px-4 ${
        showShortcuts
          ? "flex items-center justify-between gap-2 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
          : "flex items-center justify-between gap-2"
      } select-none`}
    >
      {/* Gauche : Menu + Drapeau + Marque + Version + Titre de page actif */}
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 max-w-full shrink-0 xl:shrink xl:justify-self-start">
        {!hideMenuToggle && (
          <button
            type="button"
            onClick={handleMenuClick}
            aria-label="Basculer le menu"
            title="Afficher ou réduire le menu de navigation"
            className="h-8 w-8 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0"
          >
            <Menu className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <img
            src="/assets/Flag_of_Senegal.svg"
            alt="Drapeau du Sénégal"
            width="24"
            height="16"
            className="h-4 w-6 rounded-[2px] object-cover shadow-2xs shrink-0"
            title="République du Sénégal - Direction des Eaux et Forêts, Chasse et Conservation des Sols"
            draggable={false}
          />
          <span className="font-bold text-sm sm:text-[15px] tracking-tight text-slate-900 whitespace-nowrap">
            {brandTitle}
          </span>
          <span className="hidden xs:inline-flex items-center rounded-full bg-slate-100 border border-slate-200/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 leading-none shrink-0">
            v1.0
          </span>
        </div>

        <span
          className={`${showShortcuts ? "hidden 2xl:inline-block" : "hidden sm:inline-block"} h-4 w-px bg-slate-200 mx-0.5 shrink-0`}
          aria-hidden
        />

        <div
          className={`${showShortcuts ? "hidden 2xl:flex max-w-[210px]" : "hidden sm:flex"} items-center gap-1 text-xs sm:text-[13px] font-medium text-slate-600 min-w-0`}
          title={pageTitle}
        >
          <span className="truncate">{pageTitle}</span>
        </div>
      </div>

      {/* Centre : Raccourcis rapides strictement figés au centre (ne bougent pas selon la longueur du titre) */}
      {showShortcuts && (
        <div className="hidden md:flex flex-1 xl:flex-none min-w-0 items-center justify-center overflow-hidden px-1 xl:justify-self-center">
          <Navbar compact={isDesktopApp} />
        </div>
      )}

      {/* Droite : Actualiser global unique + Statut réseau Web discret + Menu Compte épuré */}
      <div className="flex items-center gap-2 shrink-0 xl:justify-self-end">
        {showRefresh && (
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshing}
            title="Actualiser les données"
            aria-label="Actualiser les données"
            className="h-8 w-8 sm:w-auto sm:px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw
              id="refresh-button"
              className={`h-3.5 w-3.5 shrink-0 ${refreshing ? "animate-spin text-[#0b5d3f]" : ""}`}
            />
            <span className="hidden lg:inline">Actualiser</span>
          </button>
        )}

        {!isDesktopApp && (
          <div
            className={`hidden md:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
              isOnline
                ? "border-emerald-200/90 bg-emerald-50/80 text-emerald-700"
                : "border-red-200/90 bg-red-50/90 text-red-700"
            }`}
            title={isOnline ? "Connexion active au serveur" : "Mode hors ligne actif"}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${isOnline ? "bg-emerald-500" : "bg-red-500"}`}
              aria-hidden
            />
            <span>{isOnline ? "En ligne" : "Hors ligne"}</span>
          </div>
        )}

        {user && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title={`${fullName}${roleSubtitle ? ` - ${roleSubtitle}` : ""}`}
                aria-label="Menu du compte"
                className="relative flex items-center justify-center h-8 w-8 rounded-full bg-white hover:bg-slate-100 text-slate-600 border border-slate-200/90 transition-colors focus:outline-none focus:ring-2 focus:ring-[#0b5d3f]/20 shrink-0"
              >
                <User className="w-4 h-4 text-slate-600" strokeWidth={1.9} aria-hidden />
                <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-white border border-slate-200 flex items-center justify-center">
                  <ChevronDown className="w-2.5 h-2.5 text-slate-600 stroke-[2.5]" />
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="w-64 z-[260] rounded-xl p-1.5 shadow-lg border border-slate-200">
              <div className="px-2.5 py-2 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                  <User className="w-4.5 h-4.5" strokeWidth={2} aria-hidden />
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
                <>
                  <DropdownMenuItem
                    onSelect={() => setLocation("/profile")}
                    className="gap-2 cursor-pointer rounded-lg text-xs"
                  >
                    <User className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                    <span>Mon Profil</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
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
        )}
      </div>
    </header>
  );
}
