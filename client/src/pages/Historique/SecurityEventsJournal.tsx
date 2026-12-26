import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { exportMultiSheetExcel } from "@/lib/excelWorkbook";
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
  inferDomainFromApiPath,
  resolveClientAppIdentity,
  type ClientAppChannel,
} from "@shared/clientApps";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
  Filter,
  Flame,
  Gauge,
  Globe,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";

export interface SecurityEventRow {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  category: string;
  eventType: string;
  severity: "info" | "warning" | "high" | "critical";
  riskScore: number;
  sourceIp: string | null;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  durationMs: number | null;
  userId: number | null;
  actorUsername: string | null;
  actorRole: string | null;
  userAgent: string | null;
  ruleId: string | null;
  mitreTactic: string | null;
  summary: string;
  evidence: Record<string, unknown>;
  status: "open" | "investigating" | "resolved" | "false_positive";
  resolvedBy: number | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  clientApp?: {
    appKey: string;
    appName: string;
    channel: ClientAppChannel;
    domain: string;
    domainLabel: string;
    badgeClass: string;
  };
}

interface SecurityOverviewResponse {
  vitals: {
    capturedAt: string;
    uptimeSeconds: number;
    requestsLastMinute: number;
    errors5xxLastMinute: number;
    authFailuresLast5Min: number;
    activeTrackedIps: number;
    memoryRssMb: number;
    memoryHeapUsedMb: number;
    memoryHeapTotalMb: number;
    heapUsagePercent: number;
    cpuLoad1m: number;
    cpuCores: number;
    eventLoopLagMs: number;
    dbLatencyMs: number | null;
    dbActiveConnections: number | null;
    dbMaxConnections: number | null;
    healthLevel: "nominal" | "elevated" | "degraded";
  };
  kpis: {
    totalEvents: number;
    totalOccurrences: number;
    openHighCritical: number;
    securityThreats: number;
    overloadAndErrors: number;
    overloadGroupCount?: number;
    securityGroupCount?: number;
    cspGroupCount?: number;
    otherGroupCount?: number;
    wafIntrusions: number;
    bruteForceAlerts: number;
    suspectIps: number;
  };
  byApp?: Array<{
    appKey: string;
    appName: string;
    channel: ClientAppChannel;
    domain: string;
    domainLabel: string;
    badgeClass: string;
    events: number;
    occurrences: number;
  }>;
  byDomain?: Array<{
    domain: string;
    domainLabel: string;
    events: number;
    occurrences: number;
  }>;
  topOffendingIps: Array<{
    sourceIp: string;
    events: number;
    occurrences: number;
    maxRiskScore: number;
    lastSeenAt: string;
    categories: string[];
  }>;
}

const CATEGORY_LABELS: Record<string, string> = {
  intrusion: "Intrusion / WAF",
  auth_security: "Sécurité Auth",
  access_control: "Contrôle d'accès",
  rate_limit: "Rate-Limit (429)",
  overload: "Surcharge et Perf",
  system_error: "Erreurs Système",
  database_security: "Sécurité Base DB",
  csp_violation: "CSP Navigateur",
};

type AlertGroupKey = "all" | "overload" | "security" | "csp" | "other";

const OVERLOAD_CATS = new Set(["overload", "rate_limit", "system_error"]);
const SECURITY_CATS = new Set(["intrusion", "auth_security", "access_control", "database_security"]);

function resolveAlertGroupMeta(cat: string): { key: Exclude<AlertGroupKey, "all">; label: string; className: string } {
  if (OVERLOAD_CATS.has(cat)) {
    return { key: "overload", label: "Surcharge", className: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  if (SECURITY_CATS.has(cat)) {
    return { key: "security", label: "Sécurité", className: "bg-red-50 text-red-700 border-red-200" };
  }
  if (cat === "csp_violation") {
    return { key: "csp", label: "CSP", className: "bg-indigo-50 text-indigo-700 border-indigo-200" };
  }
  return { key: "other", label: "Autre", className: "bg-slate-100 text-slate-700 border-slate-200" };
}

const SEVERITY_META: Record<string, { label: string; className: string }> = {
  critical: { label: "Critique", className: "bg-red-600 text-white border-red-700" },
  high: { label: "Élevée", className: "bg-orange-100 text-orange-800 border-orange-200" },
  warning: { label: "Avertissement", className: "bg-amber-100 text-amber-800 border-amber-200" },
  info: { label: "Info", className: "bg-slate-100 text-slate-700 border-slate-200" },
};

const STATUS_META: Record<string, { label: string; className: string }> = {
  open: { label: "Ouvert", className: "bg-red-50 text-red-700 border-red-200" },
  investigating: { label: "En analyse", className: "bg-blue-50 text-blue-700 border-blue-200" },
  resolved: { label: "Traité", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  false_positive: { label: "Faux positif", className: "bg-slate-100 text-slate-600 border-slate-200" },
};

function fmtDateTime(iso?: string | null): string {
  if (!iso) return "-";
  try {
    return format(new Date(iso), "dd/MM/yyyy HH:mm:ss", { locale: fr });
  } catch {
    return "-";
  }
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}j ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

export default function SecurityEventsJournal({
  canExport = true,
}: {
  canExport?: boolean;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [timeframe, setTimeframe] = useState("24h");
  const [appNameFilter, setAppNameFilter] = useState("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [alertGroup, setAlertGroup] = useState<AlertGroupKey>("all");
  const [category, setCategory] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [status, setStatus] = useState("all");
  const [sourceIpFilter, setSourceIpFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [inspectEvent, setInspectEvent] = useState<SecurityEventRow | null>(null);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<SecurityEventRow["status"]>("resolved");
  const [resolutionNote, setResolutionNote] = useState("");

  const { data: overview } = useQuery<SecurityOverviewResponse>({
    queryKey: ["/api/superadmin/security-events/overview", timeframe],
    queryFn: () =>
      apiRequest<SecurityOverviewResponse>({
        url: `/api/superadmin/security-events/overview?timeframe=${encodeURIComponent(timeframe)}`,
        method: "GET",
      }),
    staleTime: 15_000,
    refetchInterval: 20_000,
    placeholderData: (prev) => prev,
  });

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: "25",
    timeframe,
    ...(appNameFilter !== "all" ? { appName: appNameFilter } : {}),
    ...(domainFilter !== "all" ? { domain: domainFilter } : {}),
    ...(alertGroup !== "all" ? { group: alertGroup } : {}),
    category,
    severity,
    status,
    ...(sourceIpFilter ? { sourceIp: sourceIpFilter } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  });

  const {
    data: listData,
    isLoading: listLoading,
  } = useQuery<{
    events: SecurityEventRow[];
    total: number;
    page: number;
    totalPages: number;
  }>({
    queryKey: [
      "/api/superadmin/security-events",
      page,
      timeframe,
      appNameFilter,
      domainFilter,
      alertGroup,
      category,
      severity,
      status,
      sourceIpFilter,
      search,
    ],
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/security-events?${queryParams.toString()}`,
        method: "GET",
      }),
    staleTime: 15_000,
    refetchInterval: 20_000,
    placeholderData: (prev) => prev,
  });

  const events = listData?.events ?? [];
  const total = listData?.total ?? 0;
  const totalPages = listData?.totalPages ?? 1;

  const updateStatusMut = useMutation({
    mutationFn: (payload: { id: number; status: string; resolutionNote: string }) =>
      apiRequest({
        url: `/api/superadmin/security-events/${payload.id}/status`,
        method: "PATCH",
        data: { status: payload.status, resolutionNote: payload.resolutionNote },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events/overview"] });
      setInspectEvent(null);
      toast({ title: "Incident mis à jour", description: "Le statut de l'événement a été enregistré." });
    },
    onError: (e: any) =>
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiRequest({ url: `/api/superadmin/security-events/${id}`, method: "DELETE" }),
    onSuccess: (_d, id) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events/overview"] });
      toast({ title: "Événement supprimé" });
    },
  });

  const bulkDeleteMut = useMutation({
    mutationFn: (ids: number[]) =>
      apiRequest({
        url: "/api/superadmin/security-events/bulk-delete",
        method: "POST",
        data: { ids },
      }),
    onSuccess: (res: any) => {
      setSelectedIds(new Set());
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events/overview"] });
      toast({ title: `${res?.deletedCount ?? 0} événement(s) supprimé(s)` });
    },
  });

  const purgeResolvedMut = useMutation({
    mutationFn: () =>
      apiRequest({
        url: "/api/superadmin/security-events/purge",
        method: "POST",
        data: { mode: "resolved" },
      }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/security-events/overview"] });
      toast({
        title: "Purge effectuée",
        description: `${res?.purgedCount ?? 0} incident(s) traité(s) ou faux positif(s) nettoyé(s).`,
      });
    },
  });

  const handleOpenInspect = (ev: SecurityEventRow) => {
    setInspectEvent(ev);
    setNextStatus(ev.status === "open" ? "resolved" : ev.status);
    setResolutionNote(ev.resolutionNote || "");
  };

  const handleExportExcel = () => {
    exportMultiSheetExcel(
      [
        {
          name: "Journal Sécurité SOC",
          headers: [
            "Dernière détection",
            "Occurrences",
            "Gravité",
            "Score Risque",
            "Catégorie",
            "Règle",
            "Type",
            "IP Source",
            "Acteur",
            "Méthode",
            "Route",
            "HTTP",
            "Durée (ms)",
            "MITRE ATT&CK",
            "Résumé",
            "Statut",
          ],
          rows: events.map((e) => [
            fmtDateTime(e.lastSeenAt),
            e.occurrenceCount,
            SEVERITY_META[e.severity]?.label || e.severity,
            `${e.riskScore}/100`,
            CATEGORY_LABELS[e.category] || e.category,
            e.ruleId || "-",
            e.eventType,
            e.sourceIp || "-",
            e.actorUsername || "-",
            e.method || "-",
            e.path || "-",
            e.statusCode ?? "-",
            e.durationMs ?? "-",
            e.mitreTactic || "-",
            e.summary,
            STATUS_META[e.status]?.label || e.status,
          ]),
        },
        {
          name: "IPs Suspectes",
          headers: ["Adresse IP", "Incidents", "Occurrences", "Risque Max", "Catégories", "Dernière activité"],
          rows: (overview?.topOffendingIps ?? []).map((ip) => [
            ip.sourceIp,
            ip.events,
            ip.occurrences,
            `${ip.maxRiskScore}/100`,
            (ip.categories || []).map((c) => CATEGORY_LABELS[c] || c).join(", "),
            fmtDateTime(ip.lastSeenAt),
          ]),
        },
      ],
      `journal_securite_soc_${format(new Date(), "yyyy-MM-dd")}.xls`
    );
    toast({ title: "Export SOC généré", description: "Journal sécurité et IPs suspectes exporté." });
  };

  const vitals = overview?.vitals;
  const kpis = overview?.kpis;
  const allVisibleSelected = events.length > 0 && events.every((e) => selectedIds.has(e.id));
  const eventsWindow = useVirtualTableWindow(events, {
    rowHeight: 68,
    threshold: 40,
    resetKey: `${page}-${search}-${severity}-${status}-${alertGroup}-${category}-${appNameFilter}-${domainFilter}`,
  });

  const appFilterItems = React.useMemo(() => {
    const map = new Map<string, { appName: string; events: number }>();
    for (const def of CLIENT_APP_REGISTRY) {
      map.set(def.label, { appName: def.label, events: 0 });
    }
    for (const a of overview?.byApp || []) {
      const existing = map.get(a.appName);
      if (existing) existing.events += Number(a.events || 0);
      else map.set(a.appName, { appName: a.appName, events: Number(a.events || 0) });
    }
    return Array.from(map.values());
  }, [overview?.byApp]);

  const domainOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    map.set("CHASSE", "Chasse");
    map.set("ALERTE", "Alerte");
    map.set("CITES", "e-CITES");
    map.set("REBOISEMENT", "Reboisement");
    map.set("INFRACTIONS", "Infractions");
    map.set("SYSTEM", "Système");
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
      if (allVisibleSelected) events.forEach((e) => next.delete(e.id));
      else events.forEach((e) => next.add(e.id));
      return next;
    });
  };

  const healthBadge =
    vitals?.healthLevel === "degraded"
      ? { label: "Système en suivi critique", cls: "bg-red-100 text-red-800 border-red-200", dot: "bg-red-600" }
      : vitals?.healthLevel === "elevated"
        ? { label: "Activité élevée", cls: "bg-amber-100 text-amber-800 border-amber-200", dot: "bg-amber-500" }
        : { label: "Nominal", cls: "bg-emerald-100 text-emerald-800 border-emerald-200", dot: "bg-emerald-500" };

  return (
    <div className="space-y-4">
      {/* Ruban de télémétrie temps réel du serveur */}
      <Card className="border shadow-sm">
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs sm:text-sm">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold ${healthBadge.cls}`}>
                <span className={`h-2 w-2 rounded-full ${healthBadge.dot}`} />
                {healthBadge.label}
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Activity className="h-3.5 w-3.5 text-slate-500" />
                <strong>{vitals?.requestsLastMinute ?? 0}</strong> req/min
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Cpu className="h-3.5 w-3.5 text-slate-500" />
                RAM <strong>{vitals?.memoryRssMb ?? 0} Mo</strong> (Heap {vitals?.heapUsagePercent ?? 0}%)
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Gauge className="h-3.5 w-3.5 text-slate-500" />
                Event Loop <strong>{vitals?.eventLoopLagMs ?? 0} ms</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Database className="h-3.5 w-3.5 text-slate-500" />
                PG <strong>{vitals?.dbLatencyMs ?? "-"} ms</strong>
                {vitals?.dbActiveConnections != null && vitals?.dbMaxConnections != null && (
                  <span className="text-slate-500">
                    ({vitals.dbActiveConnections}/{vitals.dbMaxConnections} conn.)
                  </span>
                )}
              </span>
              {vitals?.uptimeSeconds != null && (
                <span className="text-slate-500 hidden xl:inline">
                  Uptime {fmtUptime(vitals.uptimeSeconds)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setSummaryModalOpen(true)}
                title="Voir la synthèse des indicateurs sécurité et surcharge"
              >
                <BarChart3 className="h-3.5 w-3.5 text-teal-600" />
                Synthèse SOC
                {(kpis?.openHighCritical ?? 0) > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-bold">
                    {kpis?.openHighCritical}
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
                  <SelectItem value="1h">Dernière heure</SelectItem>
                  <SelectItem value="24h">24 heures</SelectItem>
                  <SelectItem value="7d">7 jours</SelectItem>
                  <SelectItem value="30d">30 jours</SelectItem>
                  <SelectItem value="all">Tout</SelectItem>
                </SelectContent>
              </Select>
              {canExport && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                  onClick={handleExportExcel}
                >
                  <Download className="h-3.5 w-3.5" />
                  Exporter SOC
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Top IPs suspectes (cliquables pour filtrer) */}
      {(overview?.topOffendingIps?.length ?? 0) > 0 && (
        <Card className="border shadow-sm">
          <CardContent className="p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide mr-1">
                IPs à surveiller :
              </span>
              {overview!.topOffendingIps.map((item) => {
                const active = sourceIpFilter === item.sourceIp;
                return (
                  <button
                    key={item.sourceIp}
                    type="button"
                    onClick={() => {
                      setSourceIpFilter(active ? "" : item.sourceIp);
                      setPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono transition-colors ${
                      active
                        ? "bg-red-600 text-white border-red-700"
                        : "bg-slate-50 hover:bg-red-50 text-slate-800 border-slate-200"
                    }`}
                  >
                    <span>{item.sourceIp}</span>
                    <span className={`px-1 rounded text-[10px] font-sans font-semibold ${active ? "bg-red-700 text-white" : "bg-red-100 text-red-700"}`}>
                      {item.maxRiskScore}/100 - ×{item.occurrences}
                    </span>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tableau principal SOC */}
      <Card className="border-0 shadow-md overflow-hidden">
        <CardHeader className="p-4 sm:p-5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base sm:text-lg flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-700" />
              Journal Sécurité, Surcharge et Événements Système
            </CardTitle>
            <CardDescription>
              Détection WAF (SQLi, XSS, Traversal, Scans), force brute, surcharges serveur et actions critiques DB ({total} incident(s))
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => purgeResolvedMut.mutate()}
              disabled={purgeResolvedMut.isPending}
              className="text-xs"
            >
              Purger les traités
            </Button>
            {selectedIds.size > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={bulkDeleteMut.isPending}
                onClick={() => bulkDeleteMut.mutate(Array.from(selectedIds))}
                className="text-xs gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Supprimer ({selectedIds.size})
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-3 sm:p-5 space-y-4">
          {/* Séparation par nature d'alerte : Surcharge / Sécurité / CSP / Autres */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-100">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
              Type d'alerte :
            </span>
            {(
              [
                {
                  key: "all" as AlertGroupKey,
                  label: "Toutes",
                  count: kpis?.totalEvents ?? 0,
                  activeCls: "bg-slate-900 text-white border-slate-900",
                },
                {
                  key: "overload" as AlertGroupKey,
                  label: "Surcharge et Système",
                  count: kpis?.overloadGroupCount ?? kpis?.overloadAndErrors ?? 0,
                  activeCls: "bg-amber-600 text-white border-amber-700",
                },
                {
                  key: "security" as AlertGroupKey,
                  label: "Sécurité et Menaces",
                  count: kpis?.securityGroupCount ?? kpis?.securityThreats ?? 0,
                  activeCls: "bg-red-600 text-white border-red-700",
                },
                {
                  key: "csp" as AlertGroupKey,
                  label: "CSP Navigateur",
                  count: kpis?.cspGroupCount ?? 0,
                  activeCls: "bg-indigo-600 text-white border-indigo-700",
                },
                {
                  key: "other" as AlertGroupKey,
                  label: "Autres",
                  count: kpis?.otherGroupCount ?? 0,
                  activeCls: "bg-slate-700 text-white border-slate-800",
                },
              ]
            ).map((grp) => {
              const active = alertGroup === grp.key;
              return (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => {
                    setAlertGroup(grp.key);
                    setCategory("all");
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? grp.activeCls
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {grp.label} ({grp.count})
                </button>
              );
            })}
          </div>

          {/* Pastilles dynamiques d'origine (APK / Desktop / Web) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAppNameFilter("all");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                appNameFilter === "all"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              Toutes ({kpis?.totalEvents ?? 0})
            </button>
            {appFilterItems.map((a) => (
              <button
                key={a.appName}
                type="button"
                onClick={() => {
                  setAppNameFilter(appNameFilter === a.appName ? "all" : a.appName);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  appNameFilter === a.appName
                    ? "bg-emerald-700 text-white border-emerald-800"
                    : a.events > 0
                      ? "bg-white text-slate-800 border-slate-300 hover:bg-slate-100"
                      : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {a.appName} ({a.events})
              </button>
            ))}
          </div>

          {/* Filtres */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher (IP, route, règle WAF, acteur, MITRE...)"
                className="pl-9 h-9 text-sm"
              />
            </div>

            <Select
              value={domainFilter}
              onValueChange={(v) => {
                setDomainFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm">
                <SelectValue placeholder="Domaine" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous domaines</SelectItem>
                {domainOptions.map((d) => (
                  <SelectItem key={d.code} value={d.code}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={category}
              onValueChange={(v) => {
                setCategory(v);
                if (v !== "all") setAlertGroup("all");
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm">
                <SelectValue placeholder="Catégorie" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes catégories</SelectItem>
                {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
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
              <SelectTrigger className="h-9 text-xs sm:text-sm">
                <SelectValue placeholder="Gravité" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes gravités</SelectItem>
                <SelectItem value="critical">Critique</SelectItem>
                <SelectItem value="high">Élevée</SelectItem>
                <SelectItem value="warning">Avertissement</SelectItem>
                <SelectItem value="info">Info</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={status}
              onValueChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9 text-xs sm:text-sm">
                <SelectValue placeholder="Statut" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous statuts</SelectItem>
                <SelectItem value="open">Ouvert</SelectItem>
                <SelectItem value="investigating">En analyse</SelectItem>
                <SelectItem value="resolved">Traité</SelectItem>
                <SelectItem value="false_positive">Faux positif</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {(sourceIpFilter || appNameFilter !== "all" || domainFilter !== "all" || alertGroup !== "all" || category !== "all" || severity !== "all" || status !== "all" || search) && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {sourceIpFilter && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-mono">
                  IP: {sourceIpFilter}
                  <button type="button" onClick={() => setSourceIpFilter("")}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => {
                  setAppNameFilter("all");
                  setDomainFilter("all");
                  setAlertGroup("all");
                  setCategory("all");
                  setSeverity("all");
                  setStatus("all");
                  setSourceIpFilter("");
                  setSearch("");
                  setPage(1);
                }}
              >
                <Filter className="h-3 w-3" />
                Réinitialiser les filtres
              </Button>
            </div>
          )}

          {/* Tableau */}
          <div
            ref={eventsWindow.scrollRef}
            onScroll={eventsWindow.onScroll}
            className="border rounded-md overflow-auto max-h-[68vh]"
          >
            <table className="w-full min-w-[980px] table-fixed text-sm">
              <colgroup>
                <col className="w-[40px]" />
                <col className="w-[125px]" />
                <col className="w-[140px]" />
                <col className="w-[120px]" />
                <col className="w-[130px]" />
                <col className="w-[145px]" />
                <col className="w-auto" />
                <col className="w-[105px]" />
                <col className="w-[88px]" />
              </colgroup>
              <thead className="bg-slate-50 text-slate-700 border-b sticky top-0 z-10">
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
                  <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap truncate">Origine et Domaine</th>
                  <th className="py-2.5 px-3 text-left font-semibold truncate">Gravité et Risque</th>
                  <th className="py-2.5 px-3 text-left font-semibold truncate">Catégorie / Règle</th>
                  <th className="py-2.5 px-3 text-left font-semibold truncate">Source (IP / Compte)</th>
                  <th className="py-2.5 px-3 text-left font-semibold truncate">Événement et Cible</th>
                  <th className="py-2.5 px-3 text-left font-semibold truncate">Statut</th>
                  <th className="py-2.5 px-3 text-right font-semibold truncate">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {listLoading ? (
                  <TableSkeleton columns={9} rows={6} rowClassName="h-[68px]" />
                ) : events.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-500">
                      <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
                      Aucun incident sécurité ou surcharge sur cette période.
                    </td>
                  </tr>
                ) : (
                  <>
                  {eventsWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={9} style={{ height: eventsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {eventsWindow.visibleItems.map((ev) => {
                    const sev = SEVERITY_META[ev.severity] || SEVERITY_META.info;
                    const st = STATUS_META[ev.status] || STATUS_META.open;
                    const appOrigin =
                      ev.clientApp ||
                      resolveClientAppIdentity({
                        userAgent: ev.userAgent,
                        domain: inferDomainFromApiPath(ev.path),
                        role: ev.actorRole,
                      });
                    return (
                      <tr key={ev.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-3 align-top">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(ev.id)}
                            onChange={() =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(ev.id)) next.delete(ev.id);
                                else next.add(ev.id);
                                return next;
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <div className="flex items-center gap-1 text-xs text-slate-800 font-medium">
                            <Clock className="h-3.5 w-3.5 text-slate-400" />
                            {fmtDateTime(ev.lastSeenAt)}
                          </div>
                          {ev.occurrenceCount > 1 && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono">
                              ×{ev.occurrenceCount} occurrences
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <div className="flex flex-col gap-0.5 items-start">
                            <Badge variant="outline" className={`text-[10px] font-semibold px-1.5 py-0.5 ${appOrigin.badgeClass}`}>
                              {appOrigin.appName}
                            </Badge>
                            {appOrigin.domain !== "GLOBAL" && (
                              <span className="text-[10px] text-slate-500 font-medium">
                                {appOrigin.domainLabel}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <Badge variant="outline" className={`text-[11px] font-semibold ${sev.className}`}>
                            {sev.label}
                          </Badge>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <div className="w-14 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  ev.riskScore >= 80
                                    ? "bg-red-600"
                                    : ev.riskScore >= 60
                                      ? "bg-orange-500"
                                      : ev.riskScore >= 35
                                        ? "bg-amber-500"
                                        : "bg-slate-400"
                                }`}
                                style={{ width: `${Math.min(100, Math.max(5, ev.riskScore))}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-mono text-slate-600">{ev.riskScore}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <div className="text-xs font-semibold text-slate-800 truncate max-w-full">
                            {CATEGORY_LABELS[ev.category] || ev.category}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-0.5">
                            {(() => {
                              const grpMeta = resolveAlertGroupMeta(ev.category);
                              return (
                                <Badge variant="outline" className={`text-[10px] font-semibold px-1.5 py-0 leading-4 ${grpMeta.className}`}>
                                  {grpMeta.label}
                                </Badge>
                              );
                            })()}
                            {ev.ruleId && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                                {ev.ruleId}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <button
                            type="button"
                            onClick={() => {
                              if (ev.sourceIp && ev.sourceIp !== "-") {
                                setSourceIpFilter(ev.sourceIp);
                                setPage(1);
                              }
                            }}
                            className="font-mono text-xs font-semibold text-slate-900 hover:underline"
                            title="Filtrer sur cette adresse IP"
                          >
                            {ev.sourceIp || "-"}
                          </button>
                          {ev.actorUsername && (
                            <div className="text-xs text-slate-500 mt-0.5">
                              @{ev.actorUsername} {ev.actorRole ? `(${ev.actorRole})` : ""}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top max-w-[380px]">
                          <div className="text-xs sm:text-sm text-slate-800 font-medium leading-snug">
                            {ev.summary}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] font-mono text-slate-500">
                            {ev.method && ev.path && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 truncate max-w-[260px]">
                                {ev.method} {ev.path}
                              </span>
                            )}
                            {ev.statusCode != null && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                HTTP {ev.statusCode}
                              </span>
                            )}
                            {ev.durationMs != null && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">
                                {ev.durationMs} ms
                              </span>
                            )}
                          </div>
                          {ev.mitreTactic && (
                            <div className="text-[10px] text-indigo-700 mt-1 font-medium">
                              MITRE ATT&amp;CK : {ev.mitreTactic}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap align-top">
                          <Badge variant="outline" className={`text-[11px] ${st.className}`}>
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
                              title="Inspecter les preuves techniques"
                              aria-label="Inspecter les preuves techniques"
                              onClick={() => handleOpenInspect(ev)}
                            >
                              <Settings2 className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                              title="Supprimer cet événement"
                              onClick={() => deleteMut.mutate(ev.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {eventsWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={9} style={{ height: eventsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-1">
            <div className="text-xs text-slate-500">
              {total} incident(s) - Page {page} / {totalPages}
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
        </CardContent>
      </Card>

      {/* Modale d'analyse forensique d'un incident */}
      <Dialog open={!!inspectEvent} onOpenChange={(o) => !o && setInspectEvent(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {inspectEvent && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 flex-wrap">
                  <span>Analyse d&apos;incident #{inspectEvent.id}</span>
                  <Badge
                    variant="outline"
                    className={SEVERITY_META[inspectEvent.severity]?.className || ""}
                  >
                    {SEVERITY_META[inspectEvent.severity]?.label || inspectEvent.severity} ({inspectEvent.riskScore}/100)
                  </Badge>
                  {inspectEvent.ruleId && (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {inspectEvent.ruleId}
                    </Badge>
                  )}
                </DialogTitle>
                <DialogDescription>{inspectEvent.summary}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border text-xs">
                  <div>
                    <span className="text-slate-500">IP Source :</span>{" "}
                    <strong className="font-mono">{inspectEvent.sourceIp || "-"}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Type :</span>{" "}
                    <strong className="font-mono">{inspectEvent.eventType}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Première détection :</span>{" "}
                    <strong>{fmtDateTime(inspectEvent.createdAt)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Dernière détection :</span>{" "}
                    <strong>
                      {fmtDateTime(inspectEvent.lastSeenAt)} (×{inspectEvent.occurrenceCount})
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Acteur :</span>{" "}
                    <strong>
                      {inspectEvent.actorUsername
                        ? `@${inspectEvent.actorUsername} (${inspectEvent.actorRole || "-"})`
                        : "Anonyme / Non authentifié"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Requête :</span>{" "}
                    <strong className="font-mono break-all">
                      {inspectEvent.method || "-"} {inspectEvent.path || "-"}
                    </strong>
                  </div>
                  {inspectEvent.mitreTactic && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-500">Tactique MITRE ATT&amp;CK :</span>{" "}
                      <strong className="text-indigo-700">{inspectEvent.mitreTactic}</strong>
                    </div>
                  )}
                  {inspectEvent.userAgent && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-500">User-Agent :</span>{" "}
                      <span className="font-mono break-all text-slate-700">{inspectEvent.userAgent}</span>
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-1.5">
                    Preuves techniques (Evidence)
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 text-xs font-mono overflow-x-auto max-h-56">
                    {JSON.stringify(inspectEvent.evidence || {}, null, 2)}
                  </pre>
                </div>

                <div className="border-t pt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-600 block mb-1">
                        Statut de traitement
                      </label>
                      <Select
                        value={nextStatus}
                        onValueChange={(v) => setNextStatus(v as SecurityEventRow["status"])}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="open">Ouvert</SelectItem>
                          <SelectItem value="investigating">En analyse</SelectItem>
                          <SelectItem value="resolved">Traité</SelectItem>
                          <SelectItem value="false_positive">Faux positif</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">
                      Note d&apos;investigation / résolution
                    </label>
                    <Textarea
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      rows={2}
                      placeholder="Ex: IP bloquée sur le pare-feu, faux positif vérifié, requête optimisée..."
                    />
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setInspectEvent(null)}>
                  Fermer
                </Button>
                <Button
                  type="button"
                  disabled={updateStatusMut.isPending}
                  onClick={() =>
                    updateStatusMut.mutate({
                      id: inspectEvent.id,
                      status: nextStatus,
                      resolutionNote,
                    })
                  }
                >
                  Enregistrer le statut
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modale Synthèse SOC (4 cartes KPI structurées sans débordement) */}
      <Dialog open={summaryModalOpen} onOpenChange={setSummaryModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Synthèse Sécurité, Surcharge et Système
            </DialogTitle>
            <DialogDescription className="text-xs">
              Indicateurs consolidés sur la période sélectionnée ({timeframe === "all" ? "Tout" : timeframe}).
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Alertes critiques ouvertes
                  </p>
                  <p className={`text-2xl font-bold mt-1 ${(kpis?.openHighCritical ?? 0) > 0 ? "text-red-600" : "text-slate-900"}`}>
                    {kpis?.openHighCritical ?? 0}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {kpis?.totalOccurrences ?? 0} occurrence(s) sur la période
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <ShieldAlert className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Intrusions et Force brute
                  </p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{kpis?.securityThreats ?? 0}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {kpis?.wafIntrusions ?? 0} WAF - {kpis?.bruteForceAlerts ?? 0} brute-force
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                  <Flame className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    Surcharges et Erreurs 5xx
                  </p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{kpis?.overloadAndErrors ?? 0}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {vitals?.errors5xxLastMinute ?? 0} erreur(s) 5xx / min
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border shadow-none">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                    IPs suspectes détectées
                  </p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{kpis?.suspectIps ?? 0}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {vitals?.authFailuresLast5Min ?? 0} échec(s) auth (5 min)
                  </p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <Globe className="h-5 w-5" />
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
