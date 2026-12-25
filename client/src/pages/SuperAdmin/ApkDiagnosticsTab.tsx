import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TableSkeleton } from "@/components/ui/TableSkeleton";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useToast } from "@/hooks/use-toast";
import {
  CLIENT_APP_REGISTRY,
  getClientAppBadgeClass,
  normalizeStoredClientApp,
  type ClientAppChannel,
} from "@shared/clientApps";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  AlertOctagon,
  BarChart3,
  Battery,
  Bug,
  CheckCircle2,
  Clock,
  Copy,
  Filter,
  Search,
  Settings2,
  Smartphone,
  Trash2,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";

export interface ApkCrashRow {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  fingerprint: string;
  appName: string;
  appChannel: string | null;
  platform: string;
  appVersion: string | null;
  otaBundleId: string | null;
  deviceManufacturer: string | null;
  deviceModel: string | null;
  osName: string | null;
  osVersion: string | null;
  webviewVersion: string | null;
  screenResolution: string | null;
  networkType: string | null;
  isOnline: boolean;
  batteryLevel: number | null;
  memoryUsedMb: number | null;
  userId: number | null;
  username: string | null;
  userFullName: string | null;
  userMatricule: string | null;
  userRole: string | null;
  userRegion: string | null;
  userDepartement: string | null;
  sourceIp: string | null;
  errorType: string;
  severity: "fatal" | "error" | "warning";
  isFatal: boolean;
  errorName: string | null;
  errorMessage: string;
  stackTrace: string | null;
  componentStack: string | null;
  route: string | null;
  apiEndpoint: string | null;
  httpStatus: number | null;
  breadcrumbs: Array<{ ts?: string; type: string; message: string; data?: Record<string, unknown> }>;
  extraContext: Record<string, unknown>;
  rawUserAgent: string | null;
  status: "new" | "investigating" | "resolved" | "ignored";
  resolvedBy: number | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
}

interface ApkOverviewResponse {
  kpis: {
    totalReports: number;
    totalOccurrences: number;
    unresolvedNew: number;
    fatalReports: number;
    last24h: number;
    affectedUsers: number;
  };
  byApp: Array<{
    appKey?: string;
    appName: string;
    channel?: ClientAppChannel;
    domain?: string;
    domainLabel?: string;
    badgeClass?: string;
    reports: number;
    occurrences: number;
    unresolved: number;
  }>;
  byDomain?: Array<{ domain: string; domainLabel: string; reports: number; occurrences: number }>;
  topDevices: Array<{ device: string; osName: string; reports: number; occurrences: number }>;
  byErrorType: Array<{ errorType: string; reports: number; occurrences: number }>;
  byOta: Array<{ otaBundleId: string; appVersion: string; reports: number; occurrences: number }>;
}

export const APK_ERROR_TYPE_LABELS: Record<string, string> = {
  react_crash: "Crash écran (React)",
  js_error: "Erreur JavaScript",
  unhandled_promise: "Promesse non gérée",
  api_error: "Erreur Serveur / API",
  offline_sync_error: "Échec Sync Hors-ligne",
  ota_error: "Échec / Rollback OTA",
  permission_hardware_error: "GPS / Caméra / Permission",
  chunk_load_error: "Module obsolète / Réseau",
};

const SEVERITY_META: Record<string, { label: string; cls: string }> = {
  fatal: { label: "Fatal", cls: "bg-red-600 text-white border-red-700" },
  error: { label: "Erreur", cls: "bg-orange-100 text-orange-800 border-orange-200" },
  warning: { label: "Avertissement", cls: "bg-amber-100 text-amber-800 border-amber-200" },
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  new: { label: "Nouveau", cls: "bg-red-50 text-red-700 border-red-200" },
  investigating: { label: "En analyse", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  resolved: { label: "Résolu", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ignored: { label: "Ignoré", cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

const APP_BADGE_COLORS: Record<string, string> = {
  "SN Chasse": "bg-emerald-100 text-emerald-800 border-emerald-200",
  "EF Alerte": "bg-orange-100 text-orange-800 border-orange-200",
  Reboisement: "bg-teal-100 text-teal-800 border-teal-200",
  "SYSCoDi Web": "bg-slate-100 text-slate-700 border-slate-200",
};

function fmtDate(d?: string | null): string {
  if (!d) return "-";
  try {
    return format(new Date(d), "dd MMM yyyy, HH:mm", { locale: fr });
  } catch {
    return "-";
  }
}

function formatDeviceTitle(r: ApkCrashRow): string {
  const man = (r.deviceManufacturer || "").trim();
  const mod = (r.deviceModel || "").trim();
  if (man && mod && !mod.toLowerCase().startsWith(man.toLowerCase())) {
    return `${man} ${mod}`;
  }
  return mod || man || "Modèle inconnu";
}

export default function ApkDiagnosticsTab() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [timeframe, setTimeframe] = useState("30d");
  const [appName, setAppName] = useState("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [errorType, setErrorType] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [inspectRow, setInspectRow] = useState<ApkCrashRow | null>(null);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<ApkCrashRow["status"]>("resolved");
  const [resolutionNote, setResolutionNote] = useState("");

  const { data: overview } = useQuery<ApkOverviewResponse>({
    queryKey: ["/api/superadmin/apk-diagnostics/overview", timeframe],
    queryFn: () =>
      apiRequest<ApkOverviewResponse>({
        url: `/api/superadmin/apk-diagnostics/overview?timeframe=${encodeURIComponent(timeframe)}`,
        method: "GET",
      }),
    refetchInterval: 30_000,
  });

  const qs = new URLSearchParams({
    page: String(page),
    limit: "25",
    timeframe,
    appName,
    ...(domainFilter !== "all" ? { domain: domainFilter } : {}),
    errorType,
    severity,
    status,
    ...(search.trim() ? { search: search.trim() } : {}),
  });

  const {
    data: listData,
    isLoading: listLoading,
  } = useQuery<{
    reports: ApkCrashRow[];
    total: number;
    page: number;
    totalPages: number;
  }>({
    queryKey: [
      "/api/superadmin/apk-diagnostics",
      page,
      timeframe,
      appName,
      domainFilter,
      errorType,
      severity,
      status,
      search,
    ],
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/apk-diagnostics?${qs.toString()}`,
        method: "GET",
      }),
    refetchInterval: 30_000,
  });

  const reports = listData?.reports ?? [];
  const total = listData?.total ?? 0;
  const totalPages = listData?.totalPages ?? 1;

  const updateStatusMut = useMutation({
    mutationFn: (payload: { id: number; status: string; resolutionNote: string }) =>
      apiRequest({
        url: `/api/superadmin/apk-diagnostics/${payload.id}/status`,
        method: "PATCH",
        data: { status: payload.status, resolutionNote: payload.resolutionNote },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics/overview"] });
      setInspectRow(null);
      toast({ title: "Statut mis à jour", description: "Le suivi de l'incident APK a été enregistré." });
    },
    onError: (e: any) =>
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiRequest({ url: `/api/superadmin/apk-diagnostics/${id}`, method: "DELETE" }),
    onSuccess: (_d, id) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics/overview"] });
      toast({ title: "Rapport supprimé" });
    },
  });

  const bulkDeleteMut = useMutation({
    mutationFn: (ids: number[]) =>
      apiRequest({
        url: "/api/superadmin/apk-diagnostics/bulk-delete",
        method: "POST",
        data: { ids },
      }),
    onSuccess: (res: any) => {
      setSelectedIds(new Set());
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/apk-diagnostics/overview"] });
      toast({ title: `${res?.deletedCount ?? 0} rapport(s) supprimé(s)` });
    },
  });

  const handleOpenInspect = (row: ApkCrashRow) => {
    setInspectRow(row);
    setNextStatus(row.status === "new" ? "resolved" : row.status);
    setResolutionNote(row.resolutionNote || "");
  };

  const handleCopyDiagnosticTicket = (r: ApkCrashRow) => {
    const lines = [
      `=== RAPPORT DIAGNOSTIC APK #${r.id} ===`,
      `Application : ${r.appName} (${r.platform}) - Version: ${r.appVersion || "-"} - OTA: ${r.otaBundleId || "-"}`,
      `Téléphone   : ${formatDeviceTitle(r)} - OS: ${r.osName || "-"} ${r.osVersion || ""} - ${r.webviewVersion || "-"}`,
      `Écran/Réseau: ${r.screenResolution || "-"} - Réseau: ${r.networkType || "-"} (${r.isOnline ? "En ligne" : "Hors ligne"}) - Batterie: ${r.batteryLevel ?? "-"}% - RAM: ${r.memoryUsedMb ?? "-"} Mo`,
      `Utilisateur : ${r.userFullName || r.username || "Anonyme"} (Matricule: ${r.userMatricule || "-"}, Rôle: ${r.userRole || "-"}, Zone: ${[r.userRegion, r.userDepartement].filter(Boolean).join(" / ") || "-"})`,
      `Incident    : [${r.severity.toUpperCase()}] ${APK_ERROR_TYPE_LABELS[r.errorType] || r.errorType} (×${r.occurrenceCount})`,
      `Route / API : ${r.route || "-"} ${r.apiEndpoint ? `| API: ${r.apiEndpoint} (HTTP ${r.httpStatus ?? "-"})` : ""}`,
      `Date        : ${fmtDate(r.lastSeenAt)}`,
      `Erreur      : ${r.errorName ? `${r.errorName}: ` : ""}${r.errorMessage}`,
      r.stackTrace ? `\n--- STACK TRACE ---\n${r.stackTrace}` : "",
      r.componentStack ? `\n--- COMPONENT STACK ---\n${r.componentStack}` : "",
    ].filter(Boolean);

    navigator.clipboard
      ?.writeText(lines.join("\n"))
      .then(() => toast({ title: "Rapport copié", description: "Le diagnostic complet est prêt à être collé." }))
      .catch(() => toast({ title: "Copie impossible", variant: "destructive" }));
  };

  const kpis = overview?.kpis;
  const topApp = overview?.byApp?.[0];
  const topDevice = overview?.topDevices?.[0];
  const allVisibleSelected = reports.length > 0 && reports.every((r) => selectedIds.has(r.id));

  const reportsWindow = useVirtualTableWindow(reports, {
    rowHeight: 68,
    threshold: 40,
    resetKey: `${page}-${search}-${severity}-${status}-${errorType}-${appName}-${domainFilter}`,
  });

  // Liste dynamique fusionnant le registre officiel (toujours visible) + toute future APK/Desktop remontee par l'API
  const appFilterItems = React.useMemo(() => {
    const map = new Map<
      string,
      { appName: string; reports: number; channel: ClientAppChannel; badgeClass: string; domainLabel: string }
    >();
    for (const def of CLIENT_APP_REGISTRY) {
      map.set(def.label, {
        appName: def.label,
        reports: 0,
        channel: def.channel,
        badgeClass: def.badgeClass,
        domainLabel: def.domain,
      });
    }
    for (const a of overview?.byApp || []) {
      const existing = map.get(a.appName);
      if (existing) {
        existing.reports += Number(a.reports || 0);
      } else {
        map.set(a.appName, {
          appName: a.appName,
          reports: Number(a.reports || 0),
          channel: a.channel || "apk",
          badgeClass: a.badgeClass || getClientAppBadgeClass(a.appName, a.channel),
          domainLabel: a.domainLabel || a.domain || "Multi-domaines",
        });
      }
    }
    return Array.from(map.values());
  }, [overview?.byApp]);

  const domainFilterOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    map.set("CHASSE", "Chasse");
    map.set("ALERTE", "Alerte");
    map.set("CITES", "e-CITES");
    map.set("REBOISEMENT", "Reboisement");
    for (const d of overview?.byDomain || []) {
      if (d.domain && d.domain !== "GLOBAL" && !map.has(d.domain)) {
        map.set(d.domain, d.domainLabel || d.domain);
      }
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [overview?.byDomain]);

  const toggleAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) reports.forEach((r) => next.delete(r.id));
      else reports.forEach((r) => next.add(r.id));
      return next;
    });
  };

  return (
    <div className="space-y-4 flex-1 flex flex-col min-h-0">
      {/* Tableau principal des crashs & diagnostics APK */}
      <Card className="border-0 shadow-lg flex flex-col flex-1 min-h-0">
        <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4 flex flex-col gap-3 shrink-0">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <CardTitle className="text-lg font-semibold flex items-center gap-2">
                <Bug className="h-5 w-5 text-red-600" />
                Suivi des Crashs et Diagnostics APK
              </CardTitle>
              <CardDescription className="mt-1">
                Remontée automatique (en ligne et hors-ligne) des plantages APK, Desktop et Web : modèle d&apos;appareil, version OTA, domaine, utilisateur et stack trace ({total} rapport(s)).
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setSummaryModalOpen(true)}
                title="Voir la synthèse des crashs APK et appareils impactés"
              >
                <BarChart3 className="h-3.5 w-3.5 text-teal-600" />
                Synthèse APK
                {(kpis?.unresolvedNew ?? 0) > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-bold">
                    {kpis?.unresolvedNew}
                  </span>
                )}
              </Button>
              <Select
                value={timeframe}
                onValueChange={(v) => {
                  setTimeframe(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-32 h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="24h">24 heures</SelectItem>
                  <SelectItem value="7d">7 jours</SelectItem>
                  <SelectItem value="30d">30 jours</SelectItem>
                  <SelectItem value="all">Tout</SelectItem>
                </SelectContent>
              </Select>
              {selectedIds.size > 0 && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  disabled={bulkDeleteMut.isPending}
                  onClick={() => bulkDeleteMut.mutate(Array.from(selectedIds))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Supprimer ({selectedIds.size})
                </Button>
              )}
            </div>
          </div>

          {/* Filtres rapides dynamiques par application cliente (APK / Desktop / Web) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAppName("all");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                appName === "all"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              Toutes ({kpis?.totalReports ?? 0})
            </button>
            {appFilterItems.map((a) => (
              <button
                key={a.appName}
                type="button"
                onClick={() => {
                  setAppName(appName === a.appName ? "all" : a.appName);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  appName === a.appName
                    ? "bg-emerald-700 text-white border-emerald-800"
                    : a.reports > 0
                      ? "bg-white text-slate-800 border-slate-300 hover:bg-slate-100"
                      : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {a.appName} ({a.reports})
              </button>
            ))}
          </div>

          {/* Barre de filtres avancés */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher (erreur, téléphone, Samsung, Tecno, utilisateur, matricule, OTA...)"
                className="pl-9 h-9 text-sm bg-background"
              />
            </div>

            <Select
              value={domainFilter}
              onValueChange={(v) => {
                setDomainFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm bg-background">
                <SelectValue placeholder="Domaine" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous les domaines</SelectItem>
                {domainFilterOptions.map((d) => (
                  <SelectItem key={d.code} value={d.code}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={errorType}
              onValueChange={(v) => {
                setErrorType(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm bg-background">
                <SelectValue placeholder="Type d'erreur" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous types d&apos;erreurs</SelectItem>
                {Object.entries(APK_ERROR_TYPE_LABELS).map(([k, lbl]) => (
                  <SelectItem key={k} value={k}>
                    {lbl}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={severity}
              onValueChange={(v) => {
                setSeverity(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm bg-background">
                <SelectValue placeholder="Gravité" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes gravités</SelectItem>
                <SelectItem value="fatal">Fatal (Plantage)</SelectItem>
                <SelectItem value="error">Erreur</SelectItem>
                <SelectItem value="warning">Avertissement</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={status}
              onValueChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm bg-background">
                <SelectValue placeholder="Statut" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous statuts</SelectItem>
                <SelectItem value="new">Nouveau</SelectItem>
                <SelectItem value="investigating">En analyse</SelectItem>
                <SelectItem value="resolved">Résolu</SelectItem>
                <SelectItem value="ignored">Ignoré</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {(appName !== "all" || domainFilter !== "all" || errorType !== "all" || severity !== "all" || status !== "all" || search) && (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => {
                  setAppName("all");
                  setDomainFilter("all");
                  setErrorType("all");
                  setSeverity("all");
                  setStatus("all");
                  setSearch("");
                  setPage(1);
                }}
              >
                <Filter className="h-3 w-3" />
                Réinitialiser les filtres
              </Button>
            </div>
          )}
        </CardHeader>

        <CardContent
          ref={reportsWindow.scrollRef}
          onScroll={reportsWindow.onScroll}
          className="p-0 flex-1 overflow-auto"
        >
          <table className="w-full min-w-[1050px] table-fixed text-sm">
            <colgroup>
              <col className="w-[40px]" />
              <col className="w-[125px]" />
              <col className="w-[165px]" />
              <col className="w-[175px]" />
              <col className="w-[155px]" />
              <col className="w-auto" />
              <col className="w-[105px]" />
              <col className="w-[110px]" />
            </colgroup>
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="py-2.5 px-3 w-10">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    className="h-4 w-4 rounded border-slate-300 cursor-pointer"
                    aria-label="Tout sélectionner"
                  />
                </th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Date / Freq.</th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Application et Version</th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Téléphone et Système</th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Utilisateur</th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Erreur et Écran</th>
                <th className="py-2.5 px-3 text-left font-semibold truncate">Statut</th>
                <th className="py-2.5 px-3 text-right font-semibold truncate">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {listLoading ? (
                <TableSkeleton columns={8} rows={6} rowClassName="h-[68px]" />
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    <CheckCircle2 className="h-9 w-9 text-emerald-500 mx-auto mb-2" />
                    Aucun crash ou incident APK enregistré sur cette période.
                  </td>
                </tr>
              ) : (
                <>
                {reportsWindow.topSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={8} style={{ height: reportsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                  </tr>
                )}
                {reportsWindow.visibleItems.map((r) => {
                  const sev = SEVERITY_META[r.severity] || SEVERITY_META.error;
                  const st = STATUS_META[r.status] || STATUS_META.new;
                  const normalizedApp = normalizeStoredClientApp({
                    appName: r.appName,
                    appChannel: r.appChannel,
                    rawUserAgent: r.rawUserAgent,
                    platform: r.platform,
                    userRole: r.userRole,
                    route: r.route,
                  });
                  const appCls = normalizedApp.badgeClass || APP_BADGE_COLORS[r.appName] || "bg-slate-100 text-slate-700 border-slate-200";
                  return (
                    <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-3 align-top">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(r.id)}
                          onChange={() =>
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(r.id)) next.delete(r.id);
                              else next.add(r.id);
                              return next;
                            })
                          }
                          className="h-4 w-4 rounded border-slate-300 cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        <div className="flex items-center gap-1 text-xs text-slate-800 font-medium">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {fmtDate(r.lastSeenAt)}
                        </div>
                        {r.occurrenceCount > 1 && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono">
                            ×{r.occurrenceCount} crashs
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        <Badge variant="outline" className={`text-[11px] font-semibold ${appCls}`}>
                          {normalizedApp.appName}
                        </Badge>
                        {normalizedApp.domain !== "GLOBAL" && (
                          <div className="text-[10px] font-medium text-slate-500 mt-1">
                            Domaine : {normalizedApp.domainLabel}
                          </div>
                        )}
                        <div className="text-[11px] font-mono text-slate-600 mt-1">
                          v: {r.appVersion || "-"}
                        </div>
                        {r.otaBundleId && (
                          <div className="text-[10px] font-mono text-slate-400">
                            OTA: {r.otaBundleId}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top min-w-[190px]">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <Smartphone className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          <span>{formatDeviceTitle(r)}</span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {r.osName || "-"} {r.osVersion || ""} - {r.webviewVersion || "-"}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-1">
                          <span className="inline-flex items-center gap-0.5">
                            {r.isOnline ? (
                              <Wifi className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <WifiOff className="h-3 w-3 text-red-500" />
                            )}
                            {r.networkType || (r.isOnline ? "En ligne" : "Hors ligne")}
                          </span>
                          {r.batteryLevel != null && (
                            <span className="inline-flex items-center gap-0.5">
                              <Battery className="h-3 w-3 text-slate-400" />
                              {r.batteryLevel}%
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-900">
                          {r.userFullName || r.username || "Non connecté"}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {r.userMatricule && <span className="font-mono text-teal-700 mr-1.5">{r.userMatricule}</span>}
                          {r.userRole && <span>{r.userRole}</span>}
                        </div>
                        {(r.userRegion || r.userDepartement) && (
                          <div className="text-[10px] text-slate-400">
                            {[r.userRegion, r.userDepartement].filter(Boolean).join(" / ")}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top max-w-[360px]">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <Badge variant="outline" className={`text-[10px] font-semibold ${sev.cls}`}>
                            {sev.label}
                          </Badge>
                          <span className="text-[11px] font-semibold text-slate-700">
                            {APK_ERROR_TYPE_LABELS[r.errorType] || r.errorType}
                          </span>
                        </div>
                        <div className="text-xs text-slate-800 font-mono line-clamp-2 break-words">
                          {r.errorName ? `${r.errorName}: ` : ""}
                          {r.errorMessage}
                        </div>
                        {r.route && (
                          <div className="text-[11px] text-slate-500 mt-1 font-mono truncate">
                            Écran : {r.route}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        <Badge variant="outline" className={`text-[11px] ${st.cls}`}>
                          {st.label}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                            title="Voir le diagnostic technique complet"
                            aria-label="Voir le diagnostic technique complet"
                            onClick={() => handleOpenInspect(r)}
                          >
                            <Settings2 className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                            title="Supprimer ce rapport"
                            onClick={() => deleteMut.mutate(r.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {reportsWindow.bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={8} style={{ height: reportsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                  </tr>
                )}
                </>
              )}
            </tbody>
          </table>

          {/* Pagination */}
          {total > 0 && (
            <div className="flex items-center justify-between px-4 py-3 border-t bg-slate-50/40">
              <div className="text-xs text-slate-500">
                {total} rapport(s) - Page {page} / {totalPages}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Précédent
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Suivant
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modale Fiche Diagnostic Technique Complète */}
      <Dialog open={!!inspectRow} onOpenChange={(o) => !o && setInspectRow(null)}>
        <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
          {inspectRow && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 flex-wrap">
                  <span>Diagnostic APK #{inspectRow.id}</span>
                  <Badge variant="outline" className={APP_BADGE_COLORS[inspectRow.appName] || ""}>
                    {inspectRow.appName}
                  </Badge>
                  <Badge variant="outline" className={SEVERITY_META[inspectRow.severity]?.cls || ""}>
                    {SEVERITY_META[inspectRow.severity]?.label || inspectRow.severity}
                  </Badge>
                  <Badge variant="secondary" className="font-mono text-xs">
                    ×{inspectRow.occurrenceCount}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  {APK_ERROR_TYPE_LABELS[inspectRow.errorType] || inspectRow.errorType} - Dernière occurrence le{" "}
                  {fmtDate(inspectRow.lastSeenAt)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-xs">
                {/* 2 colonnes : Appareil + Utilisateur */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg border bg-slate-50 space-y-1.5">
                    <p className="font-semibold text-slate-700 uppercase tracking-wide text-[11px] mb-1">
                      Téléphone et Application
                    </p>
                    <div><span className="text-slate-500">Modèle :</span> <strong>{formatDeviceTitle(inspectRow)}</strong></div>
                    <div><span className="text-slate-500">Système :</span> <strong>{inspectRow.osName || "-"} {inspectRow.osVersion || ""}</strong> ({inspectRow.platform})</div>
                    <div><span className="text-slate-500">WebView / Nav. :</span> <strong>{inspectRow.webviewVersion || "-"}</strong></div>
                    <div><span className="text-slate-500">Version APK :</span> <strong className="font-mono">{inspectRow.appVersion || "-"}</strong></div>
                    <div><span className="text-slate-500">Bundle OTA :</span> <strong className="font-mono">{inspectRow.otaBundleId || "-"}</strong></div>
                    <div>
                      <span className="text-slate-500">Écran / Réseau :</span>{" "}
                      <strong>{inspectRow.screenResolution || "-"}</strong> -{" "}
                      <strong>{inspectRow.networkType || "-"}</strong> ({inspectRow.isOnline ? "En ligne" : "Hors ligne"})
                    </div>
                    <div>
                      <span className="text-slate-500">Batterie / RAM :</span>{" "}
                      <strong>{inspectRow.batteryLevel != null ? `${inspectRow.batteryLevel}%` : "-"}</strong> /{" "}
                      <strong>{inspectRow.memoryUsedMb != null ? `${inspectRow.memoryUsedMb} Mo` : "-"}</strong>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg border bg-slate-50 space-y-1.5">
                    <p className="font-semibold text-slate-700 uppercase tracking-wide text-[11px] mb-1">
                      Utilisateur et Contexte
                    </p>
                    <div><span className="text-slate-500">Nom :</span> <strong>{inspectRow.userFullName || "-"}</strong></div>
                    <div><span className="text-slate-500">Identifiant :</span> <strong className="font-mono">{inspectRow.username || "-"}</strong></div>
                    <div><span className="text-slate-500">Matricule :</span> <strong className="font-mono">{inspectRow.userMatricule || "-"}</strong></div>
                    <div><span className="text-slate-500">Rôle :</span> <strong>{inspectRow.userRole || "-"}</strong></div>
                    <div>
                      <span className="text-slate-500">Zone :</span>{" "}
                      <strong>{[inspectRow.userRegion, inspectRow.userDepartement].filter(Boolean).join(" / ") || "-"}</strong>
                    </div>
                    <div><span className="text-slate-500">IP source :</span> <strong className="font-mono">{inspectRow.sourceIp || "-"}</strong></div>
                    <div><span className="text-slate-500">Écran / Route :</span> <strong className="font-mono break-all">{inspectRow.route || "-"}</strong></div>
                    {inspectRow.apiEndpoint && (
                      <div>
                        <span className="text-slate-500">API en erreur :</span>{" "}
                        <strong className="font-mono break-all">
                          {inspectRow.apiEndpoint} (HTTP {inspectRow.httpStatus ?? "-"})
                        </strong>
                      </div>
                    )}
                  </div>
                </div>

                {/* Message d'erreur & Stack trace */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="font-semibold text-slate-700 uppercase tracking-wide text-[11px]">
                      Erreur et Pile d&apos;appel (Stack Trace)
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      onClick={() => handleCopyDiagnosticTicket(inspectRow)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copier le rapport technique
                    </Button>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-950 text-red-300 font-mono text-xs overflow-x-auto max-h-64 space-y-2">
                    <div className="text-red-400 font-semibold break-words">
                      {inspectRow.errorName ? `${inspectRow.errorName}: ` : ""}
                      {inspectRow.errorMessage}
                    </div>
                    {inspectRow.stackTrace && (
                      <pre className="whitespace-pre-wrap text-slate-300 text-[11px] leading-relaxed border-t border-slate-800 pt-2">
                        {inspectRow.stackTrace}
                      </pre>
                    )}
                    {inspectRow.componentStack && (
                      <pre className="whitespace-pre-wrap text-amber-200 text-[11px] leading-relaxed border-t border-slate-800 pt-2">
                        {inspectRow.componentStack}
                      </pre>
                    )}
                  </div>
                </div>

                {/* Fil d'actions avant le crash (Breadcrumbs) */}
                {Array.isArray(inspectRow.breadcrumbs) && inspectRow.breadcrumbs.length > 0 && (
                  <div>
                    <p className="font-semibold text-slate-700 uppercase tracking-wide text-[11px] mb-1.5">
                      Actions juste avant le plantage (Fil chronologique)
                    </p>
                    <div className="border rounded-lg divide-y divide-slate-100 max-h-40 overflow-y-auto bg-white">
                      {inspectRow.breadcrumbs.map((b, i) => (
                        <div key={i} className="px-3 py-1.5 flex items-center gap-2 text-[11px]">
                          <span className="font-mono text-slate-400 shrink-0">
                            {b.ts ? format(new Date(b.ts), "HH:mm:ss") : "-"}
                          </span>
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 uppercase shrink-0">
                            {b.type}
                          </Badge>
                          <span className="text-slate-700 truncate">{b.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Workflow de résolution */}
                <div className="border-t pt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-600 block mb-1">
                        Statut de suivi
                      </label>
                      <Select
                        value={nextStatus}
                        onValueChange={(v) => setNextStatus(v as ApkCrashRow["status"])}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="new">Nouveau</SelectItem>
                          <SelectItem value="investigating">En analyse</SelectItem>
                          <SelectItem value="resolved">Résolu</SelectItem>
                          <SelectItem value="ignored">Ignoré</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">
                      Note de correction / OTA déployé
                    </label>
                    <Textarea
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      rows={2}
                      placeholder="Ex: Corrigé dans le bundle OTA v1.2.3 (null check sur GPS Android 11)..."
                    />
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setInspectRow(null)}>
                  Fermer
                </Button>
                <Button
                  type="button"
                  disabled={updateStatusMut.isPending}
                  onClick={() =>
                    updateStatusMut.mutate({
                      id: inspectRow.id,
                      status: nextStatus,
                      resolutionNote,
                    })
                  }
                >
                  Enregistrer
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modale Synthèse APK (4 cartes KPI structurées sans débordement) */}
      <Dialog open={summaryModalOpen} onOpenChange={setSummaryModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Synthèse Diagnostics et Crashs APK
            </DialogTitle>
            <DialogDescription className="text-xs">
              Vue globale des incidents mobiles et web sur la période ({timeframe === "all" ? "Tout" : timeframe}).
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Crashs non résolus
                  </p>
                  <p className={`text-2xl font-bold mt-1 ${(kpis?.unresolvedNew ?? 0) > 0 ? "text-red-600" : "text-slate-900"}`}>
                    {kpis?.unresolvedNew ?? 0}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {kpis?.fatalReports ?? 0} fatal(s) - {kpis?.last24h ?? 0} sur 24h
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <AlertOctagon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    APK la plus touchée
                  </p>
                  <p className="text-lg font-bold text-slate-900 mt-1 truncate">
                    {topApp ? topApp.appName : "Aucun incident"}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {topApp ? `${topApp.occurrences} occurrence(s) - ${topApp.unresolved} ouvert(s)` : "100% stable"}
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                  <Bug className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Téléphone le plus impacté
                  </p>
                  <p className="text-lg font-bold text-slate-900 mt-1 truncate" title={topDevice?.device || ""}>
                    {topDevice ? topDevice.device : "-"}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {topDevice ? `${topDevice.occurrences} occurrence(s) (${topDevice.osName || "-"})` : "Aucun modèle"}
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <Smartphone className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Utilisateurs affectés
                  </p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{kpis?.affectedUsers ?? 0}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {kpis?.totalOccurrences ?? 0} occurrence(s) cumulées
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Users className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setSummaryModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
