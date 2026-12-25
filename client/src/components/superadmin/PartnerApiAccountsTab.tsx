import React, { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Clock,
  Database,
  Download,
  Eye,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  Phone,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { TableSkeleton } from "@/components/ui/TableSkeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MsnBuddyIcon } from "./PartnerAllowedContactsManager";

export interface PartnerDirectoryItem {
  id: string;
  appId: number;
  appName: string;
  organization: string | null;
  keyId: number;
  keyLabel: string;
  keyPrefix: string;
  keyStatus: string;
  billingMode: string;
  subscriptionStatus: string;
  currentPlanCode: string | null;
  expiresAt: string | null;
  isExpired: boolean;
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    roleTitle: string | null;
    countryCode: string;
    countryName: string;
    countryFlag: string;
    dialCode: string;
    phone: string | null;
    email: string | null;
  };
  primaryIdentifier: string;
  isOnline: boolean;
  hasActiveSession: boolean;
  activeSessionIdentifier: string | null;
  lastConnectedAt: string | null;
  lastActivityAt: string | null;
  deviceLabel: string | null;
  ipAddress: string | null;
  connectCount: number;
  readCount: number;
  downloadCount: number;
  tablesConsulted: Array<{ moduleKey: string; labelFr: string; count: number; lastAt: string }>;
  tablesDownloaded: Array<{ moduleKey: string; labelFr: string; count: number; lastAt: string }>;
  recentLogs: Array<{
    id: number;
    operation: string;
    moduleKey: string;
    moduleLabel: string;
    statusCode: number;
    allowed: boolean;
    ipAddress: string | null;
    createdAt: string;
  }>;
}

interface PartnerApiAccountsTabProps {
  items: PartnerDirectoryItem[];
  isLoading: boolean;
  onRefresh: () => void;
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateOnly(iso?: string | null): string {
  if (!iso) return "Illimitée";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function getSubscriptionBadge(item: PartnerDirectoryItem) {
  if (item.keyStatus === "revoked") {
    return { label: "Clé révoquée", cls: "bg-red-100 text-red-800 border-red-200" };
  }
  if (item.isExpired || item.subscriptionStatus === "expired") {
    return { label: "Expiré", cls: "bg-red-50 text-red-700 border-red-200" };
  }
  if (item.subscriptionStatus === "suspended") {
    return { label: "Suspendu", cls: "bg-amber-100 text-amber-900 border-amber-200" };
  }
  if (item.billingMode === "exempt") {
    return { label: "Gratuit / Exempté", cls: "bg-sky-50 text-sky-800 border-sky-200" };
  }
  if (item.subscriptionStatus === "pending_payment") {
    return { label: "En attente paiement", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  return { label: "Abonnement actif", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
}

function getOperationLabelFr(op: string): string {
  const low = String(op || "").toLowerCase();
  if (low === "connect") return "Connexion";
  if (low === "download" || low === "export") return "Téléchargement";
  if (low === "media_view") return "Observation photo";
  if (low === "read") return "Consultation";
  return op;
}

export default function PartnerApiAccountsTab({
  items,
  isLoading,
  onRefresh,
}: PartnerApiAccountsTabProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "active" | "alert">("all");
  const [detailItem, setDetailItem] = useState<PartnerDirectoryItem | null>(null);
  const [sessionToDisconnect, setSessionToDisconnect] = useState<PartnerDirectoryItem | null>(null);

  const revokeSessionMutation = useMutation({
    mutationFn: (vars: { keyId: number; phone: string }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${vars.keyId}/sessions/${encodeURIComponent(vars.phone)}`,
        method: "DELETE",
      }),
    onSuccess: async () => {
      toast({ title: "Session partenaire déconnectée" });
      await queryClient.invalidateQueries({
        queryKey: ["/api/superadmin/api-center/partners/activity-directory"],
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Déconnexion impossible",
        description: err?.message || "Erreur serveur",
      });
    },
  });

  const stats = useMemo(() => {
    const online = items.filter((i) => i.isOnline).length;
    const totalConnections = items.reduce((acc, i) => acc + i.connectCount, 0);
    const totalDownloads = items.reduce((acc, i) => acc + i.downloadCount, 0);
    const totalReads = items.reduce((acc, i) => acc + i.readCount, 0);
    return { online, totalConnections, totalDownloads, totalReads };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === "online" && !item.isOnline) return false;
      if (statusFilter === "active") {
        if (item.keyStatus === "revoked" || item.isExpired || item.subscriptionStatus === "pending_payment" || item.subscriptionStatus === "suspended") {
          return false;
        }
      }
      if (statusFilter === "alert") {
        const isAlert =
          item.keyStatus === "revoked" ||
          item.isExpired ||
          item.subscriptionStatus === "pending_payment" ||
          item.subscriptionStatus === "suspended";
        if (!isAlert) return false;
      }

      if (!q) return true;
      const haystack = [
        item.contact.firstName,
        item.contact.lastName,
        item.contact.roleTitle,
        item.contact.countryName,
        item.contact.phone,
        item.contact.email,
        item.primaryIdentifier,
        item.appName,
        item.organization,
        item.keyLabel,
        item.keyPrefix,
        item.deviceLabel,
        item.ipAddress,
        ...item.tablesConsulted.map((t) => t.labelFr),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, search, statusFilter]);

  const accountsWindow = useVirtualTableWindow(filteredItems, {
    rowHeight: 88,
    threshold: 40,
    resetKey: `${search}-${statusFilter}`,
  });

  const getDisplayName = (item: PartnerDirectoryItem) => {
    const full = [item.contact.firstName, item.contact.lastName].filter(Boolean).join(" ").trim();
    return full || item.primaryIdentifier;
  };

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <p className="text-sm text-muted-foreground">
          Suivi en temps réel des partenaires API : identité, pays, clé utilisée, abonnement, connexions, appareil, tables consultées et téléchargements.
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Badge variant="outline" className="gap-1 bg-emerald-50 text-emerald-800 border-emerald-200">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {stats.online} en ligne
          </Badge>
          <Badge variant="outline" className="gap-1 bg-slate-50 text-slate-700">
            <Activity className="h-3 w-3" />
            {stats.totalConnections} connexion(s)
          </Badge>
          <Badge variant="outline" className="gap-1 bg-slate-50 text-slate-700">
            <Database className="h-3 w-3" />
            {stats.totalReads} consultation(s)
          </Badge>
          <Badge variant="outline" className="gap-1 bg-slate-50 text-slate-700">
            <Download className="h-3 w-3" />
            {stats.totalDownloads} téléch.
          </Badge>
        </div>
      </div>

      {/* Barre de recherche & filtres */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md min-w-0">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher nom, organisme, clé, pays, téléphone, e-mail..."
            className="h-9 pl-9 pr-8 text-sm"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Effacer la recherche"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "all", label: "Tous" },
              { key: "online", label: "En ligne" },
              { key: "active", label: "Actifs" },
              { key: "alert", label: "En attente / Expirés" },
            ] as const
          ).map((f) => (
            <Button
              key={f.key}
              type="button"
              size="sm"
              variant={statusFilter === f.key ? "default" : "outline"}
              onClick={() => setStatusFilter(f.key)}
              className={`h-8 px-2.5 text-xs whitespace-nowrap shrink-0 ${
                statusFilter === f.key ? "bg-neutral-900 hover:bg-neutral-800 text-white" : ""
              }`}
            >
              {f.label}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRefresh}
            disabled={isLoading}
            className="h-8 px-2.5 text-xs gap-1 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Actualiser
          </Button>
        </div>
      </div>

      {/* Tableau principal */}
      <div className="rounded-xl border border-border overflow-hidden bg-white min-w-0">
        <Table
          wrapperRef={accountsWindow.scrollRef}
          onWrapperScroll={accountsWindow.onScroll}
          wrapperClassName="max-h-[68vh] overflow-auto"
          className="table-fixed min-w-[1020px]"
        >
          <colgroup>
            <col className="w-[230px]" />
            <col className="w-[110px]" />
            <col className="w-[170px]" />
            <col className="w-[190px]" />
            <col className="w-[95px]" />
            <col className="w-auto" />
            <col className="w-[165px]" />
          </colgroup>
          <TableHeader className="bg-slate-50/95 sticky top-0 z-10">
            <TableRow>
              <TableHead className="truncate">Partenaire et Contact</TableHead>
              <TableHead className="truncate">Pays</TableHead>
              <TableHead className="truncate">Clé et Abonnement</TableHead>
              <TableHead className="truncate">Présence, Heure et Appareil</TableHead>
              <TableHead className="text-center truncate">Connexions</TableHead>
              <TableHead className="truncate">Tables consultées et Téléchargements</TableHead>
              <TableHead className="text-right truncate">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableSkeleton columns={7} rows={5} rowClassName="h-[72px]" />
            ) : filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                  Aucun partenaire API trouvé pour ce filtre.
                </TableCell>
              </TableRow>
            ) : (
              <>
              {accountsWindow.topSpacerHeight > 0 && (
                <tr aria-hidden="true"><td colSpan={7} style={{ height: accountsWindow.topSpacerHeight, padding: 0, border: 0 }} /></tr>
              )}
              {accountsWindow.visibleItems.map((item) => {
                  const sub = getSubscriptionBadge(item);
                  const displayName = getDisplayName(item);
                  return (
                    <TableRow key={item.id} className="hover:bg-slate-50/70">
                      {/* Identité & organisme */}
                      <TableCell>
                        <div className="flex items-start gap-2.5 min-w-[200px]">
                          <MsnBuddyIcon className="h-8 w-8 mt-0.5 shrink-0" online={item.isOnline} />
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-semibold text-sm text-slate-900 truncate">
                              {displayName}
                            </div>
                            {item.contact.roleTitle && (
                              <div className="text-[11px] text-slate-600 truncate">
                                {item.contact.roleTitle}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                {item.appName}
                              </span>
                              {item.organization && item.organization !== item.appName && (
                                <span className="text-[10px] text-muted-foreground truncate max-w-[140px]">
                                  {item.organization}
                                </span>
                              )}
                            </div>
                            {((item.contact.phone && item.contact.phone !== displayName) ||
                              (item.contact.email && item.contact.email !== displayName)) && (
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-600 pt-0.5">
                                {item.contact.phone && item.contact.phone !== displayName && (
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <Phone className="h-3 w-3 text-emerald-700 shrink-0" />
                                    {item.contact.phone}
                                  </span>
                                )}
                                {item.contact.email && item.contact.email !== displayName && (
                                  <span className="inline-flex items-center gap-1 font-mono break-all">
                                    <Mail className="h-3 w-3 text-blue-700 shrink-0" />
                                    {item.contact.email}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Pays */}
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                          <span className="text-base leading-none">{item.contact.countryFlag}</span>
                          <span>{item.contact.countryName}</span>
                        </div>
                        {item.contact.dialCode && (
                          <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                            {item.contact.dialCode}
                          </div>
                        )}
                      </TableCell>

                      {/* Clé & Abonnement */}
                      <TableCell>
                        <div className="space-y-1 min-w-[165px]">
                          <div className="flex items-center gap-1 text-xs font-medium text-slate-900">
                            <KeyRound className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span className="truncate max-w-[160px]" title={item.keyLabel}>
                              {item.keyLabel}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {item.keyPrefix}...
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${sub.cls}`}
                            >
                              {sub.label}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Échéance : {formatDateOnly(item.expiresAt)}
                          </div>
                        </div>
                      </TableCell>

                      {/* Présence, Heure & Appareil */}
                      <TableCell>
                        <div className="space-y-1 min-w-[180px]">
                          <div className="flex items-center gap-1.5 text-xs">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                item.isOnline ? "bg-emerald-500" : "bg-slate-400"
                              }`}
                            />
                            <span className={item.isOnline ? "font-semibold text-emerald-700" : "text-slate-600"}>
                              {item.isOnline ? "En ligne" : "Hors ligne"}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 text-[11px] text-slate-700">
                            <Clock className="h-3 w-3 text-slate-400 shrink-0" />
                            <span>
                              {item.lastConnectedAt || item.lastActivityAt
                                ? formatDateTimeShort(item.lastConnectedAt || item.lastActivityAt)
                                : "Jamais connecté"}
                            </span>
                          </div>
                          {(item.deviceLabel || item.ipAddress) && (
                            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                              <Monitor className="h-3 w-3 shrink-0" />
                              <span className="truncate max-w-[175px]" title={`${item.deviceLabel || "Appareil"} - IP ${item.ipAddress || "?"}`}>
                                {item.deviceLabel || "Poste API"}
                                {item.ipAddress ? ` (${item.ipAddress})` : ""}
                              </span>
                            </div>
                          )}
                        </div>
                      </TableCell>

                      {/* Nombre de connexions */}
                      <TableCell className="text-center whitespace-nowrap">
                        <div className="text-base font-bold text-slate-900">{item.connectCount}</div>
                        <div className="text-[10px] text-muted-foreground">
                          {item.readCount} req.
                        </div>
                      </TableCell>

                      {/* Tables consultées & Téléchargements */}
                      <TableCell>
                        <div className="space-y-1.5 max-w-[240px]">
                          {item.tablesConsulted.length === 0 && item.tablesDownloaded.length === 0 ? (
                            <span className="text-xs text-muted-foreground">Aucune table consultée</span>
                          ) : (
                            <>
                              {item.tablesConsulted.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {item.tablesConsulted.slice(0, 3).map((t) => (
                                    <span
                                      key={`c_${t.moduleKey}`}
                                      className="inline-flex items-center gap-1 rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-800"
                                      title={`Dernière consultation : ${formatDateTimeShort(t.lastAt)}`}
                                    >
                                      <span>{t.labelFr}</span>
                                      <span className="font-bold text-slate-600">({t.count})</span>
                                    </span>
                                  ))}
                                  {item.tablesConsulted.length > 3 && (
                                    <span className="text-[10px] text-muted-foreground self-center">
                                      +{item.tablesConsulted.length - 3}
                                    </span>
                                  )}
                                </div>
                              )}
                              {item.downloadCount > 0 && (
                                <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  <Download className="h-3 w-3 shrink-0" />
                                  <span>{item.downloadCount} téléchargement(s)</span>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </TableCell>

                      {/* Actions */}
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setDetailItem(item)}
                            className="h-7 px-2 text-xs gap-1 whitespace-nowrap shrink-0"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Détails
                          </Button>
                          {item.hasActiveSession && item.activeSessionIdentifier && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={revokeSessionMutation.isPending}
                              onClick={() => setSessionToDisconnect(item)}
                              className="h-7 px-2 text-xs gap-1 text-red-600 border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0"
                              title="Déconnecter immédiatement la session active"
                            >
                              <LogOut className="h-3.5 w-3.5" />
                              Déconnecter
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {accountsWindow.bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true"><td colSpan={7} style={{ height: accountsWindow.bottomSpacerHeight, padding: 0, border: 0 }} /></tr>
                )}
                </>
              )}
            </TableBody>
          </Table>
      </div>

      {/* Modale Détails d'activité du partenaire */}
      <Dialog open={!!detailItem} onOpenChange={(o) => !o && setDetailItem(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6 rounded-2xl">
          {detailItem && (
            <>
              <DialogHeader className="text-left pr-6">
                <DialogTitle className="flex items-center gap-2.5 text-base">
                  <MsnBuddyIcon className="h-8 w-8 shrink-0" online={detailItem.isOnline} />
                  <div className="min-w-0">
                    <div className="truncate">{getDisplayName(detailItem)}</div>
                    <div className="text-xs font-normal text-muted-foreground truncate">
                      {detailItem.appName}
                      {detailItem.contact.roleTitle ? ` - ${detailItem.contact.roleTitle}` : ""}
                    </div>
                  </div>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Historique détaillé des connexions, consultations de tables et téléchargements sur la clé {detailItem.keyLabel} ({detailItem.keyPrefix}...).
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                {/* Fiche synthétique */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border bg-slate-50/70 p-3.5 text-xs">
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Identité et Pays
                    </div>
                    <div className="font-semibold text-slate-900">
                      {getDisplayName(detailItem)}
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-700">
                      <span>{detailItem.contact.countryFlag}</span>
                      <span>{detailItem.contact.countryName}</span>
                    </div>
                    {detailItem.contact.phone && (
                      <div className="font-mono text-slate-700">{detailItem.contact.phone}</div>
                    )}
                    {detailItem.contact.email && (
                      <div className="font-mono text-slate-700 break-all">{detailItem.contact.email}</div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Abonnement et Poste
                    </div>
                    <div>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          getSubscriptionBadge(detailItem).cls
                        }`}
                      >
                        {getSubscriptionBadge(detailItem).label}
                      </span>
                    </div>
                    <div className="text-slate-700">
                      Échéance : <strong>{formatDateOnly(detailItem.expiresAt)}</strong>
                    </div>
                    <div className="text-slate-700">
                      Appareil : <strong>{detailItem.deviceLabel || "Poste API"}</strong>
                    </div>
                    <div className="text-slate-600">
                      IP : <span className="font-mono">{detailItem.ipAddress || "-"}</span>
                    </div>
                  </div>
                </div>

                {/* Tables consultées & Téléchargées */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5 text-indigo-600" />
                      Tables consultées ({detailItem.tablesConsulted.length})
                    </div>
                    {detailItem.tablesConsulted.length === 0 ? (
                      <p className="text-xs text-muted-foreground">Aucune consultation enregistrée.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {detailItem.tablesConsulted.map((t) => (
                          <div
                            key={t.moduleKey}
                            className="flex items-center justify-between gap-2 text-xs bg-slate-50 rounded-md px-2 py-1"
                          >
                            <span className="font-medium text-slate-800 truncate">{t.labelFr}</span>
                            <span className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
                              <strong>{t.count}x</strong> - {formatDateTimeShort(t.lastAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Download className="h-3.5 w-3.5 text-emerald-700" />
                      Tables téléchargées ({detailItem.tablesDownloaded.length})
                    </div>
                    {detailItem.tablesDownloaded.length === 0 ? (
                      <p className="text-xs text-muted-foreground">Aucun téléchargement enregistré.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {detailItem.tablesDownloaded.map((t) => (
                          <div
                            key={t.moduleKey}
                            className="flex items-center justify-between gap-2 text-xs bg-emerald-50/70 rounded-md px-2 py-1"
                          >
                            <span className="font-medium text-emerald-900 truncate">{t.labelFr}</span>
                            <span className="text-[11px] text-emerald-800 whitespace-nowrap shrink-0">
                              <strong>{t.count}x</strong> - {formatDateTimeShort(t.lastAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Journal des dernières activités */}
                <div className="rounded-xl border overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b text-xs font-semibold text-slate-800">
                    Dernières actions horodatées ({detailItem.recentLogs.length})
                  </div>
                  {detailItem.recentLogs.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      Aucune activité enregistrée pour ce contact.
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto divide-y">
                      {detailItem.recentLogs.map((l) => (
                        <div
                          key={l.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                !l.allowed
                                  ? "bg-red-100 text-red-800"
                                  : l.operation === "connect"
                                    ? "bg-blue-100 text-blue-800"
                                    : l.operation === "download"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-slate-100 text-slate-800"
                              }`}
                            >
                              {getOperationLabelFr(l.operation)}
                            </span>
                            <span className="font-medium text-slate-800 truncate">{l.moduleLabel}</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
                            {formatDateTimeShort(l.createdAt)}
                            {l.ipAddress ? ` - ${l.ipAddress}` : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDetailItem(null)}>
                  Fermer
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!sessionToDisconnect} onOpenChange={(o) => !o && setSessionToDisconnect(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-red-600">Déconnecter cette session partenaire</DialogTitle>
            <DialogDescription>
              Confirmez-vous la déconnexion immédiate de <strong>{sessionToDisconnect?.primaryIdentifier}</strong> ({sessionToDisconnect?.appName}) ?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button type="button" variant="outline" onClick={() => setSessionToDisconnect(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revokeSessionMutation.isPending}
              onClick={() => {
                if (!sessionToDisconnect?.activeSessionIdentifier) return;
                revokeSessionMutation.mutate({
                  keyId: sessionToDisconnect.keyId,
                  phone: sessionToDisconnect.activeSessionIdentifier,
                });
                setSessionToDisconnect(null);
              }}
            >
              Déconnecter
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
