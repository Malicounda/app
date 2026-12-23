import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

export type ActionMode = "enabled" | "disabled" | "hidden";
export type TargetType = "ALL" | "ROLE" | "USER";

export interface ExportActionRule {
  id: number;
  domainCode: string;
  pageKey: string;
  targetType: TargetType;
  targetRole?: string | null;
  targetUserId?: number | null;
  exportCsvMode: ActionMode;
  printMode: ActionMode;
  isActive: boolean;
  updatedAt?: string;
  targetUserName?: string | null;
  targetUsername?: string | null;
  targetUserBaseRole?: string | null;
}

interface ActionPoliciesMeResponse {
  isSuperAdmin: boolean;
  userId: number;
  roles: string[];
  rules: ExportActionRule[];
}

export const ACTION_POLICY_PAGES = [
  { key: "ALL", label: "Toutes les pages" },
  { key: "hunters", label: "Chasseurs" },
  { key: "permits", label: "Permis" },
  { key: "permit-requests", label: "Demandes de permis" },
  { key: "taxes", label: "Taxes et Recettes" },
  { key: "amodiataires", label: "Amodiataires et Zones amodiées" },
  { key: "zones", label: "Régions et Zones" },
  { key: "statistics", label: "Statistiques (Nationales / Régionales)" },
  { key: "pilotage", label: "Pilotage KPI (Cadres / Observateurs)" },
  { key: "agents", label: "Gestion des Agents" },
  { key: "affectations", label: "Affectations" },
  { key: "accounts", label: "Comptes Utilisateurs" },
  { key: "history", label: "Historique et Audit" },
  { key: "reboisement", label: "Reboisement / Rapports" },
] as const;

export const ACTION_POLICY_ROLES = [
  { value: "admin", label: "Administrateur de domaine" },
  { value: "agent", label: "Agent Régional (IREF)" },
  { value: "sub-agent", label: "Agent Secteur / Sous-Secteur / Brigade" },
  { value: "cadre", label: "Cadre / Observateur KPI" },
  { value: "hunting-guide", label: "Guide de chasse" },
  { value: "amodiataire", label: "Amodiataire" },
  { value: "hunter", label: "Chasseur" },
] as const;

export const ACTION_MODE_OPTIONS: { value: ActionMode; label: string }[] = [
  { value: "enabled", label: "Visible et activé" },
  { value: "disabled", label: "Désactivé (bloqué)" },
  { value: "hidden", label: "Masqué et désactivé" },
];

export const ACTION_POLICIES_ME_QUERY_KEY = ["/api/domaines/action-policies/me"] as const;

function normalizeDomain(val?: string | null): string {
  const s = String(val || "").trim().toUpperCase();
  if (!s || s === "SYSTEM") return "ALL";
  return s;
}

function getActiveClientDomain(): string {
  try {
    return normalizeDomain(localStorage.getItem("domain"));
  } catch {
    return "ALL";
  }
}

function scoreRuleSpecificity(
  rule: ExportActionRule,
  activeDomain: string,
  pageKey: string,
  userId: number,
  effectiveRoles: Set<string>
): number {
  if (rule.isActive === false) return -1;

  const ruleDomain = normalizeDomain(rule.domainCode);
  if (ruleDomain !== "ALL" && ruleDomain !== activeDomain) return -1;

  const rulePage = String(rule.pageKey || "ALL").trim();
  if (rulePage !== "ALL" && rulePage !== pageKey) return -1;

  let targetScore = 0;
  if (rule.targetType === "USER") {
    if (!rule.targetUserId || Number(rule.targetUserId) !== userId) return -1;
    targetScore = 100;
  } else if (rule.targetType === "ROLE") {
    const r = String(rule.targetRole || "").toLowerCase().trim();
    if (!r || !effectiveRoles.has(r)) return -1;
    targetScore = 50;
  } else {
    targetScore = 10;
  }

  const pageScore = rulePage === pageKey ? 20 : 0;
  const domainScore = ruleDomain !== "ALL" && ruleDomain === activeDomain ? 10 : 0;

  return targetScore + pageScore + domainScore;
}

export function useActionPolicy(pageKey: string, domainOverride?: string) {
  const { user, isAuthenticated } = useAuth();
  const { toast } = useToast();

  const { data } = useQuery<ActionPoliciesMeResponse>({
    queryKey: [...ACTION_POLICIES_ME_QUERY_KEY, user?.id],
    queryFn: async () => {
      try {
        return await apiRequest<ActionPoliciesMeResponse>({
          url: "/api/domaines/action-policies/me",
          method: "GET",
          silent: true,
        });
      } catch {
        return { isSuperAdmin: false, userId: Number(user?.id || 0), roles: [], rules: [] };
      }
    },
    enabled: Boolean(isAuthenticated && user?.id),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  const activeDomain = normalizeDomain(domainOverride || getActiveClientDomain());

  return useMemo(() => {
    const isSuperAdmin = Boolean((user as any)?.isSuperAdmin || data?.isSuperAdmin);
    if (isSuperAdmin) {
      return {
        exportCsvMode: "enabled" as ActionMode,
        printMode: "enabled" as ActionMode,
        canExportCsv: true,
        showExportCsv: true,
        canPrint: true,
        showPrint: true,
        guardExportCsv: (fn: () => void) => fn(),
        guardPrint: (fn: () => void) => fn(),
      };
    }

    const userId = Number(data?.userId || user?.id || 0);
    const effectiveRoles = new Set<string>(
      (data?.roles || []).map((r) => String(r).toLowerCase().trim())
    );
    if (user?.role) effectiveRoles.add(String(user.role).toLowerCase().trim());
    if ((user as any)?.territorialScope || ((user as any)?.pilotageDomains?.length ?? 0) > 0) {
      effectiveRoles.add("cadre");
    }

    const rules = Array.isArray(data?.rules) ? data!.rules : [];
    let bestRule: ExportActionRule | null = null;
    let bestScore = -1;

    for (const rule of rules) {
      const score = scoreRuleSpecificity(rule, activeDomain, pageKey, userId, effectiveRoles);
      if (score > bestScore) {
        bestScore = score;
        bestRule = rule;
      }
    }

    const exportCsvMode: ActionMode = bestRule?.exportCsvMode || "enabled";
    const printMode: ActionMode = bestRule?.printMode || "enabled";

    const canExportCsv = exportCsvMode === "enabled";
    const showExportCsv = exportCsvMode !== "hidden";
    const canPrint = printMode === "enabled";
    const showPrint = printMode !== "hidden";

    const guardExportCsv = (fn: () => void) => {
      if (!canExportCsv) {
        toast({
          title: "Action désactivée",
          description: "L'export CSV / Excel est désactivé par l'administrateur.",
          variant: "destructive",
        });
        return;
      }
      fn();
    };

    const guardPrint = (fn: () => void) => {
      if (!canPrint) {
        toast({
          title: "Action désactivée",
          description: "L'impression est désactivée par l'administrateur.",
          variant: "destructive",
        });
        return;
      }
      fn();
    };

    return {
      exportCsvMode,
      printMode,
      canExportCsv,
      showExportCsv,
      canPrint,
      showPrint,
      guardExportCsv,
      guardPrint,
    };
  }, [user, data, activeDomain, pageKey, toast]);
}
