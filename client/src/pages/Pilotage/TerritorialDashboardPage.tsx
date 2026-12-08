import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useToast } from "@/hooks/use-toast";
import { exportMultiSheetExcel } from "@/lib/excelWorkbook";
import { apiRequest } from "@/lib/queryClient";
import { getUserSubType } from "@/utils/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Download,
  FileSpreadsheet,
  Globe,
  Loader2,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  RefreshCw,
  User,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { lazyWithRetry as lazy } from "@/utils/lazyWithRetry";
import ChasseExecutiveSection, { type ChasseKpiData } from "./ChasseExecutiveSection";
import PilotageAlertsPanel from "./PilotageAlertsPanel";
import PilotageSmsPanel from "./PilotageSmsPanel";

const LazyMapPage = lazy(() => import("@/pages/MapPage"));
const LazyNationalStatistics = lazy(() => import("@/pages/National/NationalStatistics"));

interface TerritorialOverviewResponse {
  ok: boolean;
  scope: {
    level: "national" | "regional" | "departemental" | "arrondissement";
    levelLabel: string;
    territoryDisplay: string;
    subZoneHeading: string;
    activeSubZone: string | null;
    availableSubZones: string[];
    region: string | null;
    departement: string | null;
    arrondissement: string | null;
    commune: string | null;
    fullName: string;
    grade: string | null;
    matricule?: string | null;
    roleMetierLabel: string | null;
    allowedDomains: string[];
    operationalDomains: string[];
  };
  chasse: ChasseKpiData | null;
  reboisement: {
    totalReports: number;
    validatedReports: number;
    submittedReports: number;
    draftReports: number;
    totalPlantsProduced: number;
    totalPlantsPlanted: number;
    breakdownBySubZone: Array<{ zone: string; total: number; validated: number; submitted: number }>;
  } | null;
  alerte: {
    totalAlerts: number;
    unreadAlerts: number;
    readAlerts: number;
    byNature: Array<{ nature: string; count: number }>;
    recentAlerts: Array<{
      id: number;
      title: string | null;
      nature: string | null;
      region: string | null;
      departement: string | null;
      arrondissement: string | null;
      commune: string | null;
      isRead: boolean;
      createdAt: string;
    }>;
    breakdownBySubZone: Array<{ zone: string; total: number; unread: number }>;
  } | null;
  extraDomains?: Array<{ codeSlug: string; nomDomaine: string; agentsCount: number }>;
}

type TabKey = "chasse" | "reboisement" | "alerte" | "inbox-alerts" | "sms" | "map" | `extra:${string}`;
type ChasseSubTab = "synthese" | "regions" | "categories" | "especes" | "infractions" | "alertes" | "recette" | "armes";

const NATURE_LABELS: Record<string, string> = {
  feux_de_brousse: "Feux de brousse",
  braconnage: "Braconnage",
  trafic_bois: "Trafic de bois",
  coupe_abusive: "Coupe abusive",
  empietement: "Empiètement",
  spotrep: "Rapport terrain (Spotrep)",
  autre: "Autre",
};

const fmtNum = (n: number | undefined | null) =>
  new Intl.NumberFormat("fr-FR").format(Math.round(Number(n) || 0));

const normalizeDomainKey = (v: unknown): string =>
  String(v ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");

const matchBuiltInDomain = (v: unknown): "CHASSE" | "REBOISEMENT" | "ALERTE" | null => {
  const k = normalizeDomainKey(v);
  if (!k) return null;
  if (k.includes("CHASSE") || k.includes("FAUNE")) return "CHASSE";
  if (k.includes("REBOISEMENT") || k.includes("PEPINI") || k.includes("REFOREST")) return "REBOISEMENT";
  if (k.includes("ALERTE")) return "ALERTE";
  return null;
};

export default function TerritorialDashboardPage() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState<TabKey>("chasse");
  const [chasseSubTab, setChasseSubTab] = useState<ChasseSubTab>("synthese");
  const [refreshing, setRefreshing] = useState(false);
  const [smsReplyTarget, setSmsReplyTarget] = useState<{ identifier: string; label: string } | null>(null);
  const [liveUnreadSmsCount, setLiveUnreadSmsCount] = useState<number | null>(null);
  const { showExportCsv: showPilotageExport, canExportCsv: canPilotageExport, guardExportCsv: guardPilotageExport } = useActionPolicy("pilotage");

  const isSuperAdmin = (user as any)?.isSuperAdmin === true;
  const displayUserName = `${user?.firstName ?? ""} ${typeof user?.lastName === "string" ? user.lastName.toUpperCase() : ""}`.trim();

  const handleRefreshAll = useCallback(async () => {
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
  }, [queryClient, refreshing, toast]);

  const embeddedExportFnRef = useRef<(() => Promise<void> | void) | null>(null);
  const registerEmbeddedExport = useCallback((fn: (() => Promise<void> | void) | null) => {
    embeddedExportFnRef.current = fn;
  }, []);

  const { data, isLoading, error, refetch } = useQuery<TerritorialOverviewResponse>({
    queryKey: ["/api/territorial-kpi/overview"],
    queryFn: () =>
      apiRequest<TerritorialOverviewResponse>({
        url: "/api/territorial-kpi/overview",
        method: "GET",
      }),
    staleTime: 30_000,
  });

  // Vérification dynamique en temps réel des domaines réellement ajoutés et actifs dans la page Domaines
  const { data: activeDomainesList, isLoading: isLoadingDomains } = useQuery<
    Array<{ id: number; nomDomaine?: string | null; codeSlug?: string | null; isActive?: boolean | null }>
  >({
    queryKey: ["/api/domaines/public/active"],
    queryFn: () =>
      apiRequest<Array<{ id: number; nomDomaine?: string | null; codeSlug?: string | null; isActive?: boolean | null }>>({
        url: "/api/domaines/public/active",
        method: "GET",
      }),
    staleTime: 30_000,
  });

  const activeSystemDomainKeys = useMemo<Set<string> | null>(() => {
    if (!Array.isArray(activeDomainesList)) return null;
    const set = new Set<string>();
    for (const d of activeDomainesList) {
      if (!d || d.isActive === false) continue;
      const slugKey = normalizeDomainKey(d.codeSlug);
      const nomKey = normalizeDomainKey(d.nomDomaine);
      if (slugKey) set.add(slugKey);
      if (nomKey) set.add(nomKey);
    }
    return set;
  }, [activeDomainesList]);

  const isAddedInSystem = (target: "CHASSE" | "REBOISEMENT" | "ALERTE"): boolean => {
    if (!Array.isArray(activeDomainesList)) return true;
    return activeDomainesList.some(
      (d) =>
        d &&
        d.isActive !== false &&
        (matchBuiltInDomain(d.codeSlug) === target || matchBuiltInDomain(d.nomDomaine) === target)
    );
  };

  const scope = data?.scope;
  const resolvedGrade = (scope?.grade || (user as any)?.grade || "").trim();
  const resolvedMatricule = (scope?.matricule || (user as any)?.matricule || "").trim();
  const chasse = data?.chasse && isAddedInSystem("CHASSE") ? data.chasse : null;
  const reboisement = data?.reboisement && isAddedInSystem("REBOISEMENT") ? data.reboisement : null;
  const alerte = data?.alerte && isAddedInSystem("ALERTE") ? data.alerte : null;
  const extraDomains = useMemo(() => {
    const raw = data?.extraDomains ?? [];
    if (!activeSystemDomainKeys) return raw;
    return raw.filter(
      (d) =>
        activeSystemDomainKeys.has(normalizeDomainKey(d.codeSlug)) ||
        activeSystemDomainKeys.has(normalizeDomainKey(d.nomDomaine))
    );
  }, [data?.extraDomains, activeSystemDomainKeys]);

  const availableTabs = useMemo(() => {
    const list: Array<{ key: TabKey; label: string }> = [];
    if (chasse) list.push({ key: "chasse", label: "Situation Chasse" });
    if (reboisement) list.push({ key: "reboisement", label: "Reboisement" });
    if (alerte) list.push({ key: "alerte", label: "Alertes" });
    for (const dom of extraDomains) {
      list.push({ key: `extra:${dom.codeSlug}`, label: dom.nomDomaine });
    }
    return list;
  }, [chasse, reboisement, alerte, extraDomains]);

  // Compteur léger de SMS non lus pour la pastille du bandeau haut
  const { data: smsInboxPreview } = useQuery<any[]>({
    queryKey: ["/api/messages/inbox", "pilotage-badge"],
    enabled: Boolean(user),
    queryFn: async () => {
      try {
        const resp: any = await apiRequest({ url: "/api/messages/inbox?domaineId=null", method: "GET" });
        if (Array.isArray(resp)) return resp;
        if (resp?.ok && Array.isArray(resp.data)) return resp.data;
        return [];
      } catch {
        return [];
      }
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const unreadSmsCount = useMemo(() => {
    if (liveUnreadSmsCount !== null) return liveUnreadSmsCount;
    return (Array.isArray(smsInboxPreview) ? smsInboxPreview : []).filter((m: any) => m?.isRead === false).length;
  }, [liveUnreadSmsCount, smsInboxPreview]);

  // Sélectionner automatiquement le premier onglet de domaine disponible
  // sans écraser les onglets dédiés (Alertes, SMS, Carte dynamique)
  useEffect(() => {
    if (activeTab === "inbox-alerts" || activeTab === "sms" || activeTab === "map") return;
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.key === activeTab)) {
      setActiveTab(availableTabs[0].key);
    }
  }, [availableTabs, activeTab]);

  // Recalculer la taille Leaflet dès l'ouverture de l'onglet Carte dynamique
  useEffect(() => {
    if (activeTab !== "map") return;
    const t1 = window.setTimeout(() => window.dispatchEvent(new Event("resize")), 120);
    const t2 = window.setTimeout(() => window.dispatchEvent(new Event("resize")), 450);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeTab]);

  const reachableOperationalDomains = useMemo(() => {
    const raw = scope?.operationalDomains ?? [];
    const canOpenAlerte = Boolean((user as any)?.isSupervisorRole || (user as any)?.isDefaultRole);
    const hasOperationalRole = user?.role === "admin" || user?.role === "agent" || user?.role === "sub-agent";
    return raw.filter((code) => {
      const d = code.toUpperCase();
      if (d === "CHASSE" || d === "REBOISEMENT") return hasOperationalRole;
      if (d === "ALERTE") return canOpenAlerte;
      return false;
    });
  }, [scope?.operationalDomains, user]);

  const handleOpenOperationalDomain = (domainCode: string) => {
    const d = domainCode.toUpperCase();
    if (d === "CHASSE") {
      try { localStorage.setItem("domain", "CHASSE"); } catch {}
      if (user?.role === "admin") setLocation("/admin");
      else if (user?.role === "agent" && user?.type === "secteur") setLocation("/sector");
      else if (user?.role === "agent") setLocation("/regional");
      else if (user?.role === "sub-agent") {
        const subType = getUserSubType(user);
        const routes: Record<string, string> = {
          "sous-secteur": "/sous-secteur",
          brigade: "/brigade",
          triage: "/triage",
          "poste-control": "/poste-control",
        };
        setLocation(routes[subType] || "/sector-agents");
      }
      return;
    }
    if (d === "REBOISEMENT") {
      try { localStorage.setItem("domain", "REBOISEMENT"); } catch {}
      if (user?.role === "admin") setLocation("/reboisement/admin");
      else if (user?.role === "agent") setLocation("/reboisement/regional");
      else if (user?.role === "sub-agent") setLocation("/reboisement/departement");
      return;
    }
    if (d === "ALERTE") {
      if ((user as any)?.isSupervisorRole) {
        try { localStorage.setItem("domain", "ALERTE"); } catch {}
        setLocation("/supervisor");
      } else if ((user as any)?.isDefaultRole) {
        try { localStorage.setItem("domain", "ALERTE"); } catch {}
        setLocation("/default-home");
      }
    }
  };

  // Export CSV dédié aux Zones Amodiées / Établissements (Guides & Pisteurs par établissement)
  const handleExportZonesCsv = () =>
    guardPilotageExport(() => {
    if (!chasse || !scope) return;
    const escapeCsv = (val: string | number | null | undefined) => {
      const s = String(val ?? "");
      return s.includes(";") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      "Zone amodiée",
      "Région",
      "Département",
      "Arrondissement",
      "Commune",
      "Responsable",
      "Téléphone",
      "Superficie (ha)",
      "Nombre de guides",
      "Nombre de pisteurs",
      "Statut",
    ];
    const rows = (chasse.zonesAmodiees ?? []).map((z) => [
      z.name,
      z.region,
      z.departement,
      z.arrondissement,
      z.commune,
      z.responsibleName,
      z.responsiblePhone,
      z.surfaceHa,
      z.guidesCount,
      z.trackersCount,
      z.status,
    ]);
    const csvLines = [headers.map(escapeCsv).join(";"), ...rows.map((r) => r.map(escapeCsv).join(";"))];
    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Zones-Amodiees-Guides-Pisteurs-${scope.level}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: "Export CSV Zones amodiées généré",
      description: `${rows.length} zone(s) amodiée(s) avec guides et pisteurs exportée(s).`,
    });
  });

  // Bouton unique "Exporter Excel" : déclenche l'export analytique dédié sur les volets analytiques Chasse / Alertes,
  // ou le classeur KPI multi-onglets consolidé sur Synthèse KPI / autres domaines
  const handleExportExcel = () =>
    guardPilotageExport(() => {
    if (
      ((activeTab === "chasse" && chasseSubTab !== "synthese") || activeTab === "alerte") &&
      embeddedExportFnRef.current
    ) {
      void embeddedExportFnRef.current();
      return;
    }
    if (!data || !scope) return;
    const sheets: Array<{ name: string; headers: string[]; rows: Array<Array<string | number>> }> = [];

    const summaryRows: Array<Array<string | number>> = [
      ["Cadre", `${resolvedGrade ? `${resolvedGrade} ` : ""}${scope.fullName}`],
      ...(resolvedMatricule ? [["Matricule", resolvedMatricule] as Array<string | number>] : []),
      ["Rôle métier", scope.roleMetierLabel || "-"],
      ["Niveau", scope.levelLabel],
      ["Périmètre", scope.territoryDisplay],
      ["Date export", new Date().toLocaleString("fr-FR")],
    ];
    if (chasse) {
      summaryRows.push(
        ["Chasse — Chasseurs actifs", chasse.totalHunters],
        ["Chasse — Guides actifs", chasse.totalGuides],
        ["Chasse — Pisteurs (zones amodiées)", chasse.totalPisteurs ?? 0],
        ["Chasse — Zones amodiées (nombre)", chasse.amodieesCount ?? 0],
        ["Chasse — Zones amodiées (superficie ha)", chasse.amodieesSurfaceHa ?? 0],
        ["Chasse — Permis actifs", chasse.activePermits],
        ["Chasse — Demandes en attente", chasse.pendingRequests],
        ["Chasse — Espèces abattues (pièces)", chasse.totalPiecesAbattues ?? 0],
        ["Chasse — Armes à feu enregistrées", chasse.weapons?.totalWeapons ?? 0],
        ["Chasse — Taxe d'amodiation (FCFA)", chasse.amodieesFinance?.taxeAmodiation ?? 0],
        ["Chasse — Licences guides (FCFA)", chasse.amodieesFinance?.licencesGuides ?? 0],
        ["Chasse — Attestations pisteurs (FCFA)", chasse.amodieesFinance?.attestationsPisteurs ?? 0],
        ["Chasse — Recettes totales (FCFA)", chasse.totalRevenue],
        ["Chasse — Infractions", chasse.infractionsCount],
        ["Chasse — Contentieux (FCFA)", chasse.infractionsAmount]
      );
    }
    if (reboisement) {
      summaryRows.push(
        ["Reboisement — Rapports", reboisement.totalReports],
        ["Reboisement — Rapports validés", reboisement.validatedReports],
        ["Reboisement — Plants produits", reboisement.totalPlantsProduced],
        ["Reboisement — Plants plantés", reboisement.totalPlantsPlanted]
      );
    }
    if (alerte) {
      summaryRows.push(
        ["Alertes — Total", alerte.totalAlerts],
        ["Alertes — Non lues", alerte.unreadAlerts]
      );
    }
    for (const dom of extraDomains) {
      summaryRows.push([`${dom.nomDomaine} — Agents affectés`, dom.agentsCount]);
    }
    sheets.push({ name: "Synthèse", headers: ["Indicateur", "Valeur"], rows: summaryRows });

    if (chasse) {
      sheets.push({
        name: "Chasse par zone",
        headers: [
          scope.subZoneHeading,
          "Chasseurs",
          "Guides",
          "Permis actifs",
          "Armes enregistrées",
          "Espèces abattues",
          "Demandes en attente",
          "Recettes permis (FCFA)",
          "Recettes taxes (FCFA)",
          "Infractions",
        ],
        rows: chasse.breakdownBySubZone.map((z) => [
          z.zone,
          z.hunters,
          z.guides,
          z.activePermits,
          z.weaponsCount ?? 0,
          z.piecesAbattues ?? 0,
          z.pendingRequests,
          z.permitsRevenue,
          z.taxesRevenue,
          z.infractions,
        ]),
      });

      sheets.push({
        name: "Zones amodiées",
        headers: [
          "Zone amodiée",
          "Région",
          "Département",
          "Arrondissement",
          "Commune",
          "Responsable",
          "Téléphone",
          "Superficie (ha)",
          "Guides",
          "Pisteurs",
          "Statut",
        ],
        rows: (chasse.zonesAmodiees ?? []).map((z) => [
          z.name,
          z.region,
          z.departement,
          z.arrondissement,
          z.commune,
          z.responsibleName,
          z.responsiblePhone,
          z.surfaceHa,
          z.guidesCount,
          z.trackersCount,
          z.status,
        ]),
      });

      sheets.push({
        name: "Espèces abattues",
        headers: ["Espèce", "Nom scientifique", "Catégorie", "Quantité abattue"],
        rows: (chasse.speciesBreakdown ?? []).map((s) => [
          s.speciesName,
          s.scientificName,
          s.category,
          s.quantity,
        ]),
      });

      sheets.push({
        name: "Permis par catégorie",
        headers: ["Catégorie de permis", "Nombre de permis", "Recettes (FCFA)"],
        rows: (chasse.permitsByCategory ?? []).map((cat) => [cat.category, cat.count, cat.revenue]),
      });

      if (chasse.revenuesBreakdown) {
        const rb = chasse.revenuesBreakdown;
        sheets.push({
          name: "Recettes par poste",
          headers: ["Poste de recette", "Montant (FCFA)"],
          rows: [
            ["Petite chasse", rb.petiteChasse],
            ["Gibier d'eau", rb.gibierEau],
            ["Grande chasse", rb.grandeChasse],
            ["Taxe d'amodiation", rb.taxeAmodiation],
            ["Licences guides", rb.licencesGuides],
            ["Attestations pisteurs", rb.attestationsPisteurs],
            ["Taxe réserve privée", rb.taxeReservePrivee],
            ["Taxes d'abattage", rb.taxesAbattage],
            ["Contentieux / Transactions", rb.contentieux],
          ],
        });
      }

      sheets.push({
        name: "Armes et Calibres",
        headers: ["Type d'arme", "Marque", "Calibre", "Nombre"],
        rows: (chasse.weapons?.details ?? []).map((w) => [
          w.weaponType,
          w.brand,
          w.caliber,
          w.count,
        ]),
      });
    }

    if (reboisement) {
      sheets.push({
        name: "Reboisement",
        headers: [scope.subZoneHeading, "Total rapports", "Validés", "Soumis"],
        rows: reboisement.breakdownBySubZone.map((z) => [z.zone, z.total, z.validated, z.submitted]),
      });
    }

    if (alerte) {
      sheets.push({
        name: "Alertes",
        headers: [scope.subZoneHeading, "Total alertes", "Non lues"],
        rows: alerte.breakdownBySubZone.map((z) => [z.zone, z.total, z.unread]),
      });
    }

    if (extraDomains.length > 0) {
      sheets.push({
        name: "Autres domaines",
        headers: ["Domaine", "Code", "Agents affectés"],
        rows: extraDomains.map((dom) => [dom.nomDomaine, dom.codeSlug, dom.agentsCount]),
      });
    }

    const fileSlug = `${scope.level}-${new Date().toISOString().slice(0, 10)}`;
    exportMultiSheetExcel(sheets, `KPI-Pilotage-${fileSlug}`);
    toast({
      title: "Export Excel généré",
      description: "Le classeur KPI dynamique a été téléchargé.",
    });
  });

  const renderTopInstitutionalRow = () => (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-4 bg-white text-slate-900 border-b border-slate-200/85">
      {/* Gauche : Drapeau du Sénégal + Identité institutionnelle */}
      <div className="flex items-center gap-2.5 min-w-0 shrink">
        <img
          src="/assets/Flag_of_Senegal.svg"
          alt="Drapeau du Sénégal"
          width={28}
          height={19}
          className="w-7 h-[19px] object-cover rounded-[2px] border border-slate-200/80 shrink-0"
          draggable={false}
        />
        <div className="leading-tight min-w-0">
          <p className="uppercase text-[10px] sm:text-xs font-semibold tracking-tight text-slate-900 truncate">
            République du Sénégal
          </p>
          <p className="uppercase text-[7.5px] sm:text-[9.5px] text-slate-600 truncate">
            Ministère de l&apos;Environnement et de la Transition Écologique
          </p>
          <p className="uppercase text-[8.5px] text-slate-500 hidden lg:block truncate">
            Direction des Eaux et Forêts, Chasses et de la Conservation des Sols
          </p>
        </div>
      </div>

      {/* Centre : Titre institutionnel épuré */}
      <div className="hidden md:flex flex-col items-center justify-center text-center pointer-events-none shrink-0">
        <div className="text-xs sm:text-sm font-semibold tracking-wide uppercase text-slate-900">
          Pilotage Territorial
        </div>
        <div className="text-[11px] font-normal text-slate-500">
          Tableau de bord KPI
        </div>
      </div>

      {/* Droite : Identité + Actualiser + Déconnexion */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {displayUserName && (
          <div className="hidden sm:inline-flex items-center gap-2 rounded-full bg-slate-100/90 border border-slate-200/80 pl-1.5 pr-3.5 py-1 text-left">
            <div className="w-7 h-7 rounded-full bg-slate-200/90 text-slate-700 flex items-center justify-center shrink-0">
              <User className="h-3.5 w-3.5" aria-hidden />
            </div>
            <div className="leading-tight min-w-0">
              <div className="text-xs font-semibold text-slate-900 whitespace-nowrap truncate max-w-[180px]">
                {resolvedGrade ? `${resolvedGrade} ` : ""}
                {scope?.fullName || displayUserName}
              </div>
              {scope?.roleMetierLabel && (
                <div className="text-[10px] text-slate-500 whitespace-nowrap truncate max-w-[180px]">
                  {scope.roleMetierLabel}
                </div>
              )}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleRefreshAll}
          disabled={refreshing}
          title="Actualiser les données"
          aria-label="Actualiser les données"
          className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${refreshing ? "animate-spin" : ""}`} />
          <span className="hidden lg:inline">Actualiser</span>
        </button>

        <button
          type="button"
          onClick={() => logout()}
          title="Déconnexion"
          aria-label="Déconnexion"
          className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3.5 rounded-lg bg-red-500 hover:bg-red-600 active:scale-[0.98] text-white text-xs font-semibold shadow-xs transition-all"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Déconnexion</span>
        </button>
      </div>
    </div>
  );

  if (isLoading || isLoadingDomains) {
    return (
      <div className="w-full min-h-full flex flex-col bg-[#f1f4f6]">
        {!isSuperAdmin && (
          <header
            id="app-header"
            className="sticky top-0 z-[95] w-full bg-white text-slate-900"
            style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
          >
            {renderTopInstitutionalRow()}
          </header>
        )}
        <div className="w-full flex-1 min-h-[70vh] flex flex-col items-center justify-center gap-4 text-slate-600">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-700" />
          <p className="text-sm font-medium">Chargement de votre tableau de bord territorial…</p>
        </div>
      </div>
    );
  }

  if (error || !data || !scope) {
    return (
      <div className="w-full min-h-full flex flex-col bg-[#f1f4f6]">
        {!isSuperAdmin && (
          <header
            id="app-header"
            className="sticky top-0 z-[95] w-full bg-white text-slate-900"
            style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
          >
            {renderTopInstitutionalRow()}
          </header>
        )}
        <div className="w-full py-16 px-4">
          <div className="mx-auto max-w-xl">
            <Card className="border-amber-200 bg-amber-50/50 shadow-sm">
              <CardContent className="p-8 text-center space-y-4">
                <AlertTriangle className="h-12 w-12 text-amber-600 mx-auto" />
                <h2 className="text-xl font-bold text-gray-900">Pilotage territorial indisponible</h2>
                <p className="text-base text-gray-600">
                  {(error as any)?.message || "Votre rôle métier n'a pas encore de portée KPI configurée."}
                </p>
                <Button variant="outline" size="lg" onClick={() => refetch()}>
                  Réessayer
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full flex flex-col bg-[#f1f4f6] ${!isSuperAdmin ? "h-full flex-1 min-h-0 overflow-hidden" : "min-h-full pb-10"}`}>
      {/* Entête épurée institutionnelle Pilotage Territorial (blanche + barre neutre + ruban sauge doux) */}
      <header
        id={!isSuperAdmin ? "app-header" : undefined}
        aria-label="Entête unifiée Pilotage Territorial"
        className={`${
          !isSuperAdmin
            ? "shrink-0 z-[95] w-full"
            : "w-full rounded-2xl overflow-hidden mb-4 border border-slate-200/85"
        } bg-white text-slate-900`}
        style={!isSuperAdmin ? { paddingTop: "env(safe-area-inset-top, 0px)" } : undefined}
      >
        {!isSuperAdmin && renderTopInstitutionalRow()}

        {/* Barre de navigation principale neutre (Capture 3) */}
        <div className="w-full bg-slate-100/90 border-b border-slate-200/80 px-3 sm:px-5 lg:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2">
          {/* Gauche : Navigation principale (effet cadre jaune actif/clic harmonisé Admin & Agents) */}
          <nav aria-label="Navigation Pilotage Territorial" className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {availableTabs.map((t) => {
              const isActive = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  aria-current={isActive ? "page" : undefined}
                  className={`relative inline-flex items-center gap-1.5 h-8 sm:h-9 rounded-xl px-3 sm:px-3.5 text-xs sm:text-[13px] whitespace-nowrap border-2 transition-all duration-150 active:border-amber-400 active:ring-2 active:ring-amber-300/60 active:scale-[0.98] focus-visible:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                    isActive
                      ? "bg-white border-amber-400 text-slate-950 font-semibold shadow-xs ring-2 ring-amber-300/45"
                      : "bg-white/75 border-slate-200/80 text-slate-700 font-medium hover:bg-white hover:text-slate-950 hover:border-amber-300/90"
                  }`}
                >
                  <span>{t.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setActiveTab("inbox-alerts")}
              aria-current={activeTab === "inbox-alerts" ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 h-8 sm:h-9 rounded-xl px-3 sm:px-3.5 text-xs sm:text-[13px] whitespace-nowrap border-2 transition-all duration-150 active:border-amber-400 active:ring-2 active:ring-amber-300/60 active:scale-[0.98] focus-visible:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                activeTab === "inbox-alerts"
                  ? "bg-white border-amber-400 text-slate-950 font-semibold shadow-xs ring-2 ring-amber-300/45"
                  : "bg-white/75 border-slate-200/80 text-slate-700 font-medium hover:bg-white hover:text-slate-950 hover:border-amber-300/90"
              }`}
            >
              <Bell className={`h-3.5 w-3.5 ${activeTab === "inbox-alerts" ? "text-amber-600" : "text-emerald-700"}`} />
              <span>Alertes</span>
              {(alerte?.unreadAlerts ?? 0) > 0 && (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold leading-none">
                  {alerte!.unreadAlerts}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSmsReplyTarget(null);
                setActiveTab("sms");
              }}
              aria-current={activeTab === "sms" ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 h-8 sm:h-9 rounded-xl px-3 sm:px-3.5 text-xs sm:text-[13px] whitespace-nowrap border-2 transition-all duration-150 active:border-amber-400 active:ring-2 active:ring-amber-300/60 active:scale-[0.98] focus-visible:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                activeTab === "sms"
                  ? "bg-white border-amber-400 text-slate-950 font-semibold shadow-xs ring-2 ring-amber-300/45"
                  : "bg-white/75 border-slate-200/80 text-slate-700 font-medium hover:bg-white hover:text-slate-950 hover:border-amber-300/90"
              }`}
            >
              <MessageSquare className={`h-3.5 w-3.5 ${activeTab === "sms" ? "text-amber-600" : "text-emerald-700"}`} />
              <span>SMS</span>
              {unreadSmsCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold leading-none">
                  {unreadSmsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("map")}
              aria-current={activeTab === "map" ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 h-8 sm:h-9 rounded-xl px-3 sm:px-3.5 text-xs sm:text-[13px] whitespace-nowrap border-2 transition-all duration-150 active:border-amber-400 active:ring-2 active:ring-amber-300/60 active:scale-[0.98] focus-visible:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                activeTab === "map"
                  ? "bg-white border-amber-400 text-slate-950 font-semibold shadow-xs ring-2 ring-amber-300/45"
                  : "bg-white/75 border-slate-200/80 text-slate-700 font-medium hover:bg-white hover:text-slate-950 hover:border-amber-300/90"
              }`}
            >
              <MapIcon className={`h-3.5 w-3.5 ${activeTab === "map" ? "text-amber-600" : "text-emerald-700"}`} />
              <span>Carte dynamique</span>
            </button>
          </nav>

          {/* Droite : Périmètre, accès opérationnel et export */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            <Badge className="bg-white hover:bg-white text-slate-700 border border-slate-200/90 px-2.5 py-0.5 text-[11px] font-medium shadow-none">
              <span>{scope.levelLabel}</span>
            </Badge>
            {reachableOperationalDomains.length > 0 && !isSuperAdmin && (
              <div className="flex flex-wrap items-center gap-1.5 pl-1.5 border-l border-slate-200">
                {reachableOperationalDomains.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleOpenOperationalDomain(d)}
                    className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200/90 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors"
                  >
                    <span>Gérer {d}</span>
                    <ArrowRight className="h-3 w-3 text-slate-400" />
                  </button>
                ))}
              </div>
            )}
            {showPilotageExport && (
              <button
                type="button"
                disabled={!canPilotageExport}
                title={!canPilotageExport ? "Export désactivé par l'administrateur" : undefined}
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 h-8 rounded-lg px-3 text-xs font-medium whitespace-nowrap bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/90 transition-colors disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-emerald-700" />
                <span>Exporter Excel</span>
              </button>
            )}
          </div>
        </div>

        {/* Sous-onglets analytiques Chasse : ruban sauge doux avec soulignement actif net (Capture 3) */}
        {activeTab === "chasse" && chasse && (
          <div className="w-full overflow-x-auto bg-[#d2e7dd]/90 border-b border-emerald-900/10 px-3 sm:px-5 lg:px-6">
            <div className="inline-flex items-center gap-1 sm:gap-2 min-w-max">
              {(
                [
                  { key: "synthese" as ChasseSubTab, label: "Synthèse KPI" },
                  {
                    key: "regions" as ChasseSubTab,
                    label:
                      scope.level === "regional"
                        ? "Par département"
                        : scope.level === "departemental"
                          ? "Par arrondissement"
                          : scope.level === "arrondissement"
                            ? "Par commune"
                            : "Par région",
                  },
                  { key: "categories" as ChasseSubTab, label: "Catégories de permis" },
                  { key: "especes" as ChasseSubTab, label: "Espèces chassées" },
                  { key: "infractions" as ChasseSubTab, label: "Infractions" },
                  { key: "recette" as ChasseSubTab, label: "Recettes" },
                  { key: "armes" as ChasseSubTab, label: "Armes" },
                ] as const
              ).map((sub) => {
                const isSubActive = chasseSubTab === sub.key;
                return (
                  <button
                    key={sub.key}
                    type="button"
                    onClick={() => setChasseSubTab(sub.key)}
                    className={`px-3 py-2.5 text-xs sm:text-[13px] transition-all whitespace-nowrap border-b-2 active:border-amber-400 ${
                      isSubActive
                        ? "border-amber-500 text-emerald-950 font-semibold"
                        : "border-transparent text-slate-700 hover:text-emerald-950 hover:border-amber-400/60 font-medium"
                    }`}
                  >
                    {sub.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Contenu principal : en mode SMS ou Carte dynamique, collé bord à bord sous l'entête sans marge ni scrollbar globale */}
      {activeTab === "sms" ? (
        <div className="w-full flex-1 min-h-0 flex flex-col overflow-hidden">
          <PilotageSmsPanel
            scope={{
              level: scope.level,
              region: scope.region,
              departement: scope.departement,
              territoryDisplay: scope.territoryDisplay,
            }}
            initialRecipient={smsReplyTarget}
            onUnreadCountChange={setLiveUnreadSmsCount}
          />
        </div>
      ) : activeTab === "map" ? (
        <div
          className={`pilotage-map-embed w-full relative overflow-hidden bg-white ${
            !isSuperAdmin
              ? "flex-1 min-h-0 h-full"
              : "h-[calc(100vh-180px)] min-h-[540px] rounded-xl border border-emerald-200"
          }`}
        >
          <Suspense
            fallback={
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-emerald-800">
                <Loader2 className="h-9 w-9 animate-spin text-emerald-600" />
                <p className="text-sm font-medium">Ouverture de la carte dynamique…</p>
              </div>
            }
          >
            <LazyMapPage />
          </Suspense>
        </div>
      ) : (
      <div className="w-full flex-1 min-h-0 overflow-y-auto overscroll-contain">
      <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 pt-4 pb-10 space-y-5">

      {/* État vide si aucun domaine actif configuré */}
      {availableTabs.length === 0 && (
        <Card className="border-emerald-200 bg-white shadow-sm">
          <CardContent className="p-10 text-center space-y-2">
            <Globe className="h-10 w-10 text-emerald-600 mx-auto opacity-80" />
            <h2 className="text-lg font-bold text-emerald-950">Aucun domaine actif configuré</h2>
            <p className="text-sm sm:text-base text-muted-foreground max-w-xl mx-auto">
              Aucun domaine n&apos;est actuellement activé dans le système ou attribué à votre rôle métier pour l&apos;affichage des KPI.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ══════════════════ AUTRES DOMAINES DYNAMIQUES ══════════════════ */}
      {activeTab.startsWith("extra:") && (() => {
        const slug = activeTab.slice(6);
        const dom = extraDomains.find((d) => d.codeSlug === slug);
        if (!dom) return null;
        return (
          <Card className="border-indigo-200 shadow-sm bg-white">
            <CardHeader className="bg-indigo-50/80 border-b border-indigo-100 !py-4 px-6">
              <CardTitle className="text-lg sm:text-xl font-bold text-indigo-950 flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                  <Globe className="h-5 w-5" />
                </div>
                {dom.nomDomaine}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6 space-y-4">
              <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-5 max-w-sm">
                <div className="text-sm font-medium text-indigo-900">Agents affectés sur le périmètre</div>
                <div className="text-3xl sm:text-4xl font-extrabold text-indigo-950 mt-1.5 tracking-tight">
                  {fmtNum(dom.agentsCount)}
                </div>
              </div>
              <p className="text-sm sm:text-base text-slate-600">
                Domaine actif ({dom.codeSlug}) rattaché à votre portée territoriale.
              </p>
            </CardContent>
          </Card>
        );
      })()}

      {/* ══════════════════ SITUATION CHASSE DÉTAILLÉE ══════════════════ */}
      {activeTab === "chasse" && chasse && (
        <div className="w-full space-y-6">
          {chasseSubTab === "synthese" ? (
            <ChasseExecutiveSection chasse={chasse} />
          ) : (
            <Suspense
              fallback={
                <div className="w-full py-10 flex items-center justify-center gap-3 text-emerald-800">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                  <span className="text-sm font-medium">Chargement du volet analytique Chasse…</span>
                </div>
              }
            >
              <LazyNationalStatistics
                embedded
                hideEmbeddedTabs
                controlledTab={chasseSubTab}
                onRegisterExport={registerEmbeddedExport}
                territorialScope={{
                  level: scope.level,
                  region: scope.region,
                  departement: scope.departement,
                  arrondissement: scope.arrondissement,
                  commune: scope.commune,
                  territoryDisplay: scope.territoryDisplay,
                  subZoneHeading: scope.subZoneHeading,
                  subZoneBreakdown: chasse.breakdownBySubZone,
                  monthlyFlux: chasse.monthlyFlux,
                }}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* ══════════════════ SITUATION REBOISEMENT ══════════════════ */}
      {activeTab === "reboisement" && reboisement && (
        <div className="w-full space-y-5 antialiased">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Card className="rounded-xl border border-slate-300/90 shadow-none bg-white">
              <CardContent className="p-5 flex flex-col items-center justify-center text-center gap-1.5">
                <div className="text-[13.5px] font-medium text-slate-800 tracking-[-0.01em]">Rapports total</div>
                <div className="text-[26px] sm:text-[28px] font-bold text-slate-950 tracking-[-0.02em] leading-tight tabular-nums">
                  {fmtNum(reboisement.totalReports)}
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-xl border border-slate-300/90 shadow-none bg-white">
              <CardContent className="p-5 flex flex-col items-center justify-center text-center gap-1.5">
                <div className="text-[13.5px] font-medium text-slate-800 tracking-[-0.01em]">Rapports validés</div>
                <div className="text-[26px] sm:text-[28px] font-bold text-slate-950 tracking-[-0.02em] leading-tight tabular-nums">
                  {fmtNum(reboisement.validatedReports)}
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-xl border border-slate-300/90 shadow-none bg-white">
              <CardContent className="p-5 flex flex-col items-center justify-center text-center gap-1.5">
                <div className="text-[13.5px] font-medium text-slate-800 tracking-[-0.01em]">Plants produits</div>
                <div className="text-[26px] sm:text-[28px] font-bold text-slate-950 tracking-[-0.02em] leading-tight tabular-nums">
                  {fmtNum(reboisement.totalPlantsProduced)}
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-xl border border-slate-300/90 shadow-none bg-white">
              <CardContent className="p-5 flex flex-col items-center justify-center text-center gap-1.5">
                <div className="text-[13.5px] font-medium text-slate-800 tracking-[-0.01em]">Plants plantés</div>
                <div className="text-[26px] sm:text-[28px] font-bold text-slate-950 tracking-[-0.02em] leading-tight tabular-nums">
                  {fmtNum(reboisement.totalPlantsPlanted)}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="rounded-xl border border-slate-300/90 shadow-none bg-white">
            <CardHeader className="bg-white !pt-5 !pb-2 px-6">
              <CardTitle className="text-[15px] font-semibold text-slate-950 tracking-[-0.01em] flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-[#158058]" strokeWidth={2} />
                Rapports Reboisement par {scope.subZoneHeading}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 sm:p-5">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-teal-50/40">
                      <TableHead className="text-sm font-bold text-teal-950">{scope.subZoneHeading}</TableHead>
                      <TableHead className="text-right text-sm font-bold text-teal-950">Total rapports</TableHead>
                      <TableHead className="text-right text-sm font-bold text-teal-950">Validés</TableHead>
                      <TableHead className="text-right text-sm font-bold text-teal-950">Soumis</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reboisement.breakdownBySubZone.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-sm sm:text-base text-muted-foreground py-10">
                          Aucun rapport Reboisement dans ce périmètre.
                        </TableCell>
                      </TableRow>
                    ) : (
                      reboisement.breakdownBySubZone.map((row) => (
                        <TableRow key={row.zone} className="text-sm sm:text-base">
                          <TableCell className="font-semibold text-gray-900">{row.zone}</TableCell>
                          <TableCell className="text-right">{fmtNum(row.total)}</TableCell>
                          <TableCell className="text-right text-emerald-700 font-bold">{fmtNum(row.validated)}</TableCell>
                          <TableCell className="text-right">{fmtNum(row.submitted)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ══════════════════ SITUATION ALERTES ══════════════════ */}
      {activeTab === "alerte" && alerte && (
        <div className="w-full space-y-6">
          <Suspense
            fallback={
              <div className="w-full py-10 flex items-center justify-center gap-3 text-emerald-800">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                <span className="text-sm font-medium">Chargement du suivi analytique des alertes…</span>
              </div>
            }
          >
            <LazyNationalStatistics
              embedded
              hideEmbeddedTabs
              controlledTab="alertes"
              onRegisterExport={registerEmbeddedExport}
              territorialScope={{
                level: scope.level,
                region: scope.region,
                departement: scope.departement,
                arrondissement: scope.arrondissement,
                commune: scope.commune,
                territoryDisplay: scope.territoryDisplay,
                subZoneHeading: scope.subZoneHeading,
                subZoneBreakdown:
                  chasse?.breakdownBySubZone ??
                  alerte.breakdownBySubZone.map((z) => ({
                    zone: z.zone,
                    hunters: 0,
                    guides: 0,
                    activePermits: 0,
                    pendingRequests: 0,
                    permitsRevenue: 0,
                    taxesRevenue: 0,
                    infractions: 0,
                  })),
              }}
            />
          </Suspense>
        </div>
      )}

      {/* ══════════════════ BOÎTE DES ALERTES TERRAIN ══════════════════ */}
      {activeTab === "inbox-alerts" && (
        <div className="w-full space-y-4">
          <PilotageAlertsPanel
            scope={{
              level: scope.level,
              region: scope.region,
              departement: scope.departement,
              arrondissement: scope.arrondissement,
              commune: scope.commune,
              territoryDisplay: scope.territoryDisplay,
            }}
            onReplyBySms={(identifier, label) => {
              setSmsReplyTarget({ identifier, label });
              setActiveTab("sms");
            }}
          />
        </div>
      )}

      </div>
      </div>
      )}
    </div>
  );
}
