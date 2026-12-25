import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Database,
  Download,
  Pencil,
  Play,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

type CampaignTemporalStatus = "unconfigured" | "inactive" | "before_open" | "open" | "after_close";
type SnapshotPhase = "before" | "during" | "after" | "manual";

interface CampaignWindowInfo {
  id: number | null;
  year: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  status: CampaignTemporalStatus;
  recommendedPhase: SnapshotPhase;
  daysUntilStart: number | null;
  daysRemaining: number | null;
}

interface DbSessionsHealthData {
  capturedAt: string;
  campaign: CampaignWindowInfo;
  activeSessions: {
    available: boolean;
    total: number;
    active: number;
    inactive: number;
    stale30d: number;
    purgable30d: number;
    inactivityLockMs?: number;
  };
  httpSessions: {
    available: boolean;
    storeType: "redis" | "postgres_custom" | "memory";
    total: number;
    active: number;
    expired: number;
    maxAgeMs: number;
    pruneIntervalMs: number;
    saveUninitialized: boolean;
    rolling: boolean;
  };
  postgres: {
    available: boolean;
    maxConnections: number;
    totalConnections: number;
    activeConnections: number;
    idleConnections: number;
    idleInTransaction: number;
    usagePercent: number;
    alertLevel: "ok" | "warning" | "critical";
    poolMax: number;
    statementTimeoutMs: number;
    idleInTransactionTimeoutMs: number;
    startupTimeoutsEnabled: boolean;
    byState: { state: string; count: number }[];
    longIdleInTransaction: {
      pid: number;
      username: string;
      applicationName: string;
      state: string;
      durationSeconds: number;
      queryPreview: string;
    }[];
  };
}

interface SnapshotRecord {
  id: number;
  label: string;
  phase: SnapshotPhase;
  source: "auto" | "manual";
  campaignId: number | null;
  campaignYear: string | null;
  campaignStartDate: string | null;
  campaignEndDate: string | null;
  createdByUserId: number | null;
  activeSessionsTotal: number;
  activeSessionsActive: number;
  activeSessionsInactive: number;
  activeSessionsPurgable30d: number;
  httpSessionsTotal: number;
  httpSessionsActive: number;
  httpSessionsExpired: number;
  pgMaxConnections: number;
  pgTotalConnections: number;
  pgActiveConnections: number;
  pgIdleConnections: number;
  pgIdleInTx: number;
  pgUsagePercent: number;
  createdAt: string;
}

interface HealthResponse {
  health: DbSessionsHealthData;
  snapshots: SnapshotRecord[];
}

interface DryRunPreview {
  checkedAt: string;
  httpSessionsToDelete: number;
  activeSessionsToDelete: number;
  totalToDelete: number;
  ruleDescription: {
    httpSessions: string;
    activeSessions: string;
  };
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatYmd(ymd: string | null | undefined): string {
  if (!ymd) return "-";
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDelta(before: number, after: number): string {
  const diff = Number((after - before).toFixed(2));
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

function phaseLabel(phase: SnapshotPhase): string {
  switch (phase) {
    case "before":
      return "Avant campagne";
    case "during":
      return "Pendant campagne";
    case "after":
      return "Après campagne";
    default:
      return "Manuel";
  }
}

function campaignStatusBadge(status: CampaignTemporalStatus) {
  switch (status) {
    case "open":
      return <Badge className="bg-emerald-600 text-white">Campagne ouverte</Badge>;
    case "before_open":
      return <Badge variant="secondary">Avant ouverture</Badge>;
    case "after_close":
      return <Badge variant="outline">Campagne fermée</Badge>;
    case "inactive":
      return <Badge variant="destructive">Campagne désactivée</Badge>;
    default:
      return <Badge variant="outline">Non configurée</Badge>;
  }
}

function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "-";
  if (ms % 86_400_000 === 0) return `${ms / 86_400_000}j`;
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms >= 60_000 && ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return secs > 0 ? `${mins} min ${secs} s` : `${mins} min`;
}

export default function DbSessionsHealthTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [selectedPhase, setSelectedPhase] = useState<SnapshotPhase | "auto">("auto");
  const [baselineId, setBaselineId] = useState<string>("auto");
  const [targetId, setTargetId] = useState<string>("live");
  const [dryRunPreview, setDryRunPreview] = useState<DryRunPreview | null>(null);
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false);
  const [maxAgeValue, setMaxAgeValue] = useState<string>("30");
  const [maxAgeUnit, setMaxAgeUnit] = useState<"days" | "hours" | "minutes">("days");
  const [pruneMinutesInput, setPruneMinutesInput] = useState<string>("60");
  const [inactivityDialogOpen, setInactivityDialogOpen] = useState(false);
  const [inactivityValue, setInactivityValue] = useState<string>("4");
  const [inactivityUnit, setInactivityUnit] = useState<"hours" | "minutes" | "seconds">("minutes");

  const healthQuery = useQuery({
    queryKey: ["/api/v1/superadmin/api-center/db-sessions-health"],
    queryFn: () =>
      apiRequest<HealthResponse>({
        url: "/api/v1/superadmin/api-center/db-sessions-health?limit=30",
        method: "GET",
      }),
    refetchInterval: 30_000,
  });

  const captureMutation = useMutation({
    mutationFn: async () => {
      const effectivePhase =
        selectedPhase === "auto"
          ? healthQuery.data?.health.campaign.recommendedPhase ?? "manual"
          : selectedPhase;
      return apiRequest<{ snapshot: SnapshotRecord; snapshots: SnapshotRecord[] }>({
        url: "/api/v1/superadmin/api-center/db-sessions-health/snapshots",
        method: "POST",
        data: {
          label: snapshotLabel.trim() || undefined,
          phase: effectivePhase,
        },
      });
    },
    onSuccess: (res) => {
      setSnapshotLabel("");
      void queryClient.invalidateQueries({
        queryKey: ["/api/v1/superadmin/api-center/db-sessions-health"],
      });
      toast({
        title: "Instantané enregistré",
        description: res.snapshot
          ? `"${res.snapshot.label}" capturé avec succès.`
          : "Instantané enregistré.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur lors de la capture",
        description: err?.message || "Impossible d'enregistrer l'instantané.",
        variant: "destructive",
      });
    },
  });

  const dryRunMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ preview: DryRunPreview }>({
        url: "/api/v1/superadmin/api-center/db-sessions-health/dry-run",
        method: "POST",
      }),
    onSuccess: (res) => {
      setDryRunPreview(res.preview);
      toast({
        title: "Simulation (Dry Run) terminée",
        description: `${res.preview.totalToDelete} ligne(s) éligible(s) à la purge.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur Dry Run",
        description: err?.message || "Impossible de simuler le nettoyage.",
        variant: "destructive",
      });
    },
  });

  const cleanupMutation = useMutation({
    mutationFn: () =>
      apiRequest<{
        result: {
          deleted: { httpSessions: number; activeSessions: number; total: number };
        };
      }>({
        url: "/api/v1/superadmin/api-center/db-sessions-health/cleanup",
        method: "POST",
        data: { confirm: true },
      }),
    onSuccess: (res) => {
      setCleanupDialogOpen(false);
      setDryRunPreview(null);
      void queryClient.invalidateQueries({
        queryKey: ["/api/v1/superadmin/api-center/db-sessions-health"],
      });
      toast({
        title: "Nettoyage exécuté",
        description: `${res.result.deleted.httpSessions} session(s) HTTP et ${res.result.deleted.activeSessions} session(s) applicative(s) purgée(s).`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur lors du nettoyage",
        description: err?.message || "La purge a échoué.",
        variant: "destructive",
      });
    },
  });

  const health = healthQuery.data?.health;
  const snapshots = healthQuery.data?.snapshots ?? [];

  const readCachedPositiveMs = (key: string): number | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = Number(localStorage.getItem(key));
      return Number.isFinite(raw) && raw > 0 ? raw : null;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!health) return;
    try {
      const lockMs = health.activeSessions?.inactivityLockMs;
      if (typeof lockMs === "number" && Number.isFinite(lockMs) && lockMs > 0) {
        localStorage.setItem("scodi_inactivity_lock_ms", String(lockMs));
      }
      const maxAgeMs = health.httpSessions?.maxAgeMs;
      if (typeof maxAgeMs === "number" && Number.isFinite(maxAgeMs) && maxAgeMs > 0) {
        localStorage.setItem("scodi_session_max_age_ms", String(maxAgeMs));
      }
      const pruneMs = health.httpSessions?.pruneIntervalMs;
      if (typeof pruneMs === "number" && Number.isFinite(pruneMs) && pruneMs > 0) {
        localStorage.setItem("scodi_session_prune_ms", String(pruneMs));
      }
    } catch {
      // ignore storage errors
    }
  }, [
    health?.activeSessions?.inactivityLockMs,
    health?.httpSessions?.maxAgeMs,
    health?.httpSessions?.pruneIntervalMs,
  ]);

  const resolvedBaseline = useMemo<SnapshotRecord | null>(() => {
    if (snapshots.length === 0) return null;
    if (baselineId !== "auto") {
      return snapshots.find((s) => String(s.id) === baselineId) ?? null;
    }
    const currentCampaignId = health?.campaign.id;
    return (
      snapshots.find((s) => s.phase === "before" && (!currentCampaignId || s.campaignId === currentCampaignId)) ??
      snapshots.find((s) => s.phase === "before") ??
      snapshots[snapshots.length - 1] ??
      null
    );
  }, [snapshots, baselineId, health?.campaign.id]);

  const resolvedTarget = useMemo<{
    label: string;
    activeSessionsTotal: number;
    activeSessionsActive: number;
    activeSessionsPurgable30d: number;
    httpSessionsTotal: number;
    httpSessionsExpired: number;
    pgTotalConnections: number;
    pgActiveConnections: number;
    pgIdleInTx: number;
    pgUsagePercent: number;
  } | null>(() => {
    if (targetId === "live") {
      if (!health) return null;
      return {
        label: "État temps réel (actuel)",
        activeSessionsTotal: health.activeSessions.total,
        activeSessionsActive: health.activeSessions.active,
        activeSessionsPurgable30d: health.activeSessions.purgable30d,
        httpSessionsTotal: health.httpSessions.total,
        httpSessionsExpired: health.httpSessions.expired,
        pgTotalConnections: health.postgres.totalConnections,
        pgActiveConnections: health.postgres.activeConnections,
        pgIdleInTx: health.postgres.idleInTransaction,
        pgUsagePercent: health.postgres.usagePercent,
      };
    }
    const found = snapshots.find((s) => String(s.id) === targetId);
    if (!found) return null;
    return {
      label: `${found.label} (${formatDateTime(found.createdAt)})`,
      activeSessionsTotal: found.activeSessionsTotal,
      activeSessionsActive: found.activeSessionsActive,
      activeSessionsPurgable30d: found.activeSessionsPurgable30d,
      httpSessionsTotal: found.httpSessionsTotal,
      httpSessionsExpired: found.httpSessionsExpired,
      pgTotalConnections: found.pgTotalConnections,
      pgActiveConnections: found.pgActiveConnections,
      pgIdleInTx: found.pgIdleInTx,
      pgUsagePercent: found.pgUsagePercent,
    };
  }, [targetId, health, snapshots]);

  const exportSnapshotsJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      currentHealth: health ?? null,
      snapshots,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scodi-db-sessions-health-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportSnapshotsCsv = () => {
    const headers = [
      "id",
      "created_at",
      "phase",
      "source",
      "label",
      "campaign_year",
      "active_sessions_total",
      "active_sessions_active",
      "active_sessions_inactive",
      "active_sessions_purgable_30d",
      "http_sessions_total",
      "http_sessions_active",
      "http_sessions_expired",
      "pg_max_connections",
      "pg_total_connections",
      "pg_active_connections",
      "pg_idle_connections",
      "pg_idle_in_tx",
      "pg_usage_percent",
    ];
    const rows = snapshots.map((s) => [
      s.id,
      s.createdAt,
      s.phase,
      s.source,
      `"${(s.label || "").replace(/"/g, '""')}"`,
      s.campaignYear ?? "",
      s.activeSessionsTotal,
      s.activeSessionsActive,
      s.activeSessionsInactive,
      s.activeSessionsPurgable30d,
      s.httpSessionsTotal,
      s.httpSessionsActive,
      s.httpSessionsExpired,
      s.pgMaxConnections,
      s.pgTotalConnections,
      s.pgActiveConnections,
      s.pgIdleConnections,
      s.pgIdleInTx,
      s.pgUsagePercent,
    ]);
    const csv = [headers.join(";"), ...rows.map((r) => r.join(";"))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scodi-campaign-snapshots-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openCleanupModal = async () => {
    const res = await dryRunMutation.mutateAsync();
    if (res?.preview) {
      setCleanupDialogOpen(true);
    }
  };

  const openPolicyModal = () => {
    const currentMaxAgeMs = health?.httpSessions.maxAgeMs ?? 30 * 86_400_000;
    const currentPruneMs = health?.httpSessions.pruneIntervalMs ?? 60 * 60_000;
    if (currentMaxAgeMs % 86_400_000 === 0) {
      setMaxAgeUnit("days");
      setMaxAgeValue(String(currentMaxAgeMs / 86_400_000));
    } else if (currentMaxAgeMs % 3_600_000 === 0) {
      setMaxAgeUnit("hours");
      setMaxAgeValue(String(currentMaxAgeMs / 3_600_000));
    } else {
      setMaxAgeUnit("minutes");
      setMaxAgeValue(String(Math.max(5, Math.round(currentMaxAgeMs / 60_000))));
    }
    setPruneMinutesInput(String(Math.max(1, Math.round(currentPruneMs / 60_000))));
    setPolicyDialogOpen(true);
  };

  const policyMutation = useMutation({
    mutationFn: async () => {
      const numVal = Number(maxAgeValue);
      const pruneMins = Number(pruneMinutesInput);
      const payload: Record<string, number> = {
        pruneIntervalMinutes: Number.isFinite(pruneMins) && pruneMins > 0 ? pruneMins : 60,
      };
      if (Number.isFinite(numVal) && numVal > 0) {
        if (maxAgeUnit === "days") payload.maxAgeDays = numVal;
        else if (maxAgeUnit === "hours") payload.maxAgeHours = numVal;
        else payload.maxAgeMinutes = numVal;
      }
      return apiRequest<{
        policy: { maxAgeMs: number; pruneIntervalMs: number };
        health: DbSessionsHealthData;
      }>({
        url: "/api/v1/superadmin/api-center/db-sessions-health/policy",
        method: "PUT",
        data: payload,
      });
    },
    onSuccess: (res) => {
      setPolicyDialogOpen(false);
      try {
        if (res.policy?.maxAgeMs > 0) {
          localStorage.setItem("scodi_session_max_age_ms", String(res.policy.maxAgeMs));
        }
        if (res.policy?.pruneIntervalMs > 0) {
          localStorage.setItem("scodi_session_prune_ms", String(res.policy.pruneIntervalMs));
        }
      } catch {}
      if (res.health) {
        queryClient.setQueryData<HealthResponse | undefined>(
          ["/api/v1/superadmin/api-center/db-sessions-health"],
          (prev) => (prev ? { ...prev, health: res.health } : prev)
        );
      }
      void queryClient.invalidateQueries({
        queryKey: ["/api/v1/superadmin/api-center/db-sessions-health"],
      });
      toast({
        title: "Politique session / purge mise à jour",
        description: `maxAge ${formatDurationCompact(res.policy.maxAgeMs)} • purge /${formatDurationCompact(
          res.policy.pruneIntervalMs
        )}`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur lors de la mise à jour",
        description: err?.message || "Paramètres invalides.",
        variant: "destructive",
      });
    },
  });

  const openInactivityModal = () => {
    const currentMs =
      health?.activeSessions.inactivityLockMs ??
      readCachedPositiveMs("scodi_inactivity_lock_ms") ??
      4 * 60_000;
    if (currentMs >= 3_600_000 && currentMs % 3_600_000 === 0) {
      setInactivityUnit("hours");
      setInactivityValue(String(currentMs / 3_600_000));
    } else if (currentMs >= 60_000 && currentMs % 60_000 === 0) {
      setInactivityUnit("minutes");
      setInactivityValue(String(currentMs / 60_000));
    } else {
      setInactivityUnit("seconds");
      setInactivityValue(String(Math.max(30, Math.round(currentMs / 1000))));
    }
    setInactivityDialogOpen(true);
  };

  const inactivityMutation = useMutation({
    mutationFn: async () => {
      const numVal = Number(inactivityValue);
      if (!Number.isFinite(numVal) || numVal <= 0) {
        throw new Error("Veuillez saisir une durée valide supérieure à 0.");
      }
      const computedMs =
        inactivityUnit === "hours"
          ? numVal * 3_600_000
          : inactivityUnit === "minutes"
            ? numVal * 60_000
            : numVal * 1_000;
      if (computedMs < 30_000 || computedMs > 24 * 3_600_000) {
        throw new Error("La durée doit être comprise entre 30 secondes et 24 heures.");
      }
      const payload: Record<string, number> =
        inactivityUnit === "hours"
          ? { inactivityLockHours: numVal }
          : inactivityUnit === "minutes"
            ? { inactivityLockMinutes: numVal }
            : { inactivityLockSeconds: numVal };
      return apiRequest<{
        policy: { maxAgeMs: number; pruneIntervalMs: number; inactivityLockMs: number };
        health: DbSessionsHealthData;
      }>({
        url: "/api/v1/superadmin/api-center/db-sessions-health/policy",
        method: "PUT",
        data: payload,
      });
    },
    onSuccess: (res) => {
      setInactivityDialogOpen(false);
      const nextMs = res.policy?.inactivityLockMs;
      if (typeof nextMs === "number" && Number.isFinite(nextMs) && nextMs > 0) {
        try {
          localStorage.setItem("scodi_inactivity_lock_ms", String(nextMs));
        } catch {}
        window.dispatchEvent(new CustomEvent("scodi:inactivity-lock-updated", { detail: nextMs }));
      }
      if (res.health) {
        queryClient.setQueryData<HealthResponse | undefined>(
          ["/api/v1/superadmin/api-center/db-sessions-health"],
          (prev) => (prev ? { ...prev, health: res.health } : prev)
        );
      }
      void queryClient.invalidateQueries({
        queryKey: ["/api/v1/superadmin/api-center/db-sessions-health"],
      });
      toast({
        title: "Durée d'inactivité enregistrée",
        description: `Verrouillage automatique persisté à ${formatDurationCompact(nextMs ?? 240_000)} d'inactivité.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur lors de la mise à jour",
        description: err?.message || "Durée invalide (30 secondes à 24 heures).",
        variant: "destructive",
      });
    },
  });

  const resolvedMaxAgeMs = health?.httpSessions.maxAgeMs ?? readCachedPositiveMs("scodi_session_max_age_ms");
  const resolvedPruneMs = health?.httpSessions.pruneIntervalMs ?? readCachedPositiveMs("scodi_session_prune_ms");
  const resolvedInactivityLockMs =
    health?.activeSessions.inactivityLockMs ?? readCachedPositiveMs("scodi_inactivity_lock_ms");

  const maxAgeLabel =
    resolvedMaxAgeMs != null
      ? formatDurationCompact(resolvedMaxAgeMs)
      : healthQuery.isLoading
        ? "..."
        : "30j";
  const pruneLabel =
    resolvedPruneMs != null
      ? formatDurationCompact(resolvedPruneMs)
      : healthQuery.isLoading
        ? "..."
        : "60 min";
  const inactivityLockLabel =
    resolvedInactivityLockMs != null
      ? formatDurationCompact(resolvedInactivityLockMs)
      : healthQuery.isLoading
        ? "..."
        : "4 min";

  return (
    <div className="space-y-4">
      {/* Bandeau Campagne issue des Paramètres SuperAdmin */}
      <Card>
        <CardHeader className="pb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Calendar className="h-4 w-4 text-emerald-500" />
              Période de campagne (Paramètres SuperAdmin)
            </CardTitle>
            <CardDescription>
              Synchronisée avec la table <code>hunting_campaigns</code> pour les mesures Avant / Après campagne
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {health ? campaignStatusBadge(health.campaign.status) : null}
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Campagne</div>
              <div className="font-semibold mt-0.5">{health?.campaign.year ?? "Non définie"}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Date d'ouverture</div>
              <div className="font-semibold mt-0.5">{formatYmd(health?.campaign.startDate)}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Date de fermeture</div>
              <div className="font-semibold mt-0.5">{formatYmd(health?.campaign.endDate)}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Repère temporel</div>
              <div className="font-semibold mt-0.5">
                {health?.campaign.status === "before_open" && health.campaign.daysUntilStart != null
                  ? `Ouverture dans ${health.campaign.daysUntilStart} j`
                  : health?.campaign.status === "open" && health.campaign.daysRemaining != null
                    ? `${health.campaign.daysRemaining} j restants`
                    : health?.campaign.status === "after_close"
                      ? "Fermée - prêt pour bilan Après"
                      : "Instantané manuel"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Les 3 couches distinctes : active_sessions / session / PostgreSQL */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Couche 1 : active_sessions */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 text-sky-500" />
                1. Sessions applicatives
              </span>
              <Badge variant="outline">active_sessions</Badge>
            </CardTitle>
            <CardDescription>Suivi métier des connexions et sessions uniques</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total lignes</span>
              <span className="font-bold">{health?.activeSessions.total ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Actives (is_active = true)</span>
              <span className="font-semibold text-emerald-600">{health?.activeSessions.active ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Inactives / révoquées</span>
              <span>{health?.activeSessions.inactive ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Inactives &gt; 30 jours (purgables)</span>
              <Badge
                variant={
                  (health?.activeSessions.purgable30d ?? 0) > 0 ? "secondary" : "outline"
                }
              >
                {health?.activeSessions.purgable30d ?? 0}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-dashed">
              <span className="text-muted-foreground">Verrouillage auto (inactivité)</span>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-xs bg-sky-50 text-sky-800 border-sky-200">
                  {inactivityLockLabel}
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                  onClick={openInactivityModal}
                  title="Modifier la durée d'inactivité avant verrouillage automatique"
                  aria-label="Modifier la durée d'inactivité avant verrouillage automatique"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground pt-2 border-t">
              Cron : expiration logique (<code>expired_inactivity</code>) après {maxAgeLabel} d'inactivité,
              puis purge des inactives &gt; 30j.
            </p>
          </CardContent>
        </Card>

        {/* Couche 2 : express-session (table session) */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-indigo-500" />
                2. Sessions HTTP
              </span>
              <Badge variant="outline">session</Badge>
            </CardTitle>
            <CardDescription>
              Store <code>{health?.httpSessions.storeType ?? "postgres_custom"}</code> (express-session)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total en base</span>
              <span className="font-bold">{health?.httpSessions.total ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Valides (expire &gt; now())</span>
              <span className="font-semibold text-emerald-600">{health?.httpSessions.active ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Expirées (en attente de purge)</span>
              <Badge variant={(health?.httpSessions.expired ?? 0) > 500 ? "secondary" : "outline"}>
                {health?.httpSessions.expired ?? 0}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Politique cookie / purge</span>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium">
                  maxAge {maxAgeLabel} • purge /{pruneLabel}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={openPolicyModal}
                  title="Configurer dynamiquement la politique cookie et purge"
                >
                  <Settings2 className="h-3.5 w-3.5 mr-1" />
                  Définir
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground pt-2 border-t">
              <code>saveUninitialized: false</code>, <code>rolling: false</code> et index sur{" "}
              <code>expire</code> actifs.
            </p>
          </CardContent>
        </Card>

        {/* Couche 3 : Connexions PostgreSQL & Pool */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Database className="h-4 w-4 text-amber-500" />
                3. Connexions PostgreSQL
              </span>
              {health?.postgres.alertLevel === "critical" ? (
                <Badge variant="destructive">Critique</Badge>
              ) : health?.postgres.alertLevel === "warning" ? (
                <Badge className="bg-amber-500 text-white">Alerte &gt;70%</Badge>
              ) : (
                <Badge className="bg-emerald-600 text-white">Normal</Badge>
              )}
            </CardTitle>
            <CardDescription>
              Pool <code>postgres.js</code> (max={health?.postgres.poolMax ?? 10} / instance)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Connexions / max_connections</span>
              <span className="font-bold">
                {health?.postgres.totalConnections ?? 0} / {health?.postgres.maxConnections ?? 0} (
                {health?.postgres.usagePercent ?? 0}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Actives / Idle</span>
              <span>
                {health?.postgres.activeConnections ?? 0} / {health?.postgres.idleConnections ?? 0}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Idle in transaction</span>
              <Badge
                variant={(health?.postgres.idleInTransaction ?? 0) > 0 ? "destructive" : "outline"}
              >
                {health?.postgres.idleInTransaction ?? 0}
              </Badge>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Timeouts garde-fous</span>
              <span className="text-xs">
                stmt {Math.round((health?.postgres.statementTimeoutMs ?? 30000) / 1000)}s • idle-tx{" "}
                {Math.round((health?.postgres.idleInTransactionTimeoutMs ?? 60000) / 1000)}s
              </span>
            </div>
            <p className="text-xs text-muted-foreground pt-2 border-t">
              Alerte configurée à 70-80 % de <code>max_connections</code>.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Transactions bloquées (> 10 min) si détectées */}
      {(health?.postgres.longIdleInTransaction.length ?? 0) > 0 && (
        <Card className="border-rose-500/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2 text-rose-600">
              <ShieldAlert className="h-4 w-4" />
              Connexions « idle in transaction » &gt; 10 minutes (lecture seule)
            </CardTitle>
            <CardDescription>
              À vérifier par un DBA avant toute exécution manuelle de{" "}
              <code>SELECT pg_terminate_backend(pid)</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>PID</TableHead>
                  <TableHead>Utilisateur</TableHead>
                  <TableHead>Application</TableHead>
                  <TableHead>Durée</TableHead>
                  <TableHead>Aperçu requête</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {health?.postgres.longIdleInTransaction.map((row) => (
                  <TableRow key={row.pid}>
                    <TableCell className="font-mono font-semibold">{row.pid}</TableCell>
                    <TableCell>{row.username || "-"}</TableCell>
                    <TableCell>{row.applicationName || "-"}</TableCell>
                    <TableCell>{Math.round(row.durationSeconds / 60)} min</TableCell>
                    <TableCell className="font-mono text-xs max-w-[420px] truncate">
                      {row.queryPreview || "-"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Comparatif Avant / Après Campagne & Capture d'instantanés */}
      <Card>
        <CardHeader className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-500" />
              Comparatif Avant / Après campagne
            </CardTitle>
            <CardDescription>
              Capturez ou sélectionnez deux instantanés (des captures automatiques sont aussi créées à
              l'ouverture et après fermeture de la campagne)
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={exportSnapshotsCsv} disabled={snapshots.length === 0}>
              <Download className="h-4 w-4 mr-2" />
              CSV
            </Button>
            <Button variant="outline" size="sm" onClick={exportSnapshotsJson}>
              <Download className="h-4 w-4 mr-2" />
              JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Barre de capture manuelle */}
          <div className="flex flex-col md:flex-row gap-3 items-end rounded-md border p-3 bg-muted/30">
            <div className="w-full md:w-[220px] space-y-1">
              <Label htmlFor="snapshot-phase" className="text-xs">
                Phase campagne
              </Label>
              <Select
                value={selectedPhase}
                onValueChange={(v) => setSelectedPhase(v as SnapshotPhase | "auto")}
              >
                <SelectTrigger id="snapshot-phase">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">
                    Auto ({phaseLabel(health?.campaign.recommendedPhase ?? "manual")})
                  </SelectItem>
                  <SelectItem value="before">Avant campagne</SelectItem>
                  <SelectItem value="during">Pendant campagne</SelectItem>
                  <SelectItem value="after">Après campagne</SelectItem>
                  <SelectItem value="manual">Manuel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 w-full space-y-1">
              <Label htmlFor="snapshot-label" className="text-xs">
                Libellé (optionnel)
              </Label>
              <Input
                id="snapshot-label"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder="Ex: Avant ouverture campagne 2026-2027"
                maxLength={120}
              />
            </div>
            <Button
              onClick={() => captureMutation.mutate()}
              disabled={captureMutation.isPending}
              className="w-full md:w-auto"
            >
              <Camera className="h-4 w-4 mr-2" />
              {captureMutation.isPending ? "Capture..." : "Capturer un instantané"}
            </Button>
          </div>

          {/* Sélecteurs de comparaison */}
          {resolvedBaseline && resolvedTarget ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Référence (Avant / T0)</Label>
                  <Select value={baselineId} onValueChange={setBaselineId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">
                        Auto : {resolvedBaseline.label} ({formatDateTime(resolvedBaseline.createdAt)})
                      </SelectItem>
                      {snapshots.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>
                          {s.label} - {formatDateTime(s.createdAt)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Comparé (Après / T1)</Label>
                  <Select value={targetId} onValueChange={setTargetId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="live">État temps réel (actuel)</SelectItem>
                      {snapshots.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>
                          {s.label} - {formatDateTime(s.createdAt)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Indicateur</TableHead>
                      <TableHead>T0 ({resolvedBaseline.label})</TableHead>
                      <TableHead>T1 ({resolvedTarget.label})</TableHead>
                      <TableHead>Écart (Δ)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="font-medium">active_sessions (total)</TableCell>
                      <TableCell>{resolvedBaseline.activeSessionsTotal}</TableCell>
                      <TableCell>{resolvedTarget.activeSessionsTotal}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.activeSessionsTotal, resolvedTarget.activeSessionsTotal)}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">active_sessions (actives)</TableCell>
                      <TableCell>{resolvedBaseline.activeSessionsActive}</TableCell>
                      <TableCell>{resolvedTarget.activeSessionsActive}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.activeSessionsActive, resolvedTarget.activeSessionsActive)}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">active_sessions (inactives &gt; 30j)</TableCell>
                      <TableCell>{resolvedBaseline.activeSessionsPurgable30d}</TableCell>
                      <TableCell>{resolvedTarget.activeSessionsPurgable30d}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(
                          resolvedBaseline.activeSessionsPurgable30d,
                          resolvedTarget.activeSessionsPurgable30d
                        )}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">session HTTP (total)</TableCell>
                      <TableCell>{resolvedBaseline.httpSessionsTotal}</TableCell>
                      <TableCell>{resolvedTarget.httpSessionsTotal}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.httpSessionsTotal, resolvedTarget.httpSessionsTotal)}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">session HTTP (expirées)</TableCell>
                      <TableCell>{resolvedBaseline.httpSessionsExpired}</TableCell>
                      <TableCell>{resolvedTarget.httpSessionsExpired}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.httpSessionsExpired, resolvedTarget.httpSessionsExpired)}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">Connexions PG (total / % max)</TableCell>
                      <TableCell>
                        {resolvedBaseline.pgTotalConnections} ({resolvedBaseline.pgUsagePercent}%)
                      </TableCell>
                      <TableCell>
                        {resolvedTarget.pgTotalConnections} ({resolvedTarget.pgUsagePercent}%)
                      </TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.pgTotalConnections, resolvedTarget.pgTotalConnections)} (
                        {formatDelta(resolvedBaseline.pgUsagePercent, resolvedTarget.pgUsagePercent)}%)
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">PG idle in transaction</TableCell>
                      <TableCell>{resolvedBaseline.pgIdleInTx}</TableCell>
                      <TableCell>{resolvedTarget.pgIdleInTx}</TableCell>
                      <TableCell className="font-mono">
                        {formatDelta(resolvedBaseline.pgIdleInTx, resolvedTarget.pgIdleInTx)}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground rounded-md border p-4 text-center">
              Aucun instantané enregistré pour le moment. Cliquez sur « Capturer un instantané » pour
              figer une référence avant la campagne.
            </div>
          )}

          {/* Historique des instantanés */}
          {snapshots.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Phase</TableHead>
                    <TableHead>Libellé</TableHead>
                    <TableHead>Campagne</TableHead>
                    <TableHead>active_sessions</TableHead>
                    <TableHead>session HTTP</TableHead>
                    <TableHead>Connexions PG</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshots.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="text-xs">{formatDateTime(s.createdAt)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Badge variant="outline">{phaseLabel(s.phase)}</Badge>
                          {s.source === "auto" && <Badge variant="secondary">Auto</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="font-medium text-sm">{s.label}</TableCell>
                      <TableCell className="text-xs">{s.campaignYear ?? "-"}</TableCell>
                      <TableCell className="text-xs">
                        {s.activeSessionsTotal} ({s.activeSessionsActive} act.)
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.httpSessionsTotal} ({s.httpSessionsExpired} exp.)
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.pgTotalConnections}/{s.pgMaxConnections} ({s.pgUsagePercent}%)
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Procédure de nettoyage encadrée (Dry Run + Purge transactionnelle) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Trash2 className="h-4 w-4 text-amber-500" />
            Procédure de nettoyage encadrée (hors sessions actives)
          </CardTitle>
          <CardDescription>
            Étape 1 : Simulation en lecture seule (Dry Run). Étape 2 : Purge transactionnelle sur
            confirmation explicite.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => dryRunMutation.mutate()}
              disabled={dryRunMutation.isPending}
            >
              <Play className="h-4 w-4 mr-2" />
              {dryRunMutation.isPending ? "Simulation..." : "Simuler le nettoyage (Dry Run)"}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void openCleanupModal()}
              disabled={dryRunMutation.isPending || cleanupMutation.isPending}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Purger les sessions périmées
            </Button>
          </div>

          {dryRunPreview && (
            <div className="rounded-md border p-3 bg-muted/30 space-y-2 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                Résultat Dry Run ({formatDateTime(dryRunPreview.checkedAt)})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <div className="rounded border bg-background p-2.5">
                  <div className="text-xs text-muted-foreground">Table <code>session</code> (HTTP expirées)</div>
                  <div className="text-lg font-bold">{dryRunPreview.httpSessionsToDelete} ligne(s)</div>
                  <div className="font-mono text-[11px] text-muted-foreground mt-1">
                    {dryRunPreview.ruleDescription.httpSessions}
                  </div>
                </div>
                <div className="rounded border bg-background p-2.5">
                  <div className="text-xs text-muted-foreground">
                    Table <code>active_sessions</code> (inactives &gt; 30 jours)
                  </div>
                  <div className="text-lg font-bold">{dryRunPreview.activeSessionsToDelete} ligne(s)</div>
                  <div className="font-mono text-[11px] text-muted-foreground mt-1">
                    {dryRunPreview.ruleDescription.activeSessions}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Répartition détaillée pg_stat_activity */}
          {(health?.postgres.byState.length ?? 0) > 0 && (
            <div className="pt-2 border-t">
              <div className="text-xs font-medium text-muted-foreground mb-2">
                Répartition <code>pg_stat_activity</code> sur la base courante
              </div>
              <div className="flex flex-wrap gap-2">
                {health?.postgres.byState.map((st) => (
                  <Badge key={st.state} variant="outline" className="font-mono text-xs">
                    {st.state}: {st.count}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dialog de confirmation explicite avant suppression */}
      <Dialog open={cleanupDialogOpen} onOpenChange={setCleanupDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Confirmer la purge des sessions périmées
            </DialogTitle>
            <DialogDescription>
              Cette opération s'exécute dans une transaction et ne supprime aucune session active.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm py-2">
            <div className="flex justify-between rounded border p-2.5">
              <span>Sessions HTTP expirées (<code>session</code>)</span>
              <span className="font-bold">{dryRunPreview?.httpSessionsToDelete ?? 0}</span>
            </div>
            <div className="flex justify-between rounded border p-2.5">
              <span>Sessions applicatives inactives &gt; 30j (<code>active_sessions</code>)</span>
              <span className="font-bold">{dryRunPreview?.activeSessionsToDelete ?? 0}</span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCleanupDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => cleanupMutation.mutate()}
              disabled={cleanupMutation.isPending}
            >
              {cleanupMutation.isPending ? "Purge en cours..." : "Confirmer et purger"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog de configuration dynamique Politique cookie / purge */}
      <Dialog open={policyDialogOpen} onOpenChange={setPolicyDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-indigo-500" />
              Politique dynamique cookie / purge HTTP
            </DialogTitle>
            <DialogDescription>
              Appliquée immédiatement en mémoire et persistée en base (<code>system_settings</code>) sans
              redémarrer le serveur.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="policy-max-age-val">Durée de validité session / cookie (maxAge)</Label>
              <div className="flex gap-2">
                <Input
                  id="policy-max-age-val"
                  type="number"
                  min={1}
                  value={maxAgeValue}
                  onChange={(e) => setMaxAgeValue(e.target.value)}
                />
                <Select
                  value={maxAgeUnit}
                  onValueChange={(v) => setMaxAgeUnit(v as "days" | "hours" | "minutes")}
                >
                  <SelectTrigger className="w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="days">Jours (max 365)</SelectItem>
                    <SelectItem value="hours">Heures</SelectItem>
                    <SelectItem value="minutes">Minutes (min 5)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">
                Sert pour les cookies de session, la durée des JWT et l'expiration par inactivité de{" "}
                <code>active_sessions</code>.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="policy-prune-min">Intervalle de purge table HTTP session (minutes)</Label>
              <Input
                id="policy-prune-min"
                type="number"
                min={1}
                max={1440}
                value={pruneMinutesInput}
                onChange={(e) => setPruneMinutesInput(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Entre 1 minute et 1440 minutes (24h). Reprogramme automatiquement le timer de purge.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPolicyDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              onClick={() => policyMutation.mutate()}
              disabled={policyMutation.isPending}
            >
              {policyMutation.isPending ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog de configuration dynamique de la durée d'inactivité avant verrouillage */}
      <Dialog open={inactivityDialogOpen} onOpenChange={setInactivityDialogOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-4 w-4 text-sky-600" />
              Durée d&apos;inactivité avant verrouillage
            </DialogTitle>
            <DialogDescription>
              Définissez le délai d&apos;inactivité avant l&apos;affichage automatique de l&apos;écran de verrouillage.
              Pris en compte dynamiquement par tous les postes connectés, sans redémarrage.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="inactivity-lock-val">Durée avant verrouillage automatique</Label>
              <div className="flex gap-2">
                <Input
                  id="inactivity-lock-val"
                  type="number"
                  min={inactivityUnit === "seconds" ? 30 : 1}
                  max={inactivityUnit === "hours" ? 24 : inactivityUnit === "minutes" ? 1440 : 86400}
                  value={inactivityValue}
                  onChange={(e) => setInactivityValue(e.target.value)}
                />
                <Select
                  value={inactivityUnit}
                  onValueChange={(v) => setInactivityUnit(v as "hours" | "minutes" | "seconds")}
                >
                  <SelectTrigger className="w-[155px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hours">Heures (1-24)</SelectItem>
                    <SelectItem value="minutes">Minutes (1-1440)</SelectItem>
                    <SelectItem value="seconds">Secondes (30-86400)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">
                Valeur par défaut : <strong>4 minutes</strong>. Plage autorisée : 30 secondes à 24 heures (persistée en base).
                Un compte à rebours s&apos;affiche automatiquement avant le verrouillage.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInactivityDialogOpen(false)}>
              Annuler
            </Button>
            <Button
              onClick={() => inactivityMutation.mutate()}
              disabled={inactivityMutation.isPending}
              className="bg-sky-600 hover:bg-sky-700 text-white"
            >
              {inactivityMutation.isPending ? "Enregistrement..." : "Appliquer dynamiquement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
