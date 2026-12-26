import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
  FileCode2,
  GitBranch,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiRequest } from "@/lib/queryClient";
import PartnerApiControlTab from "@/components/superadmin/PartnerApiControlTab";
import DbSessionsHealthTab from "@/components/superadmin/DbSessionsHealthTab";
import VpsInfraSection from "./VpsInfraSection";

interface OverviewResponse {
  windowHours: number;
  health: {
    apiStatus: string;
    dbHealthy: boolean;
    dbLatencyMs: number;
    uptimeSeconds: number;
    nodeVersion: string;
    memoryMb: { rss: number; heapUsed: number };
    telemetryCollector: {
      buffered: number;
      enqueued: number;
      flushed: number;
      dropped: number;
      failedFlushes: number;
      purged: number;
    };
  };
  summary: {
    totalRequests: number;
    error4xx: number;
    error5xx: number;
    conflict409: number;
    errorRatePercent: number;
    avgDurationMs: number;
    p50DurationMs: number;
    p95DurationMs: number;
  };
  byVersion: { apiVersion: string; count: number }[];
  byStatus: { statusCode: number; count: number }[];
}

interface EndpointItem {
  method: string;
  path: string;
  tag: string;
  summary: string;
  requiresAuth: boolean;
  supportsIdempotency: boolean;
  supportsOptimisticLock: boolean;
  has409: boolean;
  hits: number;
  errors: number;
  avgDurationMs: number;
}

interface EndpointsResponse {
  openApiAvailable: boolean;
  totalEndpoints: number;
  endpoints: EndpointItem[];
}

interface AuthDomainsResponse {
  windowHours: number;
  authModes: { authMode: string; count: number }[];
  authErrors: { unauthorized401: number; forbidden403: number };
  activeSessions: {
    totalActive: number;
    byDomain: { domain: string; activeCount: number }[];
  };
  controlledDomains: { domain: string; count: number; errors403: number }[];
  xDomainSignals: {
    isInformationalOnly: boolean;
    items: { xDomainHeader: string; count: number; errors403: number }[];
  };
  configuredDomains: { code: string; name: string; active: boolean; habilitatedUsers: number }[];
}

interface IdempotencyResponse {
  summary: { total: number; processing: number; completed: number; expired: number };
  telemetryBreakdown: { status: string; count: number }[];
  recent: {
    id: number;
    userId: number | null;
    method: string;
    path: string;
    status: string;
    statusCode: number | null;
    createdAt: string;
    updatedAt: string;
    expiresAt: string;
  }[];
}

interface ConflictsResponse {
  windowHours: number;
  summary: {
    total409: number;
    versionConflicts: number;
    idempotencyConcurrent: number;
    other409: number;
  };
  byRoute: { method: string; pathPattern: string; errorCode: string; count: number }[];
  recent: {
    id: number;
    createdAt: string;
    apiVersion: string;
    method: string;
    pathPattern: string;
    errorCode: string;
    durationMs: number;
    controlledDomain: string | null;
    userId: number | null;
  }[];
}

interface SyncResponse {
  totalMutations: number;
  byEntityAction: { entity: string; action: string; count: number }[];
  batchEndpointsTelemetry: { statusCode: number; count: number }[];
  recent: {
    id: number;
    deviceLabel: string;
    entity: string;
    action: string;
    userId: number | null;
    createdAt: string;
    appliedAt: string;
  }[];
}

interface EventsResponse {
  limit: number;
  offset: number;
  events: {
    id: number;
    createdAt: string;
    apiVersion: string;
    method: string;
    pathPattern: string;
    statusCode: number;
    errorCode: string | null;
    durationMs: number;
    controlledDomain: string | null;
    xDomainHeader: string | null;
    authMode: string;
    idempotencyStatus: string;
    userId: number | null;
  }[];
}

interface OpenApiResponse {
  openapi: string;
  info: { title?: string; version?: string; description?: string };
  servers: { url: string; description?: string }[];
  tags: { name: string; description?: string }[];
  stats: { paths: number; operations: number; schemas: number };
}

interface PerformanceResponse {
  windowHours: number;
  collector: OverviewResponse["health"]["telemetryCollector"];
  series: {
    bucket: string;
    requests: number;
    errors: number;
    avgDurationMs: number;
    p95DurationMs: number;
  }[];
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${seconds % 60}s`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function statusBadgeVariant(code: number): "default" | "secondary" | "destructive" | "outline" {
  if (code >= 500) return "destructive";
  if (code >= 400) return "secondary";
  return "default";
}

function methodColorClass(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "POST":
      return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    case "PUT":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    case "PATCH":
      return "bg-purple-500/15 text-purple-400 border-purple-500/30";
    case "DELETE":
      return "bg-rose-500/15 text-rose-400 border-rose-500/30";
    default:
      return "bg-slate-500/15 text-slate-300 border-slate-500/30";
  }
}

export default function ApiCenterPage() {
  const queryClient = useQueryClient();
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );
  const [windowHours, setWindowHours] = useState<string>("24");
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [endpointSearch, setEndpointSearch] = useState<string>("");
  const [methodFilter, setMethodFilter] = useState<string>("ALL");
  const [eventMethodFilter, setEventMethodFilter] = useState<string>("ALL");
  const [eventVersionFilter, setEventVersionFilter] = useState<string>("ALL");
  const [eventStatusFilter, setEventStatusFilter] = useState<string>("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const overviewQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/overview", windowHours],
    queryFn: () =>
      apiRequest<OverviewResponse>({
        url: `/api/v1/superadmin/api-center/overview?hours=${windowHours}`,
        method: "GET",
      }),
    refetchInterval: activeTab === "overview" ? 30_000 : false,
  });

  const endpointsQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/endpoints", windowHours],
    queryFn: () =>
      apiRequest<EndpointsResponse>({
        url: `/api/v1/superadmin/api-center/endpoints?hours=${windowHours}`,
        method: "GET",
      }),
    enabled: activeTab === "endpoints" || activeTab === "overview",
  });

  const authDomainsQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/auth-domains", windowHours],
    queryFn: () =>
      apiRequest<AuthDomainsResponse>({
        url: `/api/v1/superadmin/api-center/auth-domains?hours=${windowHours}`,
        method: "GET",
      }),
    enabled: activeTab === "auth" || activeTab === "versions",
  });

  const idempotencyQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/idempotency", windowHours],
    queryFn: () =>
      apiRequest<IdempotencyResponse>({
        url: `/api/v1/superadmin/api-center/idempotency?hours=${windowHours}&limit=25`,
        method: "GET",
      }),
    enabled: activeTab === "idempotency",
  });

  const conflictsQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/conflicts", windowHours],
    queryFn: () =>
      apiRequest<ConflictsResponse>({
        url: `/api/v1/superadmin/api-center/conflicts?hours=${windowHours}&limit=50`,
        method: "GET",
      }),
    enabled: activeTab === "conflicts",
  });

  const syncQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/sync"],
    queryFn: () =>
      apiRequest<SyncResponse>({
        url: "/api/v1/superadmin/api-center/sync?limit=30",
        method: "GET",
      }),
    enabled: activeTab === "sync",
  });

  const eventsUrl = useMemo(() => {
    const params = new URLSearchParams({ limit: "50", offset: "0" });
    if (eventMethodFilter !== "ALL") params.set("method", eventMethodFilter);
    if (eventVersionFilter !== "ALL") params.set("apiVersion", eventVersionFilter);
    if (eventStatusFilter.trim()) params.set("statusCode", eventStatusFilter.trim());
    return `/api/v1/superadmin/api-center/events?${params.toString()}`;
  }, [eventMethodFilter, eventVersionFilter, eventStatusFilter]);

  const eventsQuery = useQuery({
    queryKey: [eventsUrl],
    queryFn: () => apiRequest<EventsResponse>({ url: eventsUrl, method: "GET" }),
    enabled: activeTab === "events",
  });

  const openApiQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/openapi"],
    queryFn: () =>
      apiRequest<OpenApiResponse>({
        url: "/api/v1/superadmin/api-center/openapi",
        method: "GET",
      }),
    enabled: activeTab === "events" || activeTab === "endpoints",
  });

  const performanceQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/performance", windowHours],
    queryFn: () =>
      apiRequest<PerformanceResponse>({
        url: `/api/v1/superadmin/api-center/performance?hours=${windowHours}`,
        method: "GET",
      }),
    enabled: activeTab === "versions" || activeTab === "overview",
  });

  const deferredEndpointSearch = useDeferredValue(endpointSearch);

  const filteredEndpoints = useMemo(() => {
    const raw = endpointsQuery.data?.endpoints;
    const list = Array.isArray(raw) ? raw : [];
    const q = deferredEndpointSearch.trim().toLowerCase();
    return list.filter((ep) => {
      if (methodFilter !== "ALL" && ep.method !== methodFilter) return false;
      if (!q) return true;
      return (
        String(ep.path || "").toLowerCase().includes(q) ||
        String(ep.tag || "").toLowerCase().includes(q) ||
        String(ep.summary || "").toLowerCase().includes(q)
      );
    });
  }, [endpointsQuery.data, deferredEndpointSearch, methodFilter]);

  const endpointsWindow = useVirtualTableWindow(filteredEndpoints, {
    rowHeight: 46,
    viewportHeight: 520,
    overscan: 10,
    threshold: 50,
    resetKey: `${deferredEndpointSearch}|${methodFilter}`,
  });

  const apiEventsList = eventsQuery.data?.events ?? [];
  const apiEventsWindow = useVirtualTableWindow(apiEventsList, {
    rowHeight: 44,
    viewportHeight: 520,
    overscan: 10,
    threshold: 50,
    resetKey: eventsUrl,
  });

  const chartSeries = useMemo(() => {
    const raw = performanceQuery.data?.series;
    return (Array.isArray(raw) ? raw : []).map((item) => ({
      ...item,
      label: formatDateTime(item.bucket),
    }));
  }, [performanceQuery.data]);

  const overview =
    overviewQuery.data &&
    typeof overviewQuery.data === "object" &&
    !Array.isArray(overviewQuery.data) &&
    "health" in overviewQuery.data &&
    overviewQuery.data.health
      ? overviewQuery.data
      : undefined;

  const hasApiLoadError =
    isOffline ||
    overviewQuery.isError ||
    authDomainsQuery.isError ||
    endpointsQuery.isError ||
    idempotencyQuery.isError ||
    conflictsQuery.isError ||
    syncQuery.isError ||
    eventsQuery.isError;

  const handleRetryAll = () => {
    void queryClient.invalidateQueries({
      predicate: (q) =>
        Array.isArray(q.queryKey) &&
        typeof q.queryKey[0] === "string" &&
        q.queryKey[0].includes("/api-center/"),
    });
  };

  return (
    <div className="space-y-5 w-full px-2 sm:px-4 py-3">
      {/* Bandeau hors-ligne / erreur réseau non bloquant */}
      {hasApiLoadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="leading-snug">
              {isOffline
                ? "Connexion Internet requise pour charger les statistiques API en temps réel. Les dernières données disponibles sont affichées."
                : "Certaines statistiques API n'ont pas pu être actualisées (serveur momentanément injoignable)."}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRetryAll}
            className="h-8 bg-white border-amber-300 text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Réessayer
          </Button>
        </div>
      )}
      {/* En-tête épuré */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          Supervision temps réel, versionnement `/api/v1` vs `/api`, idempotence, conflits 409 et OpenAPI 3.1.
        </p>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSummaryModalOpen(true)}
            className="h-9 gap-1.5 text-xs sm:text-sm"
            title="Voir les indicateurs clés de supervision API"
          >
            <BarChart3 className="h-4 w-4 text-teal-600" />
            Synthèse API
          </Button>
          <Select value={windowHours} onValueChange={setWindowHours}>
            <SelectTrigger className="w-[155px]">
              <SelectValue placeholder="Fenêtre" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Dernière heure</SelectItem>
              <SelectItem value="24">24 heures</SelectItem>
              <SelectItem value="72">72 heures</SelectItem>
              <SelectItem value="168">7 jours</SelectItem>
              <SelectItem value="720">30 jours</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Onglets modulaires */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex flex-nowrap overflow-x-auto max-w-full h-auto gap-1 justify-start">
          <TabsTrigger value="overview" className="whitespace-nowrap px-2.5 text-xs">Vue générale</TabsTrigger>
          <TabsTrigger value="endpoints" className="whitespace-nowrap px-2.5 text-xs">Catalogue API</TabsTrigger>
          <TabsTrigger value="versions" className="whitespace-nowrap px-2.5 text-xs">Versions et Perf</TabsTrigger>
          <TabsTrigger value="auth" className="whitespace-nowrap px-2.5 text-xs">Auth et Domaines</TabsTrigger>
          <TabsTrigger value="db-sessions" className="whitespace-nowrap px-2.5 text-xs">Sessions et Santé DB</TabsTrigger>
          <TabsTrigger value="idempotency" className="whitespace-nowrap px-2.5 text-xs">Idempotence</TabsTrigger>
          <TabsTrigger value="conflicts" className="whitespace-nowrap px-2.5 text-xs">Conflits 409</TabsTrigger>
          <TabsTrigger value="sync" className="whitespace-nowrap px-2.5 text-xs">Sync offline</TabsTrigger>
          <TabsTrigger value="events" className="whitespace-nowrap px-2.5 text-xs">Journal et OpenAPI</TabsTrigger>
          <TabsTrigger value="partners" className="whitespace-nowrap px-2.5 text-xs">Clés API</TabsTrigger>
        </TabsList>

        {/* 1. Vue générale */}
        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Colonne gauche : Collecteur de télémétrie + Répartition des statuts HTTP descendue en dessous */}
            <div className="xl:col-span-5 space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Database className="h-4 w-4" />
                    Collecteur de télémétrie (Buffer mémoire)
                  </CardTitle>
                  <CardDescription>
                    Collecte asynchrone non bloquante vers `api_telemetry_events`
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">En attente (buffer)</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.buffered ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">Capturés</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.enqueued ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">Persistés (flush)</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.flushed ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">Évictions (buffer plein)</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.dropped ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">Échecs flush SQL</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.failedFlushes ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-md border flex flex-col items-center justify-center text-center">
                    <div className="text-muted-foreground text-xs">Purgés</div>
                    <div className="text-lg font-semibold mt-0.5">
                      {overview?.health?.telemetryCollector?.purged ?? 0}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Répartition des statuts HTTP</CardTitle>
                  <CardDescription>Fenêtre de {windowHours}h</CardDescription>
                </CardHeader>
                <CardContent>
                  {overview?.byStatus && overview.byStatus.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {overview.byStatus.map((st) => (
                        <div
                          key={st.statusCode}
                          className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
                        >
                          <Badge variant={statusBadgeVariant(st.statusCode)}>{st.statusCode}</Badge>
                          <span className="font-semibold">{st.count}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Aucun événement HTTP enregistré sur cette fenêtre.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Colonne droite : Supervision complète VPS, Domaine, Abonnements, Évolution Go & Console */}
            <div className="xl:col-span-7">
              <VpsInfraSection />
            </div>
          </div>
        </TabsContent>

        {/* 2. Catalogue API */}
        <TabsContent value="endpoints" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    Catalogue des endpoints ({filteredEndpoints.length} / {endpointsQuery.data?.totalEndpoints ?? 0})
                  </CardTitle>
                  <CardDescription>
                    Source : `docs/openapi.yaml` croisée avec la télémétrie réelle (`/api/v1` et `/api`)
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="relative">
                    <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                    <Input
                      value={endpointSearch}
                      onChange={(e) => setEndpointSearch(e.target.value)}
                      placeholder="Filtrer chemin, tag..."
                      className="pl-8 w-[220px]"
                    />
                  </div>
                  <Select value={methodFilter} onValueChange={setMethodFilter}>
                    <SelectTrigger className="w-[120px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Toutes</SelectItem>
                      <SelectItem value="GET">GET</SelectItem>
                      <SelectItem value="POST">POST</SelectItem>
                      <SelectItem value="PUT">PUT</SelectItem>
                      <SelectItem value="PATCH">PATCH</SelectItem>
                      <SelectItem value="DELETE">DELETE</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div
                ref={endpointsWindow.scrollRef}
                onScroll={endpointsWindow.onScroll}
                className="overflow-x-auto max-h-[520px] overflow-y-auto border-t"
              >
                <table className="w-full min-w-[820px] table-fixed text-sm">
                  <colgroup>
                    <col className="w-[90px]" />
                    <col className="w-[34%]" />
                    <col className="w-[15%]" />
                    <col className="w-[22%]" />
                    <col className="w-[85px]" />
                    <col className="w-[85px]" />
                    <col className="w-[95px]" />
                  </colgroup>
                  <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                    <TableRow>
                      <TableHead className="truncate">Méthode</TableHead>
                      <TableHead className="truncate">Chemin</TableHead>
                      <TableHead className="truncate">Domaine / Tag</TableHead>
                      <TableHead className="truncate">Protections</TableHead>
                      <TableHead className="text-right truncate">Appels</TableHead>
                      <TableHead className="text-right truncate">Erreurs</TableHead>
                      <TableHead className="text-right truncate">Durée moy.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {endpointsWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={7} style={{ height: endpointsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {endpointsWindow.visibleItems.map((ep) => (
                      <TableRow key={`${ep.method}-${ep.path}`} className="h-[46px]">
                        <TableCell className="py-2">
                          <Badge variant="outline" className={methodColorClass(ep.method)}>
                            {ep.method}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-2 font-mono text-xs truncate" title={ep.path}>
                          {ep.path}
                        </TableCell>
                        <TableCell className="py-2 text-xs truncate" title={ep.tag}>
                          {ep.tag}
                        </TableCell>
                        <TableCell className="py-2">
                          <div className="flex flex-nowrap gap-1 overflow-hidden">
                            {ep.requiresAuth && <Badge variant="secondary" className="shrink-0">Auth</Badge>}
                            {ep.supportsIdempotency && <Badge variant="outline" className="shrink-0">Idempotence</Badge>}
                            {ep.supportsOptimisticLock && (
                              <Badge variant="outline" className="border-amber-500/40 text-amber-500 shrink-0">
                                Verrou 409
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="py-2 text-right font-medium tabular-nums">{ep.hits}</TableCell>
                        <TableCell className="py-2 text-right tabular-nums">{ep.errors}</TableCell>
                        <TableCell className="py-2 text-right tabular-nums">{ep.avgDurationMs} ms</TableCell>
                      </TableRow>
                    ))}
                    {endpointsWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={7} style={{ height: endpointsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {filteredEndpoints.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-muted-foreground py-6">
                          Aucun endpoint correspondant.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. Versions & Performances */}
        <TabsContent value="versions" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <GitBranch className="h-4 w-4" />
                  Répartition `/api/v1` vs `/api`
                </CardTitle>
                <CardDescription>Suivi de migration des clients vers v1</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {(overview?.byVersion ?? []).length > 0 ? (
                  (overview?.byVersion ?? []).map((v) => {
                    const total = overview?.summary?.totalRequests || 1;
                    const pct = Math.round(((v.count ?? 0) / total) * 100);
                    return (
                      <div key={v.apiVersion} className="space-y-1">
                        <div className="flex justify-between text-sm">
                          <span className="font-medium">
                            {v.apiVersion === "v1" ? "/api/v1 (principal)" : "/api (legacy)"}
                          </span>
                          <span>
                            {v.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-muted overflow-hidden">
                          <div
                            className={v.apiVersion === "v1" ? "h-full bg-emerald-500" : "h-full bg-amber-500"}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-sm text-muted-foreground">Aucune donnée de version disponible.</p>
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Volume et Erreurs horaires</CardTitle>
                <CardDescription>Évolution sur les {windowHours} dernières heures</CardDescription>
              </CardHeader>
              <CardContent className="h-[260px]">
                {chartSeries.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartSeries}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="requests" name="Requêtes" fill="#10b981" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="errors" name="Erreurs" fill="#ef4444" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
                    Aucune série horaire enregistrée sur la période.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Latence moyenne et p95 (ms)</CardTitle>
            </CardHeader>
            <CardContent className="h-[240px]">
              {chartSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="avgDurationMs"
                      name="Moyenne (ms)"
                      stroke="#38bdf8"
                      fill="#38bdf8"
                      fillOpacity={0.2}
                    />
                    <Area
                      type="monotone"
                      dataKey="p95DurationMs"
                      name="p95 (ms)"
                      stroke="#f59e0b"
                      fill="#f59e0b"
                      fillOpacity={0.15}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
                  Aucune métrique de latence disponible.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. Authentification et domaines */}
        <TabsContent value="auth" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Lock className="h-4 w-4" />
                  Modes d'authentification
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {(authDomainsQuery.data?.authModes ?? []).map((m) => (
                  <div key={m.authMode} className="flex justify-between border-b pb-1">
                    <span className="font-mono">{m.authMode}</span>
                    <span className="font-semibold">{m.count}</span>
                  </div>
                ))}
                {(authDomainsQuery.data?.authModes ?? []).length === 0 && (
                  <p className="text-muted-foreground">Aucune donnée.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" />
                  Rejets d'accès et Sessions actives
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>Erreurs 401 (non authentifié)</span>
                  <Badge variant="secondary">{authDomainsQuery.data?.authErrors?.unauthorized401 ?? 0}</Badge>
                </div>
                <div className="flex justify-between">
                  <span>Erreurs 403 (accès refusé)</span>
                  <Badge variant="destructive">{authDomainsQuery.data?.authErrors?.forbidden403 ?? 0}</Badge>
                </div>
                <div className="flex justify-between pt-2 border-t">
                  <span>Sessions actives (agrégées)</span>
                  <span className="font-semibold">{authDomainsQuery.data?.activeSessions?.totalActive ?? 0}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Domaines configurés (`user_domains`)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {(authDomainsQuery.data?.configuredDomains ?? []).map((d) => (
                  <div key={d.code} className="flex items-center justify-between">
                    <span>
                      {d.code} <span className="text-xs text-muted-foreground">({d.name})</span>
                    </span>
                    <Badge variant="outline">{d.habilitatedUsers} utilisateurs</Badge>
                  </div>
                ))}
                {(authDomainsQuery.data?.configuredDomains ?? []).length === 0 && (
                  <p className="text-muted-foreground">Aucun domaine configuré.</p>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Activité par domaine contrôlé côté serveur</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Domaine contrôlé</TableHead>
                      <TableHead className="text-right">Requêtes</TableHead>
                      <TableHead className="text-right">Refus 403</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(authDomainsQuery.data?.controlledDomains ?? []).map((d) => (
                      <TableRow key={d.domain}>
                        <TableCell className="font-medium">{d.domain}</TableCell>
                        <TableCell className="text-right">{d.count}</TableCell>
                        <TableCell className="text-right">{d.errors403}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  Signaux `X-Domain`
                  <Badge variant="outline">Informatif uniquement</Badge>
                </CardTitle>
                <CardDescription>
                  L'en-tête client `X-Domain` ne confère jamais de droits ; seuls les contrôles serveur font foi.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>En-tête `X-Domain`</TableHead>
                      <TableHead className="text-right">Requêtes</TableHead>
                      <TableHead className="text-right">Refus 403</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(authDomainsQuery.data?.xDomainSignals?.items ?? []).map((item) => (
                      <TableRow key={item.xDomainHeader}>
                        <TableCell className="font-mono text-xs">{item.xDomainHeader}</TableCell>
                        <TableCell className="text-right">{item.count}</TableCell>
                        <TableCell className="text-right">{item.errors403}</TableCell>
                      </TableRow>
                    ))}
                    {(authDomainsQuery.data?.xDomainSignals?.items ?? []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={3} className="text-center text-muted-foreground py-4">
                          Aucun signal `X-Domain` enregistré.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 5. Idempotence */}
        <TabsContent value="idempotency" className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <KeyRound className="h-4 w-4" /> Total clés
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold">
                {idempotencyQuery.data?.summary?.total ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Terminées (`completed`)</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-emerald-500">
                {idempotencyQuery.data?.summary?.completed ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">En cours (`processing`)</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-amber-500">
                {idempotencyQuery.data?.summary?.processing ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Expirées (&gt; 72h)</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-muted-foreground">
                {idempotencyQuery.data?.summary?.expired ?? 0}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Opérations d'idempotence récentes (anonymisées)</CardTitle>
              <CardDescription>
                Aucune clé brute, aucun `request_hash`, aucun `lock_token` ni corps de réponse n'est exposé.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Méthode</TableHead>
                    <TableHead>Chemin</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead>HTTP</TableHead>
                    <TableHead>Utilisateur</TableHead>
                    <TableHead>Créé le</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(idempotencyQuery.data?.recent ?? []).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.id}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={methodColorClass(row.method)}>
                          {row.method}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{row.path}</TableCell>
                      <TableCell>
                        <Badge variant={row.status === "completed" ? "default" : "secondary"}>
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell>{row.statusCode ?? "-"}</TableCell>
                      <TableCell>{row.userId ?? "-"}</TableCell>
                      <TableCell className="text-xs">{formatDateTime(row.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                  {(idempotencyQuery.data?.recent ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground py-6">
                        Aucune clé d'idempotence enregistrée.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 6. Conflits 409 */}
        <TabsContent value="conflicts" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-500" /> Total 409
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold">
                {conflictsQuery.data?.summary?.total409 ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">`VERSION_CONFLICT` (Lot 3)</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-amber-500">
                {conflictsQuery.data?.summary?.versionConflicts ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">`IDEMPOTENCY_CONCURRENT_IN_PROGRESS`</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-sky-500">
                {conflictsQuery.data?.summary?.idempotencyConcurrent ?? 0}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Routes concernées par les conflits HTTP 409</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Méthode</TableHead>
                    <TableHead>Chemin normalisé</TableHead>
                    <TableHead>Code erreur</TableHead>
                    <TableHead className="text-right">Volume</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(conflictsQuery.data?.byRoute ?? []).map((r, idx) => (
                    <TableRow key={`${r.method}-${r.pathPattern}-${r.errorCode}-${idx}`}>
                      <TableCell>
                        <Badge variant="outline" className={methodColorClass(r.method)}>
                          {r.method}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.pathPattern}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{r.errorCode}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-semibold">{r.count}</TableCell>
                    </TableRow>
                  ))}
                  {(conflictsQuery.data?.byRoute ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground py-6">
                        Aucun conflit 409 enregistré sur cette fenêtre.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 7. Synchronisation offline */}
        <TabsContent value="sync" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <WifiOff className="h-4 w-4" />
                  Mutations offline appliquées (`client_mutations`)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold mb-3">{syncQuery.data?.totalMutations ?? 0}</div>
                <div className="space-y-1 text-sm">
                  {(syncQuery.data?.byEntityAction ?? []).map((ea) => (
                    <div key={`${ea.entity}-${ea.action}`} className="flex justify-between">
                      <span className="font-mono">
                        {ea.entity}.{ea.action}
                      </span>
                      <span className="font-semibold">{ea.count}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Télémétrie `/sync/batch`</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {(syncQuery.data?.batchEndpointsTelemetry ?? []).map((b) => (
                  <div key={b.statusCode} className="flex justify-between">
                    <Badge variant={statusBadgeVariant(b.statusCode)}>{b.statusCode}</Badge>
                    <span className="font-semibold">{b.count}</span>
                  </div>
                ))}
                {(syncQuery.data?.batchEndpointsTelemetry ?? []).length === 0 && (
                  <p className="text-muted-foreground">Aucun appel `/sync/*` capturé.</p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Dernières synchronisations (appareils hachés)</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Appareil</TableHead>
                    <TableHead>Entité</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Utilisateur</TableHead>
                    <TableHead>Appliqué le</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(syncQuery.data?.recent ?? []).map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{item.id}</TableCell>
                      <TableCell className="font-mono text-xs">{item.deviceLabel}</TableCell>
                      <TableCell>{item.entity}</TableCell>
                      <TableCell>{item.action}</TableCell>
                      <TableCell>{item.userId ?? "-"}</TableCell>
                      <TableCell className="text-xs">{formatDateTime(item.appliedAt)}</TableCell>
                    </TableRow>
                  ))}
                  {(syncQuery.data?.recent ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-6">
                        Aucune mutation offline enregistrée.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 8. Journal & OpenAPI */}
        <TabsContent value="events" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <FileCode2 className="h-4 w-4" />
                    Spécification OpenAPI {openApiQuery.data?.openapi ?? "3.1.0"}
                  </CardTitle>
                  <CardDescription>
                    {openApiQuery.data?.info?.title ?? "SCODI API"} -{" "}
                    {openApiQuery.data?.stats?.paths ?? 0} chemins,{" "}
                    {openApiQuery.data?.stats?.operations ?? 0} opérations,{" "}
                    {openApiQuery.data?.stats?.schemas ?? 0} schémas
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open("/api/v1/superadmin/api-center/openapi?format=yaml", "_blank")}
                >
                  <Download className="h-4 w-4 mr-2" />
                  Télécharger YAML
                </Button>
              </div>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Journal des événements anonymisés</CardTitle>
                  <CardDescription>Derniers événements persistés dans `api_telemetry_events`</CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select value={eventVersionFilter} onValueChange={setEventVersionFilter}>
                    <SelectTrigger className="w-[120px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">v1 + legacy</SelectItem>
                      <SelectItem value="v1">v1</SelectItem>
                      <SelectItem value="legacy">legacy</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={eventMethodFilter} onValueChange={setEventMethodFilter}>
                    <SelectTrigger className="w-[115px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Méthode</SelectItem>
                      <SelectItem value="GET">GET</SelectItem>
                      <SelectItem value="POST">POST</SelectItem>
                      <SelectItem value="PUT">PUT</SelectItem>
                      <SelectItem value="PATCH">PATCH</SelectItem>
                      <SelectItem value="DELETE">DELETE</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={eventStatusFilter}
                    onChange={(e) => setEventStatusFilter(e.target.value)}
                    placeholder="Statut (ex: 409)"
                    className="w-[130px]"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div
                ref={apiEventsWindow.scrollRef}
                onScroll={apiEventsWindow.onScroll}
                className="overflow-x-auto max-h-[520px] overflow-y-auto border-t"
              >
                <table className="w-full min-w-[960px] table-fixed text-sm">
                  <colgroup>
                    <col className="w-[140px]" />
                    <col className="w-[75px]" />
                    <col className="w-[82px]" />
                    <col className="w-[24%]" />
                    <col className="w-[75px]" />
                    <col className="w-[14%]" />
                    <col className="w-[80px]" />
                    <col className="w-[100px]" />
                    <col className="w-[130px]" />
                  </colgroup>
                  <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                    <TableRow>
                      <TableHead className="truncate">Horodatage</TableHead>
                      <TableHead className="truncate">Version</TableHead>
                      <TableHead className="truncate">Méthode</TableHead>
                      <TableHead className="truncate">Chemin</TableHead>
                      <TableHead className="truncate">Statut</TableHead>
                      <TableHead className="truncate">Code erreur</TableHead>
                      <TableHead className="truncate">Durée</TableHead>
                      <TableHead className="truncate">Domaine</TableHead>
                      <TableHead className="truncate">Auth / Idemp.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {apiEventsWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={9} style={{ height: apiEventsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {apiEventsWindow.visibleItems.map((ev) => (
                      <TableRow key={ev.id} className="h-[44px]">
                        <TableCell className="py-1.5 text-xs truncate">{formatDateTime(ev.createdAt)}</TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant="outline">{ev.apiVersion}</Badge>
                        </TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant="outline" className={methodColorClass(ev.method)}>
                            {ev.method}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-1.5 font-mono text-xs truncate" title={ev.pathPattern}>
                          {ev.pathPattern}
                        </TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant={statusBadgeVariant(ev.statusCode)}>{ev.statusCode}</Badge>
                        </TableCell>
                        <TableCell className="py-1.5 font-mono text-xs truncate" title={ev.errorCode ?? "-"}>
                          {ev.errorCode ?? "-"}
                        </TableCell>
                        <TableCell className="py-1.5 text-xs tabular-nums">{ev.durationMs} ms</TableCell>
                        <TableCell className="py-1.5 text-xs truncate">{ev.controlledDomain ?? "-"}</TableCell>
                        <TableCell className="py-1.5 text-xs truncate">
                          {ev.authMode} / {ev.idempotencyStatus}
                        </TableCell>
                      </TableRow>
                    ))}
                    {apiEventsWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={9} style={{ height: apiEventsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {apiEventsList.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center text-muted-foreground py-6">
                          Aucun événement correspondant aux filtres.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="partners" className="space-y-4">
          <PartnerApiControlTab />
        </TabsContent>

        <TabsContent value="db-sessions" className="space-y-4">
          <DbSessionsHealthTab />
        </TabsContent>
      </Tabs>

      {/* Modale Synthèse API (4 cartes KPI structurées sans débordement) */}
      <Dialog open={summaryModalOpen} onOpenChange={setSummaryModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Synthèse de supervision API
            </DialogTitle>
            <DialogDescription className="text-xs">
              Indicateurs clés en temps réel sur la fenêtre sélectionnée ({windowHours} h).
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3.5 px-4 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Disponibilité et Base
                </CardTitle>
                {overview?.health?.dbHealthy ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 text-rose-500 shrink-0" />
                )}
              </CardHeader>
              <CardContent className="px-4 pb-3.5">
                <div className="text-xl font-bold">
                  {overviewQuery.isLoading
                    ? "..."
                    : overview?.health?.dbHealthy
                      ? "Opérationnel"
                      : "Dégradé"}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  DB : {overview?.health?.dbLatencyMs ?? 0} ms - Uptime :{" "}
                  {overview?.health ? formatUptime(overview.health.uptimeSeconds) : "-"}
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3.5 px-4 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Volume et Taux d&apos;erreur
                </CardTitle>
                <Activity className="h-4 w-4 text-sky-500 shrink-0" />
              </CardHeader>
              <CardContent className="px-4 pb-3.5">
                <div className="text-xl font-bold tabular-nums">
                  {overview?.summary?.totalRequests ?? 0}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Erreurs : {overview?.summary?.errorRatePercent ?? 0}% ({overview?.summary?.error4xx ?? 0} 4xx /{" "}
                  {overview?.summary?.error5xx ?? 0} 5xx)
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3.5 px-4 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Latence (Moy / p95)
                </CardTitle>
                <Clock className="h-4 w-4 text-amber-500 shrink-0" />
              </CardHeader>
              <CardContent className="px-4 pb-3.5">
                <div className="text-xl font-bold tabular-nums">
                  {overview?.summary?.avgDurationMs ?? 0} ms
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  p50 : {overview?.summary?.p50DurationMs ?? 0} ms - p95 : {overview?.summary?.p95DurationMs ?? 0} ms
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3.5 px-4 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Conflits 409 et Runtime
                </CardTitle>
                <Cpu className="h-4 w-4 text-purple-500 shrink-0" />
              </CardHeader>
              <CardContent className="px-4 pb-3.5">
                <div className="text-xl font-bold tabular-nums">
                  {overview?.summary?.conflict409 ?? 0}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {overview?.health?.nodeVersion ?? "Node"} - Heap {overview?.health?.memoryMb?.heapUsed ?? 0} MB / RSS{" "}
                  {overview?.health?.memoryMb?.rss ?? 0} MB
                </p>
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
