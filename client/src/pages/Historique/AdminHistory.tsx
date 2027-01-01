import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DatePickerInput } from "@/components/ui/date-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiRequest } from "@/lib/queryClient";
import { exportMultiSheetExcel } from "@/lib/excelWorkbook";
import { Hunter } from "@/types/hunters";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertCircle, AlertTriangle, Banknote, Clock, Download, Edit, Eye, Filter, PenTool, Scale, Search, Send, ShieldAlert, ShieldCheck, Trash, Upload, UserIcon } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import SecurityEventsJournal from "./SecurityEventsJournal";
import { toast } from "sonner";

interface HistoryEvent {
  id: number;
  operation: string;
  entityType: string;
  entityId: number;
  details: string;
  userId: number | null;
  createdAt: string;
  actorName?: string | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  actorServiceLocation?: string | null;
  actorRoleLabel?: string | null;
  actorRegion?: string | null;
  actorDepartement?: string | null;
  actorArrondissement?: string | null;
  targetName?: string | null;
  actorMatricule?: string | null;
}

interface UserShort {
  id: number;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

function normalizeSearchText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/* ── Infractions Journal ─────────────────────────────────────────────── */
function InfractionsJournal() {
  const { data: infractions, isLoading } = useQuery<any[]>({
    queryKey: ["/api/infractions/infractions"],
    queryFn: () => apiRequest({ url: "/api/infractions/infractions", method: "GET" }),
  });

  const [searchInfraction, setSearchInfraction] = useState("");
  const deferredSearch = useDeferredValue(searchInfraction);

  const filtered = useMemo(() => {
    if (!infractions) return [];
    if (!deferredSearch) return infractions;
    const q = normalizeSearchText(deferredSearch);
    return infractions.filter((inf: any) => {
      const contrevenants = (inf.contrevenants || []) as any[];
      const contStr = contrevenants.map((c: any) => `${c.nom || ""} ${c.prenom || ""} ${c.numero_piece || ""}`).join(" ");
      const nature = inf.item_nature || inf.code || "";
      const agent = `${inf.agent_nom || ""} ${inf.agent_prenom || ""}`;
      const lieu = `${inf.region || ""} ${inf.departement || ""} ${inf.commune || ""}`;
      const quittance = inf.numero_quittance || "";
      return normalizeSearchText(`${contStr} ${nature} ${agent} ${lieu} ${quittance}`).includes(q);
    });
  }, [infractions, deferredSearch]);

  const infractionsWindow = useVirtualTableWindow(filtered, {
    rowHeight: 48,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: deferredSearch,
  });

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      <div className="shrink-0 flex items-center justify-between gap-3">
        <Input
          placeholder="Rechercher (contrevenant, nature, agent, lieu...)"
          value={searchInfraction}
          onChange={(e) => setSearchInfraction(e.target.value)}
          className="max-w-sm"
        />
        <div className="text-xs text-gray-600">
          Total : <strong className="text-slate-900">{filtered.length}</strong> infraction(s)
        </div>
      </div>

      <div
        ref={infractionsWindow.scrollRef}
        onScroll={infractionsWindow.onScroll}
        className="scodi-table-scroll border rounded-md"
      >
        <table className="w-full min-w-[1060px] table-fixed text-sm">
          <colgroup>
            <col className="w-[115px]" />
            <col className="w-[160px]" />
            <col className="w-[140px]" />
            <col className="w-[115px]" />
            <col className="w-[115px]" />
            <col className="w-[180px]" />
            <col className="w-[145px]" />
            <col className="w-[140px]" />
          </colgroup>
          <thead className="bg-gray-50 text-gray-700 sticky top-0 z-10 shadow-[0_1px_0_0_rgba(229,231,235,1)]">
            <tr>
              <th className="py-3 px-4 text-left font-medium truncate">Date</th>
              <th className="py-3 px-4 text-left font-medium truncate">Contrevenant</th>
              <th className="py-3 px-4 text-left font-medium truncate">Pièce d&apos;identité</th>
              <th className="py-3 px-4 text-left font-medium truncate">Montant</th>
              <th className="py-3 px-4 text-left font-medium truncate">N° Quittance</th>
              <th className="py-3 px-4 text-left font-medium truncate">Nature infraction</th>
              <th className="py-3 px-4 text-left font-medium truncate">Agent verbalisateur</th>
              <th className="py-3 px-4 text-left font-medium truncate">Lieu</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {isLoading ? (
              <tr><td colSpan={8} className="py-8 text-center text-gray-500">Chargement des infractions…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={8} className="py-8 text-center text-gray-500">Aucune infraction trouvée</td></tr>
            ) : (
              <>
              {infractionsWindow.topSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={8} className="p-0 border-0" style={{ height: infractionsWindow.topSpacerHeight }} />
                </tr>
              )}
              {infractionsWindow.visibleItems.map((inf: any) => {
                const contrevenants = (inf.contrevenants || []) as any[];
                const contNames = contrevenants.map((c: any) => `${c.nom || "-"} ${c.prenom || ""}`.trim()).join(", ") || "-";
                const contPiece = contrevenants.map((c: any) => `${c.type_piece || ""} ${c.numero_piece || ""}`.trim()).join(", ") || "-";
                const lieu = [inf.region, inf.departement, inf.commune].filter(Boolean).join(" / ") || "-";
                const dateInf = inf.date_infraction ? format(new Date(inf.date_infraction), "dd/MM/yyyy", { locale: fr }) : "-";
                const montant = inf.montant_chiffre ? Number(inf.montant_chiffre).toLocaleString("fr-FR") + " FCFA" : "-";
                const agentVerb =
                  [inf.agent_prenom, inf.agent_nom].filter(Boolean).join(" ").trim() ||
                  [inf.created_by_prenom, inf.created_by_nom].filter(Boolean).join(" ").trim() ||
                  "-";
                const nature = inf.item_nature || inf.code || "-";
                return (
                  <tr key={inf.id} className="h-[48px] hover:bg-gray-50">
                    <td className="py-2 px-4 whitespace-nowrap tabular-nums">
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-4 w-4 text-gray-500 shrink-0" />
                        <span>{dateInf}</span>
                      </div>
                    </td>
                    <td className="py-2 px-4 truncate" title={contNames}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <UserIcon className="h-4 w-4 text-gray-500 shrink-0" />
                        <span className="truncate">{contNames}</span>
                      </div>
                    </td>
                    <td className="py-2 px-4 text-gray-700 truncate" title={contPiece}>{contPiece}</td>
                    <td className="py-2 px-4 font-semibold text-gray-800 whitespace-nowrap tabular-nums">{montant}</td>
                    <td className="py-2 px-4 text-gray-700 truncate">{inf.numero_quittance || "-"}</td>
                    <td className="py-2 px-4 truncate" title={nature}>
                      <Badge className="bg-red-100 text-red-800 max-w-full truncate">{nature}</Badge>
                    </td>
                    <td className="py-2 px-4 truncate" title={agentVerb}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Scale className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span className="truncate">{agentVerb}</span>
                      </div>
                    </td>
                    <td className="py-2 px-4 text-gray-700 truncate" title={lieu}>{lieu}</td>
                  </tr>
                );
              })}
              {infractionsWindow.bottomSpacerHeight > 0 && (
                <tr aria-hidden="true" className="border-0">
                  <td colSpan={8} className="p-0 border-0" style={{ height: infractionsWindow.bottomSpacerHeight }} />
                </tr>
              )}
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function AdminHistory() {
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("history");
  const ALL_OPERATIONS_VALUE = "__ALL_OPERATIONS__";
  const ALL_ENTITY_TYPES_VALUE = "__ALL_ENTITY_TYPES__";

  const [journalView, setJournalView] = useState<"activity" | "security">("activity");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOperation, setSelectedOperation] = useState<string>("");
  const [selectedEntityType, setSelectedEntityType] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [currentTab, setCurrentTab] = useState("all");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState<"single" | "bulk">("bulk");
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);



  const [historyLimit, setHistoryLimit] = useState(500);

  const {
    data,
    isLoading: isHistoryLoading,
    isFetching: isHistoryFetching,
    isError: isHistoryError,
    refetch: refetchHistory,
  } = useQuery<HistoryEvent[] | { data: HistoryEvent[]; pagination?: { total?: number; totalPages?: number } }>({
    queryKey: ["/api/history", historyLimit],
    queryFn: () =>
      apiRequest({
        url: `/api/history?limit=${historyLimit}`,
        method: "GET",
      }),
    staleTime: 1000 * 60 * 10, // 10 minutes : évite de tout recharger à chaque changement d'onglet/page
    gcTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    placeholderData: (prev) => prev,
  });

  // Badge temps réel des alertes sécurité / surcharge ouvertes
  const { data: secOverviewBadge } = useQuery<{ kpis?: { openHighCritical?: number; totalEvents?: number } }>({
    queryKey: ["/api/superadmin/security-events/overview", "24h"],
    queryFn: () =>
      apiRequest({
        url: "/api/superadmin/security-events/overview?timeframe=24h",
        method: "GET",
      }),
    refetchInterval: 30_000,
    retry: false,
  });
  const openSecurityAlertsCount = secOverviewBadge?.kpis?.openHighCritical ?? 0;

  // Charger les chasseurs (pour résoudre les ID -> Nom/Prénom dans les détails)
  const { data: huntersData = [] } = useQuery<Hunter[]>({
    queryKey: ["/api/hunters/all"],
    enabled: currentTab === 'hunter',
    queryFn: async () => {
      const resp: any = await apiRequest({ url: '/api/hunters/all', method: 'GET' });
      return Array.isArray(resp) ? resp : (resp?.data || []);
    },
    refetchOnWindowFocus: false,
  });
  const systemHistory: HistoryEvent[] = useMemo(
    () =>
      Array.isArray(data)
        ? data
        : data && Array.isArray((data as any).data)
          ? (data as any).data
          : [],
    [data]
  );
  const serverTotalHistory: number =
    !Array.isArray(data) && typeof (data as any)?.pagination?.total === "number"
      ? (data as any).pagination.total
      : systemHistory.length;

  // Helper pour filtrer uniquement les chaînes non vides
  const isNonEmptyString = (val: unknown): val is string =>
    typeof val === "string" && val.trim().length > 0;

  // Opérations uniques (mémorisées)
  const uniqueOperations = useMemo(
    () => Array.from(new Set(systemHistory.map((event) => event.operation).filter(isNonEmptyString))),
    [systemHistory]
  );

  // Types d'entités uniques (mémorisés)
  const uniqueEntityTypes = useMemo(
    () => Array.from(new Set(systemHistory.map((event) => event.entityType).filter(isNonEmptyString))),
    [systemHistory]
  );

  const matchesTab = (event: HistoryEvent, tab: string): boolean => {
    if (tab === "all") return true;
    const et = String(event.entityType || "").toLowerCase();
    const op = String(event.operation || "").toLowerCase();
    const det = String(event.details || "");

    if (tab === "errors") {
      const isErrorOp = ["login", "logout", "session_expired", "login_failed", "error", "activate", "suspend", "suspend_profile", "activate_profile", "validate_dossier", "invalidate_dossier"].includes(op);
      const isSystemType = et === "system" || et === "auth";
      const isErrorDetail = /erreur|error|échec|fail|refusé|invalid|impossible|connexion|déconnexion/i.test(det);
      return isErrorOp || isSystemType || isErrorDetail;
    }
    if (tab === "hunter") {
      return et === "hunter" || et === "permit";
    }
    if (tab === "cites") {
      return et.includes("cites") || /cites|permis\s*cites|dem-cites|sn-\d{4}/i.test(`${et} ${det}`);
    }
    if (tab === "alert") {
      return et === "alert" || op === "alert" || /braconnage|spotrep|feu de brousse|alerte/i.test(det);
    }
    if (tab === "reboisement") {
      return et === "reboisement" || /reboisement|pépinière|plantation|reforestation|cnr/i.test(`${et} ${det}`);
    }
    if (tab === "user") {
      return et === "user";
    }
    if (tab === "agent") {
      return et === "agent" || (et === "user" && ["create", "update", "activate", "suspend", "delete"].includes(op));
    }
    if (tab === "recettes") {
      const isRevenueType = ["tax", "revenue", "payment"].includes(et);
      const isPermitRevenue = et === "permit" && ["create", "renew"].includes(op);
      const isRevenueOp = ["payment", "renew"].includes(op);
      const isRevenueDetail = /revenue|tax|payment|receipt|transaction|taxe|montant|quittance|prix|price/i.test(det);
      return isRevenueType || isPermitRevenue || isRevenueOp || isRevenueDetail;
    }
    if (tab === "domain") {
      return ["domain", "domaine", "settings", "setting", "theme", "config", "role", "affectation"].includes(et) || op.includes("domain");
    }
    return et === tab;
  };

  // Compteurs mémorisés par onglet (mis à jour sans bloquer le rendu)
  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { all: systemHistory.length };
    const keys = ["errors", "hunter", "cites", "alert", "reboisement", "user", "agent", "recettes", "domain"];
    for (const k of keys) counts[k] = 0;
    for (const ev of systemHistory) {
      for (const k of keys) {
        if (matchesTab(ev, k)) counts[k]++;
      }
    }
    return counts;
  }, [systemHistory]);

  // Filtrage et tri mémorisés
  const sortedHistory = useMemo(() => {
    const q = deferredSearchQuery ? normalizeSearchText(deferredSearchQuery) : "";
    return systemHistory
      .filter((event) => {
        if (selectedOperation && selectedOperation !== ALL_OPERATIONS_VALUE && event.operation !== selectedOperation) {
          return false;
        }
        if (selectedEntityType && selectedEntityType !== ALL_ENTITY_TYPES_VALUE && event.entityType !== selectedEntityType) {
          return false;
        }
        if (selectedDate) {
          const eventDate = new Date(event.createdAt).toISOString().split("T")[0];
          if (eventDate !== selectedDate) return false;
        }
        if (q) {
          const searchable = normalizeSearchText([
            event.details,
            event.actorName,
            event.actorUsername,
            event.actorRegion,
            event.actorDepartement,
            event.operation,
            event.entityType,
          ].filter(Boolean).join(" "));
          if (!searchable.includes(q)) return false;
        }
        return matchesTab(event, currentTab);
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [systemHistory, selectedOperation, selectedEntityType, selectedDate, deferredSearchQuery, currentTab]);
  const filteredHistory = sortedHistory;
  const historyWindow = useVirtualTableWindow(sortedHistory, {
    rowHeight: 58,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${deferredSearchQuery}|${selectedOperation}|${selectedEntityType}|${selectedDate}|${currentTab}`,
  });

  // Sélectionner/désélectionner un événement
  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelectedOnPage = sortedHistory.length > 0 && sortedHistory.every((e) => selectedIds.has(e.id));

  const selectAllVisible = () => {
    const allSelected = sortedHistory.length > 0 && sortedHistory.every((e) => selectedIds.has(e.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        sortedHistory.forEach((e) => next.delete(e.id));
      } else {
        sortedHistory.forEach((e) => next.add(e.id));
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const requestDeleteById = (id: number) => {
    setConfirmMode("single");
    setPendingDeleteId(id);
    setIsConfirmOpen(true);
  };

  const requestDeleteSelected = () => {
    if (selectedIds.size === 0) return;
    setConfirmMode("bulk");
    setPendingDeleteId(null);
    setIsConfirmOpen(true);
  };

  const confirmDeletion = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      if (confirmMode === "single") {
        if (!pendingDeleteId) return;
        await apiRequest({ url: `/api/history/${pendingDeleteId}`, method: 'DELETE' });
      } else {
        const ids = Array.from(selectedIds);
        await apiRequest({ url: '/api/history/bulk-delete', method: 'POST', data: { ids } });
      }
      await refetchHistory();
      clearSelection();
    } catch (err) {
      console.error('Delete failed', err);
      toast.error("Suppression impossible. Veuillez réessayer.");
    } finally {
      setIsDeleting(false);
      setIsConfirmOpen(false);
      setPendingDeleteId(null);
    }
  };

  // Charger la liste des utilisateurs pour afficher les noms
  const { data: usersData = [] } = useQuery<UserShort[]>({
    queryKey: ['/api/users', { limit: 1000 }],
    queryFn: async () => {
      try {
        const resp: any = await apiRequest({ url: '/api/users?limit=1000', method: 'GET' });
        if (Array.isArray(resp)) return resp;
        if (resp && Array.isArray(resp.data)) return resp.data;
      } catch (err) {
        console.warn('[AdminHistory] failed to load users list', err);
      }
      return [];
    },
    refetchOnWindowFocus: false,
  });

  // Map rapide id -> display name (sans exposer d'ID de table)
  const usersMap = new Map<number, string>();
  (usersData || []).forEach((u) => {
    const name = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    if (name) {
      usersMap.set(u.id, name);
    } else if (u.username) {
      usersMap.set(u.id, String(u.username));
    }
  });

  const huntersMap = new Map<number, string>();
  (huntersData || []).forEach((h) => {
    const name = [h.firstName, h.lastName].filter(Boolean).join(' ').trim();
    if (name) huntersMap.set(h.id, name);
  });

  const formatDetails = (ev: HistoryEvent) => {
    const raw = String(ev.details || '');
    if (!raw) return raw;

    const targetFallback = ev.targetName?.trim();

    // Remplacer "utilisateur ID 123" ou "utilisateur ID: 123" par "utilisateur Nom Prénom" sans exposer l'ID
    const withUsers = raw.replace(/(utilisateur\s+)(?:ID\s*:?\s*)(\d+)/gi, (_m, p1: string, idStr: string) => {
      const id = Number(idStr);
      const name = usersMap.get(id) || targetFallback;
      return name ? `${p1}${name}` : p1.trim();
    });

    // Remplacer "chasseur ... ID 123" par "chasseur ... Nom Prénom" sans exposer l'ID
    const withHunters = withUsers.replace(/(chasseur[^\d]{0,30})(?:ID\s*:?\s*)(\d+)/gi, (_m, p1: string, idStr: string) => {
      const id = Number(idStr);
      const name = huntersMap.get(id) || targetFallback;
      return name ? `${p1}${name}` : p1.trim();
    });

    // Cas "Chasseur supprimé: ID 97" / "Utilisateur supprimé: ID 172"
    const withDeletedLabel = withHunters
      .replace(/(Utilisateur\s+supprim[ée]\s*:\s*)(?:ID\s*:?\s*)(\d+)/gi, (_m, p1: string, idStr: string) => {
        const id = Number(idStr);
        const name = usersMap.get(id) || targetFallback;
        return name ? `${p1}${name}` : `${p1}compte supprimé`;
      })
      .replace(/(Chasseur\s+supprim[ée]\s*:\s*)(?:ID\s*:?\s*)(\d+)/gi, (_m, p1: string, idStr: string) => {
        const id = Number(idStr);
        const name = huntersMap.get(id) || targetFallback;
        return name ? `${p1}${name}` : `${p1}dossier supprimé`;
      });

    // Nettoyer tout résidu "(ID: 123)" ou "ID: 123"
    return withDeletedLabel
      .replace(/\s*\(?\s*\bID\s*:\s*\d+\s*\)?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const extractActor = (ev: HistoryEvent) => {
    if (ev.actorName && ev.actorName.trim()) {
      return ev.actorName.trim();
    }
    if (ev.actorUsername) return ev.actorUsername;
    if (ev.userId && usersMap.has(ev.userId)) return usersMap.get(ev.userId);
    // tenter d'extraire depuis details JSON ou texte "Utilisateur: xxx"
    try {
      const parsed = JSON.parse(ev.details);
      if (parsed && parsed.actorName) return parsed.actorName;
    } catch {
      const match = String(ev.details || '').match(/Utilisateur\s*:\s*([^\s\u2014-]+)/i);
      if (match?.[1] && match[1].toLowerCase() !== 'inconnu') return match[1];
    }
    return 'Système';
  };

  const extractActorMeta = (ev: HistoryEvent) => {
    const roleMap: Record<string, string> = {
      admin: 'Administrateur',
      agent: ev.actorServiceLocation || 'Agent Régional (IREF)',
      'sub-agent': ev.actorServiceLocation || 'Agent Secteur',
      'hunting-guide': 'Guide de chasse',
      hunter: 'Chasseur',
    };
    const roleLabel = ev.actorRoleLabel?.trim() || (ev.actorRole ? roleMap[ev.actorRole.toLowerCase()] : '') || '';
    const zone = Array.from(new Set([ev.actorRegion, ev.actorDepartement, ev.actorArrondissement].filter(Boolean))).join(' • ');
    return [roleLabel, zone].filter(Boolean).join(' • ');
  };

  // Safe JSON parse for details
  const parseDetailsJSON = (ev: HistoryEvent): any | null => {
    if (!ev.details) return null;
    try {
      return JSON.parse(ev.details);
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return null;
     }
  };

  // Extraire les informations pertinentes pour les revenus / taxes
  const parseRevenueInfo = (ev: HistoryEvent) => {
    const parsed = parseDetailsJSON(ev) || {};
    const amount = parsed.amount ?? parsed.montant ?? parsed.total ?? parsed.value ?? parsed.taxAmount ?? parsed.paidAmount;
    const receiptNumber = parsed.receiptNumber ?? parsed.quittance ?? parsed.numeroQuittance ?? parsed.receipt_no ?? parsed.receiptId ?? parsed.voucher;
    const agentId = parsed.agentId ?? parsed.issuerId ?? parsed.issuedBy ?? null;
    const agentName = parsed.agentName ?? parsed.issuerName ?? parsed.issuedByName ?? parsed.agent ?? (agentId && usersMap.has(agentId) ? usersMap.get(agentId) : undefined);
    const currency = parsed.currency ?? parsed.devise ?? 'XOF';
    const transactionId = parsed.transactionId ?? parsed.txnId ?? parsed.paymentId ?? parsed.id;
    return { amount, receiptNumber, agentId, agentName, currency, transactionId, parsed };
  };

  const formatCurrency = (value: any, currency?: string) => {
    if (value == null || value === '') return null;
    const num = Number(value);
    if (Number.isNaN(num)) return String(value);
    try {
      return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: currency || 'XOF' }).format(num);
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return `${num.toLocaleString('fr-FR') } ${currency || 'XOF'}`;
    }
  };

  // Fonction pour obtenir une couleur de badge en fonction du type d'entité
  const getEntityTypeColor = (entityType: string) => {
    switch (entityType) {
      case "permit":
        return "bg-blue-100 text-blue-800";
      case "user":
        return "bg-purple-100 text-purple-800";
      case "agent":
        return "bg-violet-100 text-violet-800";
      case "hunter":
        return "bg-amber-100 text-amber-800";
      case "system":
        return "bg-gray-100 text-gray-800";
      case "revenue":
        return "bg-green-100 text-green-800";
      case "tax":
        return "bg-emerald-100 text-emerald-800";
      case "payment":
        return "bg-lime-100 text-lime-800";
      case "reboisement":
        return "bg-teal-100 text-teal-800";
      case "auth":
        return "bg-rose-100 text-rose-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  // Fonction pour obtenir une icône en fonction de l'opération
  const getOperationIcon = (operation: string) => {
    switch (operation) {
      case "create":
        return <PenTool className="h-4 w-4 text-green-600" />;
      case "update":
        return <Edit className="h-4 w-4 text-blue-600" />;
      case "delete":
        return <Trash className="h-4 w-4 text-red-600" />;
      case "view":
        return <Eye className="h-4 w-4 text-purple-600" />;
      case "download":
        return <Download className="h-4 w-4 text-indigo-600" />;
      case "upload":
        return <Upload className="h-4 w-4 text-teal-600" />;
      case "send":
        return <Send className="h-4 w-4 text-cyan-600" />;
      case "payment":
        return <Banknote className="h-4 w-4 text-emerald-600" />;
      case "suspend":
        return <ShieldAlert className="h-4 w-4 text-amber-600" />;
      case "login":
        return <UserIcon className="h-4 w-4 text-indigo-600" />;
      case "login_failed":
        return <AlertCircle className="h-4 w-4 text-red-600" />;
      case "error":
        return <AlertCircle className="h-4 w-4 text-red-600" />;
      case "activate":
        return <ShieldAlert className="h-4 w-4 text-green-600" />;
      default:
        return <AlertTriangle className="h-4 w-4 text-gray-600" />;
    }
  };

  // Fonction pour formater le nom de l'opération
  const getOperationName = (operation: string) => {
    switch (operation) {
      case "create":
        return "Création";
      case "update":
        return "Donnée";
      case "delete":
        return "Suppression";
      case "view":
        return "Consultation";
      case "download":
        return "Téléchargement";
      case "upload":
        return "Importation";
      case "send":
        return "Envoi";
      case "payment":
        return "Paiement";
      case "suspend":
        return "Suspension";
      case "login":
        return "Connexion";
      case "logout":
        return "Déconnexion";
      case "session_expired":
        return "Session expirée";
      case "login_failed":
        return "Échec de connexion";
      case "validate_dossier":
        return "Validation dossier";
      case "invalidate_dossier":
        return "Invalidation pièce(s)";
      case "error":
        return "Erreur";
      case "activate":
        return "Activation";
      case "activate_profile":
        return "Activation profil";
      case "suspend_profile":
        return "Suspension profil";
      case "reactivate":
        return "Réactivation";
      case "renew":
        return "Renouvellement";
      case "create_hunter":
        return "Création chasseur";
      case "complete_hunter_profile":
        return "Complétion profil";
      case "delete_all":
        return "Suppression groupée";
      case "batch_delete":
        return "Suppression par lot";
      default:
        return operation;
    }
  };

  // Fonction pour formater le nom du type d'entité
  const getEntityTypeName = (entityType: string) => {
    switch (entityType) {
      case "permit":
        return "Permis";
      case "user":
        return "Utilisateur";
      case "agent":
        return "Agent";
      case "hunter":
        return "Chasseur";
      case "system":
        return "Système";
      case "revenue":
        return "Revenu";
      case "tax":
        return "Taxe";
      case "payment":
        return "Paiement";
      case "reboisement":
        return "Reboisement";
      case "auth":
        return "Authentification";
      default:
        return entityType;
    }
  };

  const handleExportSystemWorkbook = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    const toRows = (list: HistoryEvent[]) =>
      list.map((ev) => [
        ev.createdAt ? format(new Date(ev.createdAt), "dd/MM/yyyy HH:mm", { locale: fr }) : "-",
        getOperationName(ev.operation),
        getEntityTypeName(ev.entityType),
        extractActor(ev) || "Système",
        formatDetails(ev) || "",
      ]);

    const headers = ["Date", "Opération", "Module / Type", "Acteur", "Détails"];
    const authEvents = systemHistory.filter(
      (e) => e.entityType === "auth" || ["login", "logout", "session_expired", "login_failed"].includes(e.operation)
    );
    const hunterEvents = systemHistory.filter((e) => e.entityType === "hunter" || e.entityType === "permit");
    const revenueEvents = systemHistory.filter(
      (e) => ["tax", "revenue", "payment"].includes(e.entityType) || (e.entityType === "permit" && ["create", "renew"].includes(e.operation))
    );
    const reboisementEvents = systemHistory.filter(
      (e) => e.entityType === "reboisement" || /reboisement|pépinière|plantation/i.test(`${e.entityType} ${e.details}`)
    );

    exportMultiSheetExcel(
      [
        { name: "Historique Global", headers, rows: toRows(systemHistory) },
        { name: "Connexions et Audit", headers, rows: toRows(authEvents) },
        { name: "Chasseurs et Permis", headers, rows: toRows(hunterEvents) },
        { name: "Recettes", headers, rows: toRows(revenueEvents) },
        { name: "Reboisement", headers, rows: toRows(reboisementEvents) },
      ],
      `historique_systeme_global_${format(new Date(), "yyyy-MM-dd")}.xls`
    );
  };

  return (
    <div className="scodi-table-page">
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 max-w-full overflow-x-auto">
              <button
                type="button"
                onClick={() => setJournalView("activity")}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                  journalView === "activity"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                }`}
              >
                <Clock className="h-4 w-4" />
                Journal d&apos;activités métier
                <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {systemHistory.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setJournalView("security")}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                  journalView === "security"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                }`}
              >
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                Journal Sécurité, Surcharge et Système
                {openSecurityAlertsCount > 0 && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-red-600 text-white font-bold">
                    {openSecurityAlertsCount}
                  </span>
                )}
              </button>
            </div>

            {journalView === "activity" && (
              <h2 className="text-base font-bold text-slate-900 whitespace-nowrap">
                Activités du système
              </h2>
            )}
          </div>

          {journalView === "activity" && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {currentTab !== 'infractions' && (
                <>
                  {serverTotalHistory > systemHistory.length && historyLimit < 2000 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setHistoryLimit((prev) => Math.min(2000, prev + 500))}
                      disabled={isHistoryFetching}
                      className="bg-white whitespace-nowrap shrink-0"
                    >
                      Charger +500
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={selectAllVisible}
                    disabled={sortedHistory.length === 0}
                    className="bg-white whitespace-nowrap shrink-0"
                  >
                    {allSelectedOnPage ? "Tout désélectionner" : "Tout sélectionner"}
                  </Button>
                  {selectedIds.size > 0 && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={requestDeleteSelected}
                      disabled={isDeleting}
                      className="whitespace-nowrap shrink-0"
                    >
                      {isDeleting ? 'Suppression...' : `Supprimer (${selectedIds.size})`}
                    </Button>
                  )}
                </>
              )}
              {showExportCsv && (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canExportCsv}
                  title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                  onClick={handleExportSystemWorkbook}
                  className="gap-2 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  Exporter tout (Classeur)
                </Button>
              )}
            </div>
          )}
        </div>

      {journalView === "security" ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <SecurityEventsJournal canExport={showExportCsv && canExportCsv} />
        </div>
      ) : (
      <Card className="scodi-table-card border border-slate-200/80 shadow-2xs min-w-0">
        <CardContent className="p-3 sm:p-4 flex-1 min-h-0 flex flex-col overflow-hidden min-w-0">
          <AlertDialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
                <AlertDialogDescription>
                  {confirmMode === 'single'
                    ? "Voulez-vous vraiment supprimer cet élément d'historique ?"
                    : `Voulez-vous vraiment supprimer ${selectedIds.size} élément(s) d'historique ?`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeleting}>Annuler</AlertDialogCancel>
                <AlertDialogAction onClick={confirmDeletion} disabled={isDeleting}>
                  {isDeleting ? 'Suppression...' : 'Confirmer'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="flex flex-1 items-center relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher dans l'historique..."
                className="pl-10"
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="w-full sm:w-44">
                <Select
                  value={selectedOperation}
                  onValueChange={setSelectedOperation}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Opération" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_OPERATIONS_VALUE}>Toutes les opérations</SelectItem>
                    {uniqueOperations.map((op) => (
                      <SelectItem key={op} value={op}>
                        {getOperationName(op)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-full sm:w-44">
                <Select
                  value={selectedEntityType}
                  onValueChange={setSelectedEntityType}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Type d'entité" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_ENTITY_TYPES_VALUE}>Tous les types</SelectItem>
                    {uniqueEntityTypes.map((type) => (
  <SelectItem key={type} value={type}>
    {getEntityTypeName(type)}
  </SelectItem>
))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-full sm:w-48">
                <DatePickerInput
                  value={selectedDate}
                  onChange={setSelectedDate}
                  placeholder="JJ/MM/AAAA"
                  showTodayShortcut
                  className="w-full"
                />
              </div>
              {(selectedOperation || selectedEntityType || selectedDate || searchQuery) && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSelectedOperation("");
                    setSelectedEntityType("");
                    setSelectedDate("");
                    setSearchQuery("");
                  }}
                  className="flex items-center gap-1"
                >
                  <Filter className="h-4 w-4" />
                  Réinitialiser
                </Button>
              )}
            </div>
          </div>

          <Tabs
            defaultValue="all"
            value={currentTab}
            onValueChange={setCurrentTab}
            className="shrink-0 mb-3"
          >
            <div className="space-y-2">
              <div className="w-full overflow-x-auto pb-1">
                <TabsList className="inline-flex flex-nowrap w-max min-w-full justify-start h-auto gap-0.5">
                  <TabsTrigger value="all" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Tout ({tabCounts.all ?? 0})</TabsTrigger>
                  <TabsTrigger value="errors" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Connexions et Audit ({tabCounts.errors ?? 0})</TabsTrigger>
                  <TabsTrigger value="hunter" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Chasseurs et Permis ({tabCounts.hunter ?? 0})</TabsTrigger>
                  <TabsTrigger value="cites" className="whitespace-nowrap shrink-0 px-2.5 text-xs">e-CITES ({tabCounts.cites ?? 0})</TabsTrigger>
                  <TabsTrigger value="alert" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Alertes ({tabCounts.alert ?? 0})</TabsTrigger>
                  <TabsTrigger value="reboisement" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Reboisement ({tabCounts.reboisement ?? 0})</TabsTrigger>
                  <TabsTrigger value="user" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Utilisateurs ({tabCounts.user ?? 0})</TabsTrigger>
                  <TabsTrigger value="agent" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Agents ({tabCounts.agent ?? 0})</TabsTrigger>
                  <TabsTrigger value="recettes" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Recettes ({tabCounts.recettes ?? 0})</TabsTrigger>
                  <TabsTrigger value="domain" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Domaines et Config ({tabCounts.domain ?? 0})</TabsTrigger>
                  <TabsTrigger value="infractions" className="whitespace-nowrap shrink-0 px-2.5 text-xs">Infractions</TabsTrigger>
                </TabsList>
              </div>
              {currentTab !== 'infractions' && (
                <div className="flex justify-end text-xs text-gray-600 whitespace-nowrap">
                  Total : <strong className="text-slate-900 ml-1 mr-1">{sortedHistory.length}</strong> événement(s)
                </div>
              )}
            </div>
          </Tabs>

          {currentTab === 'infractions' ? (
            <InfractionsJournal />
          ) : (<>
            <div
              ref={historyWindow.scrollRef}
              onScroll={historyWindow.onScroll}
              className="scodi-table-scroll border rounded-md"
            >
              <table className="w-full min-w-[920px] table-fixed text-sm">
                <colgroup>
                  <col className="w-[44px]" />
                  <col className="w-[155px]" />
                  <col className="w-[165px]" />
                  <col className="w-[115px]" />
                  <col className="w-[165px]" />
                  <col className="w-[240px]" />
                  <col className="w-[68px]" />
                </colgroup>
                <thead className="bg-gray-50 text-gray-700 sticky top-0 z-10 shadow-[0_1px_0_0_rgba(229,231,235,1)]">
                  <tr>
                    <th className="py-3 px-4 text-left font-medium w-12">
                      {/* intentionally empty: no select-all checkbox in header */}
                    </th>
                    <th className="py-3 px-4 text-left font-medium truncate">Date</th>
                    <th className="py-3 px-4 text-left font-medium truncate">Opération</th>
                    <th className="py-3 px-4 text-left font-medium truncate">Type</th>
                    <th className="py-3 px-4 text-left font-medium truncate">Acteur</th>
                    <th className="py-3 px-4 text-left font-medium truncate">Détails</th>
                    <th className="py-3 px-4 text-left font-medium truncate">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {sortedHistory.length > 0 ? (
                    <>
                    {historyWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={7} className="p-0 border-0" style={{ height: historyWindow.topSpacerHeight }} />
                      </tr>
                    )}
                    {historyWindow.visibleItems.map((event) => (
                        <tr key={event.id} className="hover:bg-gray-50">
                          <td className="py-4 px-4 whitespace-nowrap">
                            <input type="checkbox" checked={selectedIds.has(event.id)} onChange={() => toggleSelect(event.id)} />
                          </td>
                          <td className="py-4 px-6 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Clock className="h-4 w-4 text-gray-500" />
                              <span className="text-gray-800">
                                {format(new Date(event.createdAt), "dd/MM/yyyy à HH:mm", {locale: fr})}
                              </span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-1.5">
                              {getOperationIcon(event.operation)}
                              <span>{getOperationName(event.operation)}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <Badge className={getEntityTypeColor(event.entityType)}>
                              {getEntityTypeName(event.entityType)}
                            </Badge>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-1.5">
                                <UserIcon className="h-4 w-4 text-gray-500 shrink-0" />
                                <span className="text-sm font-medium text-gray-800">{extractActor(event)}</span>
                              </div>
                              {extractActorMeta(event) && (
                                <span className="text-xs text-gray-500 ml-5">{extractActorMeta(event)}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            {/* Si c'est un événement de revenu/taxe/paiement, afficher les champs structurés */}
                            {(() => {
                              const isRevenueLike = /revenue|tax|payment|receipt|transaction|taxe/i.test(event.entityType + ' ' + event.operation + ' ' + event.details);
                              if (isRevenueLike) {
                                const info = parseRevenueInfo(event);
                                return (
                                  <div className="space-y-1">
                                    {info.amount != null && (
                                      <div className="text-sm text-gray-800">Montant : <strong>{formatCurrency(info.amount, info.currency)}</strong></div>
                                    )}
                                    {info.receiptNumber && (
                                      <div className="text-sm text-gray-700">Quittance / Réf : <strong>{info.receiptNumber}</strong></div>
                                    )}
                                    {info.transactionId && (
                                      <div className="text-sm text-gray-700">Transaction : <strong>{info.transactionId}</strong></div>
                                    )}
                                    {info.agentName && (
                                      <div className="text-sm text-gray-700">Agent : <strong>{info.agentName}</strong></div>
                                    )}
                                    {/* Si pas assez d'info structurée, afficher details brut */}
                                    {(!info.amount && !info.receiptNumber && !info.agentName && event.details) && (
                                      <div className="text-sm text-gray-600">{event.details}</div>
                                    )}
                                  </div>
                                );
                              }
                              return <div className="text-sm text-gray-600">{formatDetails(event)}</div>;
                            })()}
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-2">
                              <Button size="sm" variant="ghost" onClick={() => requestDeleteById(event.id)}>
                                <Trash className="h-4 w-4 text-red-600" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                    ))}
                    {historyWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td colSpan={7} className="p-0 border-0" style={{ height: historyWindow.bottomSpacerHeight }} />
                      </tr>
                    )}
                    </>
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-gray-500">
                        {isHistoryLoading ? (
                          "Chargement de l'historique..."
                        ) : isHistoryError ? (
                          <div className="space-y-2">
                            <p className="text-red-600 font-medium">Impossible de charger l&apos;historique métier.</p>
                            <Button size="sm" variant="outline" onClick={() => void refetchHistory()}>
                              Réessayer
                            </Button>
                          </div>
                        ) : (
                          "Aucun événement trouvé"
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>)}
        </CardContent>
      </Card>
      )}
      </div>
  );
}
