import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Copy,
  Cpu,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  Terminal,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { repairMojibakeText } from "@shared/textEncoding";

const BILLING_CYCLE_LABELS: Record<string, string> = {
  mensuel: "Mensuel (1 mois)",
  trimestriel: "Trimestriel (3 mois)",
  annuel: "Annuel (12 mois)",
};

const BILLING_CYCLE_MONTHS: Record<string, number> = {
  mensuel: 1,
  trimestriel: 3,
  annuel: 12,
};

const PLAN_PRESETS_BY_ID: Record<string, string[]> = {
  "vps-main": ["VPS Starter (1 vCPU / 2 Go)", "VPS Value (2 vCPU / 4 Go)", "VPS Essential (4 vCPU / 8 Go)", "VPS Comfort (8 vCPU / 16 Go)", "VPS Elite (8 vCPU / 32 Go)"],
  "domain-main": ["Domaine .org + DNS", "Domaine .org + DNS + DNSSEC", "Domaine .org + Pack Pro e-mail"],
  "storage-s3": ["Object Storage Standard (Pay-as-you-go)", "Object Storage 50 Go", "Object Storage 250 Go", "Object Storage 1 To"],
};

function computeExpectedExpiry(startDateIso: string, cycle: string): string {
  const base = startDateIso && /^\d{4}-\d{2}-\d{2}$/.test(startDateIso)
    ? new Date(`${startDateIso}T00:00:00`)
    : new Date();
  const months = BILLING_CYCLE_MONTHS[cycle] || 1;
  base.setMonth(base.getMonth() + months);
  return base.toISOString().slice(0, 10);
}

function computeValidityProgress(lastPaidAt: string | null, expiresAt: string | null, cycle: string): number | null {
  if (!expiresAt) return null;
  const endTs = new Date(expiresAt).getTime();
  if (!Number.isFinite(endTs)) return null;
  let startTs: number;
  if (lastPaidAt && Number.isFinite(new Date(lastPaidAt).getTime())) {
    startTs = new Date(lastPaidAt).getTime();
  } else {
    const months = BILLING_CYCLE_MONTHS[cycle] || 1;
    const d = new Date(endTs);
    d.setMonth(d.getMonth() - months);
    startTs = d.getTime();
  }
  const total = endTs - startTs;
  if (total <= 0) return 100;
  const elapsed = Date.now() - startTs;
  return Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
}

interface SubscriptionItem {
  id: string;
  service: string;
  provider: string;
  plan: string;
  billingCycle: "mensuel" | "annuel" | "trimestriel";
  amount: number;
  currency: string;
  paymentStatus: "actif" | "paye" | "a_renouveler" | "expire" | "en_attente";
  lastPaidAt: string | null;
  expiresAt: string | null;
  autoRenew: boolean;
  notes?: string;
  daysRemaining?: number | null;
}

interface VpsOverviewResponse {
  config: {
    provider: string;
    vpsName: string;
    vpsPlan: string;
    vpsIp: string;
    sshPort: number;
    sshUser: string;
    hasSshPassword: boolean;
    sshKeyLabel: string;
    panelUrl: string;
    panelUsername: string;
    hasPanelPassword: boolean;
    allocatedDiskGb: number | null;
    allocatedRamGb: number | null;
    domainName: string;
    domainRegistrar: string;
    domainExpiresAt: string | null;
    domainAutoRenew: boolean;
    subscriptions: SubscriptionItem[];
    notes: string;
    updatedAt: string | null;
  };
  metrics: {
    hostname: string;
    platform: string;
    arch: string;
    osPrettyName: string;
    kernel: string;
    nodeVersion: string;
    uptimeSeconds: number;
    processUptimeSeconds: number;
    cpuModel: string;
    cpuCores: number;
    loadAvg: { m1: number; m5: number; m15: number };
    ram: {
      totalMb: number;
      usedMb: number;
      availableMb: number;
      buffersCacheMb: number;
      usedPct: number;
      swapTotalMb: number;
      swapUsedMb: number;
      nodeRssMb: number;
      nodeHeapUsedMb: number;
      nodeHeapTotalMb: number;
    };
    disk: {
      totalGb: number;
      usedGb: number;
      freeGb: number;
      usedPct: number;
      dbSizeGb: number;
      dbSizePretty: string;
    };
    services: Array<{ name: string; status: string }>;
  };
  domainProbe: {
    domain: string;
    aRecords: string[];
    nsRecords: string[];
    mxRecords: string[];
    txtRecords: string[];
    ssl: {
      valid: boolean;
      issuer?: string;
      subject?: string;
      validFrom?: string;
      validTo?: string;
      daysRemaining?: number;
      protocol?: string;
    };
    checkedAt: string;
  } | null;
  backupHealth?: {
    available: boolean;
    status: "ok" | "error" | "unavailable";
    code?: string | null;
    message?: string | null;
    snapshot?: string | null;
    commit?: string | null;
    timestamp?: string | null;
    ageHours: number | null;
    isStale: boolean;
    repository: string;
  };
}

interface UsageHistoryResponse {
  granularity: "day" | "month";
  series: Array<{
    bucket: string;
    diskTotalGb: number;
    diskUsedGb: number;
    diskFreeGb: number;
    dbSizeGb: number;
    ramUsedMb: number;
    ramTotalMb: number;
    cpuLoad1m: number;
    samples: number;
  }>;
  analytics: {
    dailyGrowthGb: number;
    monthlyGrowthGb: number;
    estimatedDaysUntil90Pct: number | null;
  };
}

interface CommandCatalogItem {
  id: string;
  category: string;
  title: string;
  command: string;
  descriptionFr: string;
  whenToUseFr: string;
  canRunInConsole: boolean;
}

const CMD_CAT_LABELS: Record<string, string> = {
  all: "Toutes",
  disk: "Disque et Go",
  system: "Système et RAM",
  services: "Services et Logs",
  database: "PostgreSQL",
  network: "Réseau et SSL",
  security: "Sécurité",
  ssh_guide: "Accès SSH",
};

const PAYMENT_STATUS_META: Record<string, { label: string; cls: string }> = {
  actif: { label: "Actif", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  paye: { label: "Payé", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  a_renouveler: { label: "À renouveler", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  en_attente: { label: "En attente", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  expire: { label: "Expiré", cls: "bg-red-50 text-red-700 border-red-200" },
};

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

function fmtDateShort(iso?: string | null): string {
  if (!iso) return "Non définie";
  try {
    return new Date(iso).toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

export default function VpsInfraSection() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [subTab, setSubTab] = useState("vps");
  const [granularity, setGranularity] = useState<"day" | "month">("day");
  const [cmdCategory, setCmdCategory] = useState("all");
  const [guideModalOpen, setGuideModalOpen] = useState(false);

  // Révélation sécurisée des mots de passe
  const [revealedSshPass, setRevealedSshPass] = useState<string | null>(null);
  const [revealedPanelPass, setRevealedPanelPass] = useState<string | null>(null);
  const [revealingField, setRevealingField] = useState<string | null>(null);

  // Console live
  const [consoleHistory, setConsoleHistory] = useState<
    Array<{ command: string; exitCode: number; durationMs: number; stdout: string; stderr: string; ts: string }>
  >([]);

  // Modale d'édition configuration VPS / Domaine / Abonnements
  const [editOpen, setEditOpen] = useState(false);
  const [formState, setFormState] = useState<any>({});
  // Modale dédiée d'évolution / mise à jour d'un abonnement
  const [upgradeSub, setUpgradeSub] = useState<SubscriptionItem | null>(null);

  const overviewQuery = useQuery<VpsOverviewResponse>({
    queryKey: ["/api/superadmin/vps/overview"],
    queryFn: () => apiRequest<VpsOverviewResponse>({ url: "/api/superadmin/vps/overview", method: "GET" }),
    refetchInterval: 30_000,
  });

  const usageQuery = useQuery<UsageHistoryResponse>({
    queryKey: ["/api/superadmin/vps/usage-history", granularity],
    queryFn: () =>
      apiRequest<UsageHistoryResponse>({
        url: `/api/superadmin/vps/usage-history?granularity=${granularity}`,
        method: "GET",
      }),
    enabled: subTab === "storage",
  });

  const commandsQuery = useQuery<{ commands: CommandCatalogItem[] }>({
    queryKey: ["/api/superadmin/vps/commands"],
    queryFn: () => apiRequest<{ commands: CommandCatalogItem[] }>({ url: "/api/superadmin/vps/commands", method: "GET" }),
    enabled: subTab === "console" || guideModalOpen,
  });

  const saveConfigMut = useMutation({
    mutationFn: (payload: any) =>
      apiRequest({
        url: "/api/superadmin/vps/config",
        method: "PUT",
        data: payload,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/superadmin/vps/overview"] });
      setRevealedSshPass(null);
      setRevealedPanelPass(null);
      setEditOpen(false);
      setUpgradeSub(null);
      toast({ title: "Configuration VPS enregistrée", description: "Les informations et secrets chiffrés sont à jour." });
    },
    onError: (e: any) =>
      toast({ title: "Erreur", description: e?.message || "Enregistrement impossible", variant: "destructive" }),
  });

  const captureSnapMut = useMutation({
    mutationFn: () => apiRequest({ url: "/api/superadmin/vps/capture-snapshot", method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/superadmin/vps/usage-history"] });
      qc.invalidateQueries({ queryKey: ["/api/superadmin/vps/overview"] });
      toast({ title: "Relevé disque enregistré" });
    },
  });

  const runCmdMut = useMutation({
    mutationFn: (commandId: string) =>
      apiRequest<{ command: string; exitCode: number; durationMs: number; stdout: string; stderr: string }>({
        url: "/api/superadmin/vps/console/run",
        method: "POST",
        data: { commandId },
      }),
    onSuccess: (res) => {
      setConsoleHistory((prev) => [
        {
          ...res,
          ts: new Date().toLocaleTimeString("fr-FR"),
        },
        ...prev.slice(0, 9),
      ]);
    },
    onError: (e: any) =>
      toast({ title: "Exécution refusée", description: e?.message || "Commande indisponible", variant: "destructive" }),
  });

  const handleToggleReveal = async (field: "sshPassword" | "panelPassword") => {
    if (field === "sshPassword" && revealedSshPass !== null) {
      setRevealedSshPass(null);
      return;
    }
    if (field === "panelPassword" && revealedPanelPass !== null) {
      setRevealedPanelPass(null);
      return;
    }
    try {
      setRevealingField(field);
      const res = await apiRequest<{ value: string }>({
        url: "/api/superadmin/vps/reveal-secret",
        method: "POST",
        data: { field },
      });
      if (field === "sshPassword") setRevealedSshPass(res.value || "(non renseigné)");
      else setRevealedPanelPass(res.value || "(non renseigné)");
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible d'afficher le secret", variant: "destructive" });
    } finally {
      setRevealingField(null);
    }
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard
      ?.writeText(val)
      .then(() => toast({ title: `${label} copié` }))
      .catch(() => {});
  };

  const openEditModal = () => {
    const cfg = overviewQuery.data?.config;
    if (!cfg) return;
    setFormState({
      provider: cfg.provider,
      vpsName: cfg.vpsName,
      vpsPlan: cfg.vpsPlan,
      vpsIp: cfg.vpsIp,
      sshPort: cfg.sshPort,
      sshUser: cfg.sshUser,
      sshPassword: "",
      sshKeyLabel: cfg.sshKeyLabel,
      panelUrl: cfg.panelUrl,
      panelUsername: cfg.panelUsername,
      panelPassword: "",
      allocatedDiskGb: cfg.allocatedDiskGb ?? "",
      allocatedRamGb: cfg.allocatedRamGb ?? "",
      domainName: cfg.domainName,
      domainRegistrar: cfg.domainRegistrar,
      domainExpiresAt: cfg.domainExpiresAt || "",
      domainAutoRenew: cfg.domainAutoRenew,
      subscriptions: (cfg.subscriptions || []).map((s) => ({ ...s })),
      notes: cfg.notes || "",
    });
    setEditOpen(true);
  };

  const cfg = overviewQuery.data?.config;
  const metrics = overviewQuery.data?.metrics;
  const domainProbe = overviewQuery.data?.domainProbe;
  const backupHealth = overviewQuery.data?.backupHealth;
  const commands = commandsQuery.data?.commands ?? [];
  const runnableCommands = commands.filter((c) => c.canRunInConsole);
  const filteredGuideCommands =
    cmdCategory === "all" ? commands : commands.filter((c) => c.category === cmdCategory);

  const effectiveDiskTotal = cfg?.allocatedDiskGb || metrics?.disk.totalGb || 0;
  const diskUsedGb = metrics?.disk.usedGb ?? 0;
  const diskPct =
    effectiveDiskTotal > 0 ? Math.min(100, Number(((diskUsedGb / effectiveDiskTotal) * 100).toFixed(1))) : metrics?.disk.usedPct ?? 0;

  return (
    <Card className="border shadow-sm">
      <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <Server className="h-4 w-4 text-emerald-700" />
            Infrastructure VPS, Domaine, Stockage et Console
          </CardTitle>
          <CardDescription className="text-xs mt-0.5">
            {cfg
              ? `${cfg.provider} - ${cfg.vpsIp} - ${cfg.domainName}`
              : "Supervision complète du serveur de production"}
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1.5"
            onClick={() => setGuideModalOpen(true)}
          >
            <BookOpen className="h-3.5 w-3.5 text-indigo-600" />
            Fiche Commandes
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1.5"
            onClick={openEditModal}
            disabled={!cfg}
          >
            <Pencil className="h-3.5 w-3.5" />
            Configurer
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-3.5 sm:p-4 space-y-4">
        {overviewQuery.isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Collecte des caractéristiques VPS ET DNS en cours...
          </div>
        ) : (
          <Tabs value={subTab} onValueChange={setSubTab} className="space-y-3.5">
            <TabsList className="flex flex-wrap h-auto justify-start gap-1">
              <TabsTrigger value="vps" className="text-xs gap-1.5">
                <Server className="h-3.5 w-3.5" />
                VPS ET RAM
              </TabsTrigger>
              <TabsTrigger value="storage" className="text-xs gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" />
                Évolution Go
              </TabsTrigger>
              <TabsTrigger value="domain" className="text-xs gap-1.5">
                <Globe className="h-3.5 w-3.5" />
                Domaine et Paiements
              </TabsTrigger>
              <TabsTrigger value="console" className="text-xs gap-1.5">
                <Terminal className="h-3.5 w-3.5" />
                Console VPS
              </TabsTrigger>
              <TabsTrigger value="subscription" className="text-xs gap-1.5">
                <CreditCard className="h-3.5 w-3.5" />
                Abonnement
              </TabsTrigger>
            </TabsList>

            {/* ── TAB 1 : VPS, Identifiants chiffrés, RAM, Disque & Services ── */}
            <TabsContent value="vps" className="space-y-3.5 mt-0">
              {/* Identifiants & Accès sécurisés */}
              <div className="rounded-lg border bg-muted/20 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                    Accès et Coffre-fort VPS (AES-256)
                  </span>
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {cfg?.provider} - {cfg?.vpsPlan}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center justify-between gap-2 p-2 rounded border bg-background">
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground">IP et Port SSH</div>
                      <div className="font-mono font-semibold truncate">
                        {cfg?.vpsIp}:{cfg?.sshPort}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 shrink-0"
                      onClick={() => copyText(`ssh ${cfg?.sshUser}@${cfg?.vpsIp} -p ${cfg?.sshPort}`, "Commande SSH")}
                      title="Copier la commande SSH"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2 rounded border bg-background">
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground">Compte utilisateur SSH</div>
                      <div className="font-mono font-semibold truncate">{cfg?.sshUser || "ubuntu"}</div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 shrink-0"
                      onClick={() => copyText(cfg?.sshUser || "ubuntu", "Utilisateur")}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2 rounded border bg-background">
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground">Mot de passe VPS / SSH</div>
                      <div className="font-mono font-semibold truncate">
                        {revealedSshPass !== null
                          ? revealedSshPass
                          : cfg?.hasSshPassword
                            ? "••••••••••••"
                            : "Non renseigné (Clé SSH)"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {cfg?.hasSshPassword && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          disabled={revealingField === "sshPassword"}
                          onClick={() => handleToggleReveal("sshPassword")}
                          title={revealedSshPass !== null ? "Masquer" : "Afficher le mot de passe"}
                        >
                          {revealedSshPass !== null ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                      {revealedSshPass && revealedSshPass !== "(non renseigné)" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          onClick={() => copyText(revealedSshPass, "Mot de passe VPS")}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2 rounded border bg-background">
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground">
                        Espace Client ({cfg?.panelUsername || "OVHcloud"})
                      </div>
                      <div className="font-mono font-semibold truncate">
                        {revealedPanelPass !== null
                          ? revealedPanelPass
                          : cfg?.hasPanelPassword
                            ? "••••••••••••"
                            : cfg?.sshKeyLabel || "Clé Ed25519"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {cfg?.hasPanelPassword && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          disabled={revealingField === "panelPassword"}
                          onClick={() => handleToggleReveal("panelPassword")}
                          title={revealedPanelPass !== null ? "Masquer" : "Afficher le mot de passe panel"}
                        >
                          {revealedPanelPass !== null ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Caractéristiques matérielles détaillées */}
              {metrics && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-md border bg-background">
                    <div className="text-[10px] text-muted-foreground">Système OS</div>
                    <div className="font-semibold truncate mt-0.5" title={metrics.osPrettyName}>
                      {metrics.osPrettyName}
                    </div>
                    <div className="text-[10px] text-muted-foreground font-mono truncate">{metrics.arch}</div>
                  </div>
                  <div className="p-2.5 rounded-md border bg-background">
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <Cpu className="h-3 w-3" /> Processeur
                    </div>
                    <div className="font-semibold mt-0.5">{metrics.cpuCores} vCPU</div>
                    <div className="text-[10px] text-muted-foreground font-mono">
                      Load {metrics.loadAvg.m1} / {metrics.loadAvg.m5}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md border bg-background">
                    <div className="text-[10px] text-muted-foreground">Uptime VPS</div>
                    <div className="font-semibold mt-0.5">{fmtUptime(metrics.uptimeSeconds)}</div>
                    <div className="text-[10px] text-muted-foreground font-mono">{metrics.nodeVersion}</div>
                  </div>
                  <div className="p-2.5 rounded-md border bg-background">
                    <div className="text-[10px] text-muted-foreground">Base PostgreSQL</div>
                    <div className="font-semibold mt-0.5">{metrics.disk.dbSizePretty}</div>
                    <div className="text-[10px] text-muted-foreground font-mono">scodi_prod</div>
                  </div>
                </div>
              )}

              {/* Répartition RAM & Disque */}
              {metrics && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* RAM */}
                  <div className="p-3 rounded-lg border space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">Répartition RAM</span>
                      <span className="font-mono font-semibold">
                        {(metrics.ram.usedMb / 1024).toFixed(2)} / {(metrics.ram.totalMb / 1024).toFixed(2)} Go (
                        {metrics.ram.usedPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden flex">
                      <div
                        className={`h-full ${
                          metrics.ram.usedPct >= 85
                            ? "bg-red-500"
                            : metrics.ram.usedPct >= 65
                              ? "bg-amber-500"
                              : "bg-emerald-600"
                        }`}
                        style={{ width: `${Math.min(100, metrics.ram.usedPct)}%` }}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px] text-muted-foreground">
                      <span>Disponible : <strong>{metrics.ram.availableMb} Mo</strong></span>
                      <span>Cache OS : <strong>{metrics.ram.buffersCacheMb} Mo</strong></span>
                      <span>Node RSS : <strong>{metrics.ram.nodeRssMb} Mo</strong></span>
                      <span>Swap : <strong>{metrics.ram.swapUsedMb}/{metrics.ram.swapTotalMb} Mo</strong></span>
                    </div>
                  </div>

                  {/* Disque */}
                  <div className="p-3 rounded-lg border space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold flex items-center gap-1">
                        <HardDrive className="h-3.5 w-3.5 text-sky-600" />
                        Stockage Disque (Go)
                      </span>
                      <span className="font-mono font-semibold">
                        {diskUsedGb} / {effectiveDiskTotal || "-"} Go ({diskPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full ${
                          diskPct >= 85 ? "bg-red-500" : diskPct >= 70 ? "bg-amber-500" : "bg-sky-600"
                        }`}
                        style={{ width: `${Math.min(100, diskPct)}%` }}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px] text-muted-foreground">
                      <span>Libre : <strong>{metrics.disk.freeGb} Go</strong></span>
                      <span>Base PG : <strong>{metrics.disk.dbSizePretty}</strong></span>
                      <span>Alloué : <strong>{effectiveDiskTotal} Go</strong></span>
                      <span>Système : <strong>{metrics.hostname}</strong></span>
                    </div>
                  </div>
                </div>
              )}

              {/* Services critiques */}
              {(metrics?.services?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] font-semibold text-muted-foreground uppercase">Services :</span>
                  {metrics!.services.map((s) => {
                    const isUp = s.status === "active";
                    return (
                      <span
                        key={s.name}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                          isUp
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${isUp ? "bg-emerald-500" : "bg-amber-500"}`} />
                        {s.name}
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Santé des sauvegardes hors-site (lecture seule, aucune clé privée sur le serveur) */}
              {backupHealth && (
                <div
                  className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                    !backupHealth.available
                      ? "bg-muted/30 border-border"
                      : backupHealth.status === "error"
                        ? "bg-red-500/10 border-red-500/40"
                        : backupHealth.isStale
                          ? "bg-amber-500/10 border-amber-500/40"
                          : "bg-emerald-500/10 border-emerald-500/30"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>Sauvegarde hors-site chiffrée (age)</span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] h-5 whitespace-nowrap ${
                          !backupHealth.available
                            ? "border-muted-foreground/40 text-muted-foreground"
                            : backupHealth.status === "error"
                              ? "border-red-500/50 text-red-700 dark:text-red-300"
                              : backupHealth.isStale
                                ? "border-amber-500/50 text-amber-700 dark:text-amber-300"
                                : "border-emerald-500/50 text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        {!backupHealth.available
                          ? "Indisponible (local)"
                          : backupHealth.status === "error"
                            ? `ALERTE : ${backupHealth.code || "Échec"}`
                            : backupHealth.isStale
                              ? `Retard (${backupHealth.ageHours ?? "?"} h)`
                              : `OK (${backupHealth.ageHours ?? 0} h)`}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      Dépôt privé : <span className="font-mono">{backupHealth.repository}</span>
                      {backupHealth.snapshot && (
                        <> - Snapshot <span className="font-mono">{backupHealth.snapshot}</span></>
                      )}
                      {backupHealth.commit && (
                        <> - Commit <span className="font-mono">{backupHealth.commit}</span></>
                      )}
                    </p>
                    {backupHealth.status === "error" && backupHealth.message && (
                      <p className="text-[11px] text-red-700 dark:text-red-300 break-words">
                        {backupHealth.message}
                      </p>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground shrink-0 sm:text-right">
                    {backupHealth.timestamp
                      ? new Date(backupHealth.timestamp).toLocaleString("fr-FR")
                      : "Aucune donnée"}
                  </div>
                </div>
              )}
            </TabsContent>

            {/* ── TAB 2 : Évolution de la consommation de Go (jours / mois) ── */}
            <TabsContent value="storage" className="space-y-3.5 mt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg bg-muted p-0.5">
                  <button
                    type="button"
                    onClick={() => setGranularity("day")}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                      granularity === "day" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    Par jour (30 j)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGranularity("month")}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                      granularity === "month" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    Par mois (12 mois)
                  </button>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={captureSnapMut.isPending}
                  onClick={() => captureSnapMut.mutate()}
                >
                  {captureSnapMut.isPending ? "Capture..." : "Enregistrer un relevé"}
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded-md border bg-background">
                  <div className="text-[10px] text-muted-foreground">Consommé / Alloué</div>
                  <div className="text-base font-bold mt-0.5 tabular-nums">
                    {diskUsedGb} / {effectiveDiskTotal || "-"} Go
                  </div>
                  <div className="text-[11px] text-muted-foreground">{diskPct}% utilisés</div>
                </div>
                <div className="p-2.5 rounded-md border bg-background">
                  <div className="text-[10px] text-muted-foreground">Croissance observée</div>
                  <div className="text-base font-bold mt-0.5 tabular-nums">
                    {usageQuery.data?.analytics.monthlyGrowthGb ?? 0} Go/mois
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    ~{usageQuery.data?.analytics.dailyGrowthGb ?? 0} Go/jour
                  </div>
                </div>
                <div className="p-2.5 rounded-md border bg-background">
                  <div className="text-[10px] text-muted-foreground">Autonomie avant 90%</div>
                  <div className="text-base font-bold mt-0.5 tabular-nums">
                    {usageQuery.data?.analytics.estimatedDaysUntil90Pct != null
                      ? `${usageQuery.data.analytics.estimatedDaysUntil90Pct} jours`
                      : "Stable (> 1 an)"}
                  </div>
                  <div className="text-[11px] text-muted-foreground">Projection automatique</div>
                </div>
              </div>

              <div className="h-56 w-full rounded-lg border p-2 bg-background">
                {usageQuery.isLoading ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    Chargement de l&apos;historique de consommation...
                  </div>
                ) : (usageQuery.data?.series?.length ?? 0) === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    Aucun relevé disponible. Cliquez sur « Enregistrer un relevé ».
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={usageQuery.data?.series || []} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} unit=" Go" />
                      <RechartsTooltip
                        formatter={(val: any, name: string) => [
                          `${val} Go`,
                          name === "diskUsedGb" ? "Disque utilisé" : "Base PostgreSQL",
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="diskUsedGb"
                        stroke="#0284c7"
                        fill="#0284c7"
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="dbSizeGb"
                        stroke="#0d9488"
                        fill="#0d9488"
                        fillOpacity={0.22}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </TabsContent>

            {/* ── TAB 3 : Nom de domaine (DNS/SSL live) & Paiements / Abonnements ── */}
            <TabsContent value="domain" className="space-y-3.5 mt-0">
              {/* Configuration Nom de domaine & SSL */}
              <div className="rounded-lg border p-3 space-y-2.5 bg-muted/15 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Globe className="h-4 w-4 text-emerald-700" />
                    Nom de domaine : <span className="font-mono">{cfg?.domainName || "syscodi.org"}</span>
                  </span>
                  {domainProbe?.ssl?.valid ? (
                    <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 gap-1">
                      <ShieldCheck className="h-3 w-3" />
                      SSL Valide ({domainProbe.ssl.daysRemaining}j restants)
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">
                      SSL en vérification
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <span className="text-muted-foreground">Registrar :</span>{" "}
                    <strong>{cfg?.domainRegistrar || "OVHcloud"}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Expiration domaine :</span>{" "}
                    <strong>{fmtDateShort(cfg?.domainExpiresAt)}</strong>{" "}
                    ({cfg?.domainAutoRenew ? "Auto-renouv." : "Manuel"})
                  </div>
                  <div>
                    <span className="text-muted-foreground">Enregistrement A (IP) :</span>{" "}
                    <strong className="font-mono">{domainProbe?.aRecords?.join(", ") || cfg?.vpsIp}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Certificat HTTPS :</span>{" "}
                    <strong>
                      {domainProbe?.ssl?.issuer || "Let's Encrypt"} ({domainProbe?.ssl?.protocol || "TLS 1.3"})
                    </strong>
                  </div>
                  {(domainProbe?.nsRecords?.length ?? 0) > 0 && (
                    <div className="sm:col-span-2">
                      <span className="text-muted-foreground">Serveurs DNS (NS) :</span>{" "}
                      <span className="font-mono">{domainProbe!.nsRecords.join(" · ")}</span>
                    </div>
                  )}
                  {(domainProbe?.mxRecords?.length ?? 0) > 0 && (
                    <div className="sm:col-span-2">
                      <span className="text-muted-foreground">Messagerie (MX) :</span>{" "}
                      <span className="font-mono">{domainProbe!.mxRecords.join(" · ")}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Abonnements, Paiements & Dates d'expiration */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-emerald-700" />
                    Abonnements, Paiements et Échéances
                  </span>
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={openEditModal}>
                    Modifier les échéances
                  </Button>
                </div>

                <div className="border rounded-lg divide-y divide-border/50 overflow-hidden">
                  {(cfg?.subscriptions || []).length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      Aucun abonnement renseigné. Cliquez sur « Configurer » pour ajouter vos échéances.
                    </div>
                  ) : (
                    (cfg?.subscriptions || []).map((sub) => {
                      const st = PAYMENT_STATUS_META[sub.paymentStatus] || PAYMENT_STATUS_META.actif;
                      const isSoon = sub.daysRemaining != null && sub.daysRemaining <= 30 && sub.daysRemaining >= 0;
                      const isExpired = sub.daysRemaining != null && sub.daysRemaining < 0;
                      return (
                        <div
                          key={sub.id}
                          className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-background"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                              <span>{repairMojibakeText(sub.service)}</span>
                              <Badge variant="outline" className={`text-[10px] ${st.cls}`}>
                                {st.label}
                              </Badge>
                              {isExpired && (
                                <Badge variant="destructive" className="text-[10px]">
                                  Expiré ({Math.abs(sub.daysRemaining!)}j)
                                </Badge>
                              )}
                              {isSoon && (
                                <Badge variant="outline" className="text-[10px] bg-amber-100 text-amber-900 border-amber-300">
                                  Expire dans {sub.daysRemaining}j
                                </Badge>
                              )}
                            </div>
                            <div className="text-[11px] text-muted-foreground mt-0.5">
                              {repairMojibakeText(sub.provider)} · {repairMojibakeText(sub.plan)} · Cycle {sub.billingCycle}
                              {sub.amount > 0 ? ` · ${sub.amount.toLocaleString("fr-FR")} ${sub.currency}` : ""}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="inline-flex items-center gap-1 text-[11px] font-medium">
                              <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                              Échéance : <strong>{fmtDateShort(sub.expiresAt)}</strong>
                            </div>
                            {sub.lastPaidAt && (
                              <div className="text-[10px] text-muted-foreground">
                                Dernier paiement : {fmtDateShort(sub.lastPaidAt)}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </TabsContent>

            {/* ── TAB 4 : Console VPS Sécurisée & Exécution en 1 clic ── */}
            <TabsContent value="console" className="space-y-3 mt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Exécution sécurisée en lecture seule directement sur le VPS. Pour les commandes d&apos;administration SSH, consultez la fiche complète.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={() => setGuideModalOpen(true)}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Toutes les commandes en français
                </Button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {runnableCommands.map((c) => (
                  <Button
                    key={c.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={runCmdMut.isPending}
                    onClick={() => runCmdMut.mutate(c.id)}
                    className="h-7 text-xs gap-1 font-mono"
                    title={c.descriptionFr}
                  >
                    <Play className="h-3 w-3 text-emerald-600" />
                    {c.command.split(" ")[0]} ({c.title.split("(")[0].trim().slice(0, 22)})
                  </Button>
                ))}
              </div>

              <div className="rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] p-3 min-h-[175px] max-h-72 overflow-y-auto space-y-3 border border-slate-800">
                {runCmdMut.isPending && (
                  <div className="text-amber-300 flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Exécution sur {cfg?.vpsIp}...
                  </div>
                )}
                {consoleHistory.length === 0 ? (
                  <div className="text-slate-400">
                    <div>ubuntu@{metrics?.hostname || "syscodi-vps"}:~$ _</div>
                    <div className="mt-1 text-[10px] text-slate-500">
                      Cliquez sur une commande ci-dessus pour inspecter en direct le disque, la RAM, les processus, Nginx, PostgreSQL ou les ports réseau.
                    </div>
                  </div>
                ) : (
                  consoleHistory.map((entry, idx) => (
                    <div key={idx} className="space-y-1 border-b border-slate-800 pb-2 last:border-b-0">
                      <div className="flex items-center justify-between text-emerald-400">
                        <span>
                          $ {entry.command}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {entry.ts} · exit {entry.exitCode} · {entry.durationMs}ms
                        </span>
                      </div>
                      {entry.stdout && (
                        <pre className="whitespace-pre-wrap text-slate-200 leading-relaxed">{entry.stdout}</pre>
                      )}
                      {entry.stderr && (
                        <pre className="whitespace-pre-wrap text-rose-400 leading-relaxed">{entry.stderr}</pre>
                      )}
                    </div>
                  ))
                )}
              </div>
            </TabsContent>

            {/* ── TAB 5 : Abonnement, validité, expiration et évolution d'offre ── */}
            <TabsContent value="subscription" className="space-y-3.5 mt-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border bg-muted/20 p-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    Suivi des abonnements, durées de validité et dates d&apos;expiration
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Suivez vos offres actives et faites évoluer votre plan. La facturation finale est confirmée sur l&apos;espace client {repairMojibakeText(cfg?.provider || "OVHcloud")}.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5 whitespace-nowrap shrink-0"
                    onClick={openEditModal}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    Gérer la liste
                  </Button>
                  {cfg?.panelUrl && (
                    <a
                      href={cfg.panelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Espace {repairMojibakeText(cfg.provider || "OVHcloud")}
                    </a>
                  )}
                </div>
              </div>

              {(cfg?.subscriptions || []).length === 0 ? (
                <div className="rounded-lg border p-6 text-center text-xs text-muted-foreground space-y-2">
                  <p>Aucun abonnement configuré pour le moment.</p>
                  <Button type="button" size="sm" variant="outline" onClick={openEditModal}>
                    Configurer les abonnements
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  {(cfg?.subscriptions || []).map((sub) => {
                    const st = PAYMENT_STATUS_META[sub.paymentStatus] || PAYMENT_STATUS_META.actif;
                    const isExpired = sub.daysRemaining != null && sub.daysRemaining < 0;
                    const isSoon = sub.daysRemaining != null && sub.daysRemaining >= 0 && sub.daysRemaining <= 30;
                    const progress = computeValidityProgress(sub.lastPaidAt, sub.expiresAt, sub.billingCycle);
                    return (
                      <div
                        key={sub.id}
                        className="rounded-lg border bg-background p-3.5 flex flex-col gap-3 justify-between min-w-0"
                      >
                        <div className="space-y-2.5 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h4 className="text-xs font-semibold text-foreground truncate" title={repairMojibakeText(sub.service)}>
                                {repairMojibakeText(sub.service)}
                              </h4>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {repairMojibakeText(sub.provider)} · {repairMojibakeText(sub.plan)}
                              </p>
                            </div>
                            <Badge variant="outline" className={`text-[10px] shrink-0 ${st.cls}`}>
                              {st.label}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-2 gap-2 rounded-md bg-muted/30 border border-border/50 p-2.5 text-[11px]">
                            <div>
                              <span className="text-muted-foreground block">Durée de validité</span>
                              <span className="font-semibold text-foreground">
                                {BILLING_CYCLE_LABELS[sub.billingCycle] || sub.billingCycle}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted-foreground block">Expiration prévue</span>
                              <span className={`font-semibold ${isExpired ? "text-red-600" : isSoon ? "text-amber-700" : "text-foreground"}`}>
                                {fmtDateShort(sub.expiresAt)}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted-foreground block">Dernier paiement</span>
                              <span className="font-medium text-foreground">
                                {fmtDateShort(sub.lastPaidAt)}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted-foreground block">Tarif</span>
                              <span className="font-medium text-foreground">
                                {sub.amount > 0 ? `${sub.amount.toLocaleString("fr-FR")} ${sub.currency}` : "Non renseigné"}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1 text-muted-foreground">
                                <RefreshCw className="h-3 w-3" />
                                {sub.autoRenew ? "Auto-renouvellement actif" : "Renouvellement manuel"}
                              </span>
                              {sub.daysRemaining == null ? (
                                <span className="text-muted-foreground">Date à renseigner</span>
                              ) : isExpired ? (
                                <span className="font-semibold text-red-600">
                                  Expiré ({Math.abs(sub.daysRemaining)}j)
                                </span>
                              ) : isSoon ? (
                                <span className="font-semibold text-amber-700">
                                  {sub.daysRemaining}j restants
                                </span>
                              ) : (
                                <span className="font-semibold text-emerald-700">
                                  {sub.daysRemaining}j restants
                                </span>
                              )}
                            </div>
                            {progress != null && (
                              <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    isExpired ? "bg-red-600" : isSoon ? "bg-amber-500" : "bg-emerald-600"
                                  }`}
                                  style={{ width: `${progress}%` }}
                                />
                              </div>
                            )}
                          </div>

                          {sub.notes && (
                            <p className="text-[11px] text-muted-foreground line-clamp-2" title={repairMojibakeText(sub.notes)}>
                              {repairMojibakeText(sub.notes)}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 pt-1 border-t border-border/50">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs flex-1 gap-1.5 whitespace-nowrap"
                            onClick={() =>
                              setUpgradeSub({
                                ...sub,
                                service: repairMojibakeText(sub.service),
                                provider: repairMojibakeText(sub.provider),
                                plan: repairMojibakeText(sub.plan),
                                notes: sub.notes ? repairMojibakeText(sub.notes) : "",
                              })
                            }
                          >
                            <ArrowUpRight className="h-3.5 w-3.5 text-emerald-700" />
                            Évoluer / Modifier
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </CardContent>

      {/* ═══════════════ Modale Fiche Complète des Commandes en Français ═══════════════ */}
      <Dialog open={guideModalOpen} onOpenChange={setGuideModalOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BookOpen className="h-4 w-4 text-indigo-600" />
              Fiche Complète des Commandes VPS (Guide Administrateur en Français)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Toutes les commandes essentielles pour piloter votre VPS Ubuntu, Nginx, PostgreSQL, Redis, SSL et la sécurité, expliquées simplement.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap gap-1.5 pb-1">
            {Object.entries(CMD_CAT_LABELS).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCmdCategory(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  cmdCategory === k
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-background text-slate-700 border-border hover:bg-muted"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {filteredGuideCommands.map((cmd) => (
              <div key={cmd.id} className="rounded-lg border p-3 space-y-1.5 bg-muted/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-xs sm:text-sm text-foreground flex items-center gap-2">
                    <span>{cmd.title}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {CMD_CAT_LABELS[cmd.category] || cmd.category}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {cmd.canRunInConsole && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-7 text-xs gap-1"
                        onClick={() => {
                          setGuideModalOpen(false);
                          setSubTab("console");
                          runCmdMut.mutate(cmd.id);
                        }}
                      >
                        <Play className="h-3 w-3 text-emerald-700" />
                        Exécuter
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      onClick={() => copyText(cmd.command, "Commande")}
                    >
                      <Copy className="h-3 w-3" />
                      Copier
                    </Button>
                  </div>
                </div>
                <div className="p-2 rounded bg-slate-950 text-emerald-300 font-mono text-xs overflow-x-auto">
                  {cmd.command}
                </div>
                <p className="text-xs text-slate-700">
                  <strong>Utilité :</strong> {cmd.descriptionFr}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  <strong>Quand l&apos;utiliser :</strong> {cmd.whenToUseFr}
                </p>
              </div>
            ))}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setGuideModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ═══════════════ Modale Configuration VPS, Coffre-fort & Abonnements ═══════════════ */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Pencil className="h-4 w-4 text-emerald-700" />
              Configurer le VPS, le Domaine et les Paiements (Mode édition)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Les mots de passe saisis sont chiffrés en AES-256-GCM avant enregistrement en base de données. Laissez un champ mot de passe vide pour conserver l&apos;existant.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Fournisseur VPS</Label>
                <Input
                  value={formState.provider || ""}
                  onChange={(e) => setFormState({ ...formState, provider: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Offre / Plan</Label>
                <Input
                  value={formState.vpsPlan || ""}
                  onChange={(e) => setFormState({ ...formState, vpsPlan: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Adresse IPv4 VPS</Label>
                <Input
                  value={formState.vpsIp || ""}
                  onChange={(e) => setFormState({ ...formState, vpsIp: e.target.value })}
                  className="h-8 mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs">Port SSH</Label>
                <Input
                  type="number"
                  value={formState.sshPort || 22}
                  onChange={(e) => setFormState({ ...formState, sshPort: Number(e.target.value) })}
                  className="h-8 mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs">Compte utilisateur SSH</Label>
                <Input
                  value={formState.sshUser || ""}
                  onChange={(e) => setFormState({ ...formState, sshUser: e.target.value })}
                  className="h-8 mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs">Nouveau mot de passe VPS / SSH (chiffré)</Label>
                <Input
                  type="password"
                  placeholder="Laisser vide pour ne pas changer"
                  value={formState.sshPassword || ""}
                  onChange={(e) => setFormState({ ...formState, sshPassword: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Identifiant Espace Client (OVH)</Label>
                <Input
                  value={formState.panelUsername || ""}
                  onChange={(e) => setFormState({ ...formState, panelUsername: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Mot de passe Espace Client (chiffré)</Label>
                <Input
                  type="password"
                  placeholder="Laisser vide pour ne pas changer"
                  value={formState.panelPassword || ""}
                  onChange={(e) => setFormState({ ...formState, panelPassword: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Quota Disque alloué (Go)</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={formState.allocatedDiskGb ?? ""}
                  onChange={(e) => setFormState({ ...formState, allocatedDiskGb: e.target.value })}
                  className="h-8 mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs">Nom de domaine principal</Label>
                <Input
                  value={formState.domainName || ""}
                  onChange={(e) => setFormState({ ...formState, domainName: e.target.value })}
                  className="h-8 mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs">Registrar domaine</Label>
                <Input
                  value={formState.domainRegistrar || ""}
                  onChange={(e) => setFormState({ ...formState, domainRegistrar: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Date d&apos;expiration du domaine</Label>
                <Input
                  type="date"
                  value={formState.domainExpiresAt || ""}
                  onChange={(e) => setFormState({ ...formState, domainExpiresAt: e.target.value })}
                  className="h-8 mt-1"
                />
              </div>
            </div>

            {/* Gestion dynamique des abonnements & paiements */}
            <div className="border-t pt-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Abonnements, Paiements et Dates d&apos;expiration</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={() =>
                    setFormState({
                      ...formState,
                      subscriptions: [
                        ...(formState.subscriptions || []),
                        {
                          id: `sub-${Date.now()}`,
                          service: "Nouveau service",
                          provider: "OVHcloud",
                          plan: "Standard",
                          billingCycle: "mensuel",
                          amount: 0,
                          currency: "EUR",
                          paymentStatus: "actif",
                          lastPaidAt: null,
                          expiresAt: null,
                          autoRenew: true,
                        },
                      ],
                    })
                  }
                >
                  <Plus className="h-3 w-3" />
                  Ajouter un abonnement
                </Button>
              </div>

              {(formState.subscriptions || []).map((sub: SubscriptionItem, i: number) => (
                <div key={sub.id || i} className="p-2.5 rounded-lg border bg-muted/20 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      placeholder="Service"
                      value={sub.service}
                      onChange={(e) => {
                        const list = [...formState.subscriptions];
                        list[i] = { ...sub, service: e.target.value };
                        setFormState({ ...formState, subscriptions: list });
                      }}
                      className="h-8 text-xs"
                    />
                    <Input
                      placeholder="Fournisseur / Plan"
                      value={sub.plan}
                      onChange={(e) => {
                        const list = [...formState.subscriptions];
                        list[i] = { ...sub, plan: e.target.value };
                        setFormState({ ...formState, subscriptions: list });
                      }}
                      className="h-8 text-xs"
                    />
                    <div className="flex gap-1">
                      <Select
                        value={sub.paymentStatus}
                        onValueChange={(v) => {
                          const list = [...formState.subscriptions];
                          list[i] = { ...sub, paymentStatus: v as any };
                          setFormState({ ...formState, subscriptions: list });
                        }}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="actif">Actif</SelectItem>
                          <SelectItem value="paye">Payé</SelectItem>
                          <SelectItem value="a_renouveler">À renouveler</SelectItem>
                          <SelectItem value="en_attente">En attente</SelectItem>
                          <SelectItem value="expire">Expiré</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-destructive shrink-0"
                        onClick={() => {
                          const list = formState.subscriptions.filter((_: any, idx: number) => idx !== i);
                          setFormState({ ...formState, subscriptions: list });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Input
                      type="number"
                      placeholder="Montant"
                      value={sub.amount || ""}
                      onChange={(e) => {
                        const list = [...formState.subscriptions];
                        list[i] = { ...sub, amount: Number(e.target.value) || 0 };
                        setFormState({ ...formState, subscriptions: list });
                      }}
                      className="h-8 text-xs"
                    />
                    <Input
                      placeholder="Devise (EUR/XOF)"
                      value={sub.currency || "EUR"}
                      onChange={(e) => {
                        const list = [...formState.subscriptions];
                        list[i] = { ...sub, currency: e.target.value };
                        setFormState({ ...formState, subscriptions: list });
                      }}
                      className="h-8 text-xs"
                    />
                    <div>
                      <span className="text-[10px] text-muted-foreground">Dernier paiement</span>
                      <Input
                        type="date"
                        value={sub.lastPaidAt ? String(sub.lastPaidAt).slice(0, 10) : ""}
                        onChange={(e) => {
                          const list = [...formState.subscriptions];
                          list[i] = { ...sub, lastPaidAt: e.target.value || null };
                          setFormState({ ...formState, subscriptions: list });
                        }}
                        className="h-7 text-xs"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground">Date d&apos;expiration</span>
                      <Input
                        type="date"
                        value={sub.expiresAt ? String(sub.expiresAt).slice(0, 10) : ""}
                        onChange={(e) => {
                          const list = [...formState.subscriptions];
                          list[i] = { ...sub, expiresAt: e.target.value || null };
                          setFormState({ ...formState, subscriptions: list });
                        }}
                        className="h-7 text-xs"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div>
              <Label className="text-xs">Notes d&apos;administration</Label>
              <Textarea
                rows={2}
                value={formState.notes || ""}
                onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                className="mt-1 text-xs"
                placeholder="Notes techniques, contacts support OVH, rappels de maintenance..."
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={saveConfigMut.isPending}
              onClick={() => saveConfigMut.mutate(formState)}
              className="gap-1.5"
            >
              {saveConfigMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ═══════════════ Modale Évolution / Mise à jour d'un abonnement ═══════════════ */}
      <Dialog open={!!upgradeSub} onOpenChange={(open) => !open && setUpgradeSub(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90vh] overflow-y-auto">
          {upgradeSub && (
            <>
              <DialogHeader>
                <DialogTitle className="text-base flex items-center gap-2">
                  <ArrowUpRight className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span className="truncate">Évoluer : {upgradeSub.service}</span>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Mettez à jour la formule, la durée de validité et l&apos;échéance prévue. Pour finaliser le changement de forfait et le paiement réel, passez par l&apos;espace client {repairMojibakeText(cfg?.provider || "OVHcloud")}.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div>
                  <Label className="text-xs">Nouvelle formule / Abonnement</Label>
                  <Input
                    value={upgradeSub.plan}
                    onChange={(e) => setUpgradeSub({ ...upgradeSub, plan: e.target.value })}
                    className="mt-1 h-8 text-xs"
                    placeholder="Ex: VPS Essential (4 vCPU / 8 Go)"
                  />
                  {(PLAN_PRESETS_BY_ID[upgradeSub.id] || []).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {PLAN_PRESETS_BY_ID[upgradeSub.id].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setUpgradeSub({ ...upgradeSub, plan: preset })}
                          className={`px-2 py-0.5 rounded border text-[10px] transition-colors ${
                            upgradeSub.plan === preset
                              ? "bg-emerald-700 text-white border-emerald-800"
                              : "bg-muted/40 text-foreground border-border hover:bg-muted"
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <Label className="text-xs">Durée de validité (Cycle)</Label>
                    <Select
                      value={upgradeSub.billingCycle}
                      onValueChange={(v) => {
                        const nextCycle = v as SubscriptionItem["billingCycle"];
                        const baseDate = upgradeSub.lastPaidAt ? String(upgradeSub.lastPaidAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
                        setUpgradeSub({
                          ...upgradeSub,
                          billingCycle: nextCycle,
                          expiresAt: computeExpectedExpiry(baseDate, nextCycle),
                        });
                      }}
                    >
                      <SelectTrigger className="mt-1 h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensuel">Mensuel (1 mois)</SelectItem>
                        <SelectItem value="trimestriel">Trimestriel (3 mois)</SelectItem>
                        <SelectItem value="annuel">Annuel (12 mois)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label className="text-xs">Statut</Label>
                    <Select
                      value={upgradeSub.paymentStatus}
                      onValueChange={(v) =>
                        setUpgradeSub({ ...upgradeSub, paymentStatus: v as SubscriptionItem["paymentStatus"] })
                      }
                    >
                      <SelectTrigger className="mt-1 h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="actif">Actif</SelectItem>
                        <SelectItem value="paye">Payé</SelectItem>
                        <SelectItem value="a_renouveler">À renouveler</SelectItem>
                        <SelectItem value="en_attente">En attente</SelectItem>
                        <SelectItem value="expire">Expiré</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label className="text-xs">Date de début / Dernier paiement</Label>
                    <Input
                      type="date"
                      value={upgradeSub.lastPaidAt ? String(upgradeSub.lastPaidAt).slice(0, 10) : ""}
                      onChange={(e) => {
                        const nextPaid = e.target.value || null;
                        setUpgradeSub({
                          ...upgradeSub,
                          lastPaidAt: nextPaid,
                          expiresAt: nextPaid ? computeExpectedExpiry(nextPaid, upgradeSub.billingCycle) : upgradeSub.expiresAt,
                        });
                      }}
                      className="mt-1 h-8 text-xs"
                    />
                  </div>

                  <div>
                    <Label className="text-xs">Date d&apos;expiration prévue</Label>
                    <Input
                      type="date"
                      value={upgradeSub.expiresAt ? String(upgradeSub.expiresAt).slice(0, 10) : ""}
                      onChange={(e) => setUpgradeSub({ ...upgradeSub, expiresAt: e.target.value || null })}
                      className="mt-1 h-8 text-xs"
                    />
                  </div>

                  <div>
                    <Label className="text-xs">Montant</Label>
                    <Input
                      type="number"
                      value={upgradeSub.amount || ""}
                      onChange={(e) => setUpgradeSub({ ...upgradeSub, amount: Number(e.target.value) || 0 })}
                      className="mt-1 h-8 text-xs"
                      placeholder="Ex: 15"
                    />
                  </div>

                  <div>
                    <Label className="text-xs">Devise</Label>
                    <Input
                      value={upgradeSub.currency || "EUR"}
                      onChange={(e) => setUpgradeSub({ ...upgradeSub, currency: e.target.value.toUpperCase() })}
                      className="mt-1 h-8 text-xs"
                      placeholder="EUR / XOF"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(upgradeSub.autoRenew)}
                    onChange={(e) => setUpgradeSub({ ...upgradeSub, autoRenew: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Renouvellement automatique activé chez le fournisseur</span>
                </label>
              </div>

              <DialogFooter className="gap-2 flex-wrap sm:justify-between">
                {cfg?.panelUrl ? (
                  <a
                    href={cfg.panelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:underline mr-auto"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Ouvrir {repairMojibakeText(cfg.provider || "OVHcloud")}
                  </a>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setUpgradeSub(null)}>
                    Annuler
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveConfigMut.isPending}
                    className="gap-1.5"
                    onClick={() => {
                      const updatedList = (cfg?.subscriptions || []).map((s) =>
                        s.id === upgradeSub.id ? upgradeSub : s
                      );
                      saveConfigMut.mutate({ subscriptions: updatedList });
                    }}
                  >
                    {saveConfigMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Enregistrer l&apos;offre
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
