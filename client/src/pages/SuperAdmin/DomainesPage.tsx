import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
    ACTION_MODE_OPTIONS,
    ACTION_POLICIES_ME_QUERY_KEY,
    ACTION_POLICY_PAGES,
    ACTION_POLICY_ROLES,
    type ActionMode,
    type ExportActionRule,
    type TargetType,
} from "@/hooks/useActionPolicy";
import { apiRequest } from "@/lib/queryClient";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, Globe, Monitor, Printer, RotateCcw, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

type Domaine = {
  id: number;
  nomDomaine: string;
  codeSlug: string;
  description?: string | null;
  couleurTheme?: string | null;
  isActive: boolean;
  isVisible?: boolean;
  allowSelfRegistration?: boolean;
  allowPasswordReset?: boolean;
  allowWeb?: boolean;
  allowDesktop?: boolean;
  allowApk?: boolean;
  createdAt: string;
};

type ResetDataType = {
  value: string;
  label: string;
  tables: { tableName: string; display: string }[];
};

export default function DomainesPage() {
  const qc = useQueryClient();
  const { toast } = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<Domaine[]>({ url: "/api/domaines", method: "GET" }),
  });

  const createDefaultMutation = useMutation({
    mutationFn: async (vars: { nomDomaine: string; codeSlug: string }) => {
      return apiRequest<Domaine>({
        url: "/api/domaines",
        method: "POST",
        data: { nomDomaine: vars.nomDomaine, codeSlug: vars.codeSlug },
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Création impossible", variant: "destructive" });
    },
  });

  const openEdit = (d: Domaine) => {
    setEditing(d);
    setEditNomDomaine(d.nomDomaine || "");
    setEditCodeSlug(d.codeSlug || "");
    setEditSlugTouched(false);
  };

  const domaines = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const [searchNom, setSearchNom] = useState("");

  const filteredDomaines = useMemo(() => {
    const q = searchNom.trim().toLowerCase();
    if (!q) return domaines;
    return domaines.filter((d) => {
      const nom = String(d?.nomDomaine || "").toLowerCase();
      const desc = String(d?.description || "").toLowerCase();
      return nom.includes(q) || desc.includes(q);
    });
  }, [domaines, searchNom]);

  const defaultDomaines = useMemo(
    () => [
      { nomDomaine: 'CHASSE', codeSlug: 'Chasse' },
      { nomDomaine: 'PRODUITS FORESTIERS', codeSlug: 'Produits_forestiers' },
      { nomDomaine: 'REBOISEMENT', codeSlug: 'Reboisement' },
      { nomDomaine: 'ALERTE', codeSlug: 'Alerte' },
    ],
    []
  );

  const missingDefaultDomaines = useMemo(() => {
    const existing = new Set(domaines.map((d) => String(d?.nomDomaine || '').trim().toUpperCase()));
    return defaultDomaines.filter((d) => !existing.has(d.nomDomaine));
  }, [defaultDomaines, domaines]);

  const [nomDomaine, setNomDomaine] = useState("");
  const [codeSlug, setCodeSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);

  const [editing, setEditing] = useState<Domaine | null>(null);
  const [editNomDomaine, setEditNomDomaine] = useState("");
  const [editCodeSlug, setEditCodeSlug] = useState("");
  const [editSlugTouched, setEditSlugTouched] = useState(false);

  const normalizeNom = (value: string) => {
    return value.toUpperCase();
  };

  const toSlug = (value: string) => {
    const base = value
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_");
    if (!base) return base;
    return base.charAt(0).toUpperCase() + base.slice(1);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      return apiRequest<Domaine>({
        url: "/api/domaines",
        method: "POST",
        data: { nomDomaine, codeSlug },
      });
    },
    onSuccess: async () => {
      setNomDomaine("");
      setCodeSlug("");
      setSlugTouched(false);
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      toast({ title: "Domaine créé" });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Création impossible", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (vars: { id: number; nomDomaine: string; codeSlug: string }) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${vars.id}`,
        method: "PUT",
        data: { nomDomaine: vars.nomDomaine, codeSlug: vars.codeSlug },
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      toast({ title: "Domaine modifié" });
      setEditing(null);
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Modification impossible", variant: "destructive" });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: { id: number; isActive: boolean }) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${vars.id}/active/${vars.isActive ? "true" : "false"}`,
        method: "PATCH",
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" });
    },
  });

  const toggleVisibleMutation = useMutation({
    mutationFn: async (vars: { id: number; isVisible: boolean }) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${vars.id}/visible/${vars.isVisible ? "true" : "false"}`,
        method: "PATCH",
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour de l'affichage impossible", variant: "destructive" });
    },
  });

  const toggleRegistrationMutation = useMutation({
    mutationFn: async (vars: { id: number; allowSelfRegistration: boolean }) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${vars.id}/registration/${vars.allowSelfRegistration ? "true" : "false"}`,
        method: "PATCH",
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour de l'auto-inscription impossible", variant: "destructive" });
    },
  });

  const togglePasswordResetMutation = useMutation({
    mutationFn: async (vars: { id: number; allowPasswordReset: boolean }) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${vars.id}/password-reset/${vars.allowPasswordReset ? "true" : "false"}`,
        method: "PATCH",
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour de la réinitialisation impossible", variant: "destructive" });
    },
  });

  const [pendingChannelKey, setPendingChannelKey] = useState<string | null>(null);

  const updateChannelsMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      nomDomaine?: string;
      allowWeb?: boolean;
      allowDesktop?: boolean;
      allowApk?: boolean;
    }) => {
      const { id, nomDomaine: _ignoredName, ...body } = vars;
      return apiRequest<Domaine>({
        url: `/api/domaines/${id}/channels`,
        method: "PATCH",
        data: body,
      });
    },
    onMutate: (vars) => {
      const channel =
        vars.allowWeb !== undefined
          ? "web"
          : vars.allowDesktop !== undefined
            ? "desktop"
            : "apk";
      setPendingChannelKey(`${vars.id}:${channel}`);
    },
    onSuccess: async (updated, vars) => {
      if (updated && typeof updated.id === "number") {
        qc.setQueryData<Domaine[]>(["/api/domaines"], (prev) =>
          Array.isArray(prev) ? prev.map((item) => (item.id === updated.id ? updated : item)) : prev
        );
      }
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      const domaineLabel = updated?.nomDomaine || vars.nomDomaine || "ce domaine";
      const channelDesc =
        vars.allowWeb !== undefined
          ? `Accès Web ${vars.allowWeb ? "activé" : "désactivé"}`
          : vars.allowDesktop !== undefined
            ? `Accès Desktop ${vars.allowDesktop ? "activé" : "désactivé"}`
            : `Accès APK ${vars.allowApk ? "activé" : "désactivé"}`;
      toast({
        title: `Canal mis à jour - ${domaineLabel}`,
        description: `${channelDesc} uniquement pour ${domaineLabel}.`,
      });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour des canaux impossible", variant: "destructive" });
    },
    onSettled: () => {
      setPendingChannelKey(null);
    },
  });

  const updateAllChannelsMutation = useMutation({
    mutationFn: async (body: { allowWeb?: boolean; allowDesktop?: boolean; allowApk?: boolean }) => {
      return apiRequest<{ updatedCount: number; domaines: Domaine[] }>({
        url: "/api/domaines/channels/all",
        method: "PATCH",
        data: body,
      });
    },
    onSuccess: async (_res, vars) => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      const label =
        vars.allowWeb !== undefined
          ? `Accès Web ${vars.allowWeb ? "activé" : "masqué (mode maintenance)"}`
          : vars.allowDesktop !== undefined
            ? `Accès Desktop ${vars.allowDesktop ? "activé" : "désactivé"}`
            : `Accès APK ${vars.allowApk ? "activé" : "désactivé"}`;
      toast({ title: "Canaux mis à jour (global)", description: `${label} pour tous les domaines actifs.` });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour globale impossible", variant: "destructive" });
    },
  });

  const activeDomainesList = useMemo(() => domaines.filter((d) => d.isActive), [domaines]);
  const channelCounts = useMemo(() => {
    const total = activeDomainesList.length;
    return {
      total,
      web: activeDomainesList.filter((d) => d.allowWeb !== false).length,
      desktop: activeDomainesList.filter((d) => d.allowDesktop !== false).length,
      apk: activeDomainesList.filter((d) => d.allowApk !== false).length,
    };
  }, [activeDomainesList]);

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      return apiRequest<Domaine>({
        url: `/api/domaines/${id}/hard`,
        method: "DELETE",
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      toast({ title: "Domaine supprimé" });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Suppression impossible", variant: "destructive" });
    },
  });

  // --- Reset Statistiques ---
  const [resetDomaine, setResetDomaine] = useState<string>("");
  const [resetTableName, setResetTableName] = useState<string>("");

  const { data: resetDataTypesRaw } = useQuery({
    queryKey: ["/api/domaines/reset-data-types"],
    queryFn: () => apiRequest<ResetDataType[]>({ url: "/api/domaines/reset-data-types", method: "GET" }),
  });

  const resetDataTypesList = useMemo(
    () => (Array.isArray(resetDataTypesRaw) ? resetDataTypesRaw : []),
    [resetDataTypesRaw]
  );

  const selectedResetDomaine = useMemo(
    () => resetDataTypesList.find((d) => d.value === resetDomaine),
    [resetDataTypesList, resetDomaine]
  );

  const resetStatsMutation = useMutation({
    mutationFn: async (vars: { domaine: string; tableName: string }) => {
      return apiRequest<any>({
        url: "/api/domaines/reset-stats",
        method: "POST",
        data: vars,
      });
    },
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: ["/api/stats"] });
      const deletedInfo = result?.deleted
        ? Object.entries(result.deleted)
            .filter(([, v]) => (v as number) > 0)
            .map(([k, v]) => `${k}: ${v} lignes`)
            .join(", ")
        : "aucune donnée";
      toast({ title: "Données réinitialisées", description: deletedInfo });
      setResetTableName("");
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Réinitialisation impossible", variant: "destructive" });
    },
  });

  // --- Paramétrage granulaire des exports CSV/Excel et Impressions ---
  const [policyDomain, setPolicyDomain] = useState<string>("ALL");
  const [policyPage, setPolicyPage] = useState<string>("ALL");
  const [policyTargetType, setPolicyTargetType] = useState<TargetType>("ALL");
  const [policyTargetRole, setPolicyTargetRole] = useState<string>("agent");
  const [policyTargetUserId, setPolicyTargetUserId] = useState<string>("");
  const [policyUserSearch, setPolicyUserSearch] = useState<string>("");
  const [policyCsvMode, setPolicyCsvMode] = useState<ActionMode>("enabled");
  const [policyPrintMode, setPolicyPrintMode] = useState<ActionMode>("enabled");

  const { data: actionRulesRaw, isLoading: isRulesLoading } = useQuery<ExportActionRule[]>({
    queryKey: ["/api/domaines/action-policies"],
    queryFn: () => apiRequest<ExportActionRule[]>({ url: "/api/domaines/action-policies", method: "GET" }),
  });

  const { data: policyUsersRaw } = useQuery<any[]>({
    queryKey: ["/api/domaines/action-policies/users"],
    queryFn: () => apiRequest<any[]>({ url: "/api/domaines/action-policies/users", method: "GET" }),
    enabled: policyTargetType === "USER",
  });

  const actionRules = useMemo(() => (Array.isArray(actionRulesRaw) ? actionRulesRaw : []), [actionRulesRaw]);

  const filteredPolicyUsers = useMemo(() => {
    const list = Array.isArray(policyUsersRaw) ? policyUsersRaw : [];
    const q = policyUserSearch.trim().toLowerCase();
    if (!q) return list.slice(0, 80);
    return list
      .filter((u) => {
        const hay = `${u.fullName || ""} ${u.username || ""} ${u.role || ""} ${u.roleMetierLabel || ""} ${u.region || ""} ${u.departement || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 80);
  }, [policyUsersRaw, policyUserSearch]);

  const invalidatePolicies = async () => {
    await qc.invalidateQueries({ queryKey: ["/api/domaines/action-policies"] });
    await qc.invalidateQueries({ queryKey: ACTION_POLICIES_ME_QUERY_KEY });
  };

  const savePolicyMutation = useMutation({
    mutationFn: async () => {
      return apiRequest<ExportActionRule>({
        url: "/api/domaines/action-policies",
        method: "POST",
        data: {
          domainCode: policyDomain,
          pageKey: policyPage,
          targetType: policyTargetType,
          targetRole: policyTargetType === "ROLE" ? policyTargetRole : null,
          targetUserId: policyTargetType === "USER" && policyTargetUserId ? Number(policyTargetUserId) : null,
          exportCsvMode: policyCsvMode,
          printMode: policyPrintMode,
          isActive: true,
        },
      });
    },
    onSuccess: async () => {
      await invalidatePolicies();
      toast({ title: "Règle enregistrée", description: "La configuration des boutons a été mise à jour." });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Enregistrement impossible", variant: "destructive" });
    },
  });

  const patchPolicyMutation = useMutation({
    mutationFn: async (vars: { id: number; exportCsvMode?: ActionMode; printMode?: ActionMode; isActive?: boolean }) => {
      return apiRequest<ExportActionRule>({
        url: `/api/domaines/action-policies/${vars.id}`,
        method: "PATCH",
        data: {
          exportCsvMode: vars.exportCsvMode,
          printMode: vars.printMode,
          isActive: vars.isActive,
        },
      });
    },
    onSuccess: async () => {
      await invalidatePolicies();
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" });
    },
  });

  const deletePolicyMutation = useMutation({
    mutationFn: async (ruleId: number) => {
      return apiRequest({ url: `/api/domaines/action-policies/${ruleId}`, method: "DELETE" });
    },
    onSuccess: async () => {
      await invalidatePolicies();
      toast({ title: "Règle supprimée" });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Suppression impossible", variant: "destructive" });
    },
  });

  const getPageLabel = (key: string) =>
    ACTION_POLICY_PAGES.find((p) => p.key === key)?.label || key;

  const getRoleLabel = (role?: string | null) =>
    ACTION_POLICY_ROLES.find((r) => r.value === role)?.label || role || "-";

  return (
    <div className="space-y-4 w-full min-w-0 max-w-7xl mx-auto py-3 sm:py-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold">Contrôle des Domaines</h2>
          <div className="text-sm opacity-75">Administration centrale - Domaines</div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Colonne gauche : Gestion des domaines (empilé verticalement) */}
          <div className="space-y-4 min-w-0">
            {missingDefaultDomaines.length > 0 && (
              <Card className="min-w-0 overflow-hidden">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle>Domaines par défaut manquants</CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="flex flex-wrap gap-2">
                    {missingDefaultDomaines.map((d) => (
                      <Button
                        key={d.nomDomaine}
                        variant="outline"
                        onClick={() => createDefaultMutation.mutate(d)}
                        disabled={createDefaultMutation.isPending}
                      >
                        Ajouter {d.nomDomaine}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <CardTitle>Liste des domaines ({filteredDomaines.length})</CardTitle>
                  <div className="w-full md:max-w-sm">
                    <Input
                      placeholder="Rechercher par nom ou description"
                      value={searchNom}
                      onChange={(e) => setSearchNom(e.target.value)}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 min-w-0 space-y-4">
                {/* Barre d'actions groupées sur tous les domaines actifs (les boutons du tableau ci-dessous restent indépendants par domaine) */}
                {activeDomainesList.length > 0 && (
                  <div className="rounded-lg border bg-slate-50/80 p-3 flex flex-col gap-2.5 min-w-0 max-w-full">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                          Actions groupées des canaux ({channelCounts.total} domaines actifs)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Chaque ligne du tableau se règle indépendamment. Le Super-Admin garde toujours le Web (<kbd className="rounded border bg-white px-1 py-0.5 font-mono text-[10px]">Ctrl+Shift+G</kbd>).
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {([
                          {
                            key: "web" as const,
                            label: "Web",
                            count: channelCounts.web,
                            icon: <Globe className="h-3.5 w-3.5 text-emerald-700 shrink-0" />,
                            onEnable: () => updateAllChannelsMutation.mutate({ allowWeb: true }),
                            onDisable: () => updateAllChannelsMutation.mutate({ allowWeb: false }),
                          },
                          {
                            key: "desktop" as const,
                            label: "Desktop",
                            count: channelCounts.desktop,
                            icon: <Monitor className="h-3.5 w-3.5 text-blue-700 shrink-0" />,
                            onEnable: () => updateAllChannelsMutation.mutate({ allowDesktop: true }),
                            onDisable: () => updateAllChannelsMutation.mutate({ allowDesktop: false }),
                          },
                          {
                            key: "apk" as const,
                            label: "APK",
                            count: channelCounts.apk,
                            icon: <Smartphone className="h-3.5 w-3.5 text-violet-700 shrink-0" />,
                            onEnable: () => updateAllChannelsMutation.mutate({ allowApk: true }),
                            onDisable: () => updateAllChannelsMutation.mutate({ allowApk: false }),
                          },
                        ]).map((ch) => (
                          <div
                            key={ch.key}
                            className="inline-flex items-center gap-1.5 rounded-md border bg-white px-2 py-1 text-xs shadow-xs"
                          >
                            {ch.icon}
                            <span className="font-medium text-slate-700 whitespace-nowrap">{ch.label}</span>
                            <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-semibold shrink-0">
                              {ch.count}/{channelCounts.total}
                            </Badge>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={updateAllChannelsMutation.isPending || ch.count === channelCounts.total}
                              onClick={ch.onEnable}
                              className="h-6 px-1.5 text-[10px] whitespace-nowrap shrink-0 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            >
                              Tout ON
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={updateAllChannelsMutation.isPending || ch.count === 0}
                              onClick={ch.onDisable}
                              className="h-6 px-1.5 text-[10px] whitespace-nowrap shrink-0 border-red-200 text-red-700 hover:bg-red-50"
                            >
                              Tout OFF
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {isLoading ? (
                  <div className="py-6">Chargement...</div>
                ) : (
                  <div className="w-full overflow-x-auto rounded-md border">
                    <Table className="min-w-[1040px]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Nom du Domaine</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead className="w-[155px]">Statut</TableHead>
                          <TableHead className="w-[165px]">Affichage</TableHead>
                          <TableHead className="w-[180px]">Auto-inscription</TableHead>
                          <TableHead className="w-[190px]">Mot de passe oublié</TableHead>
                          <TableHead className="w-[230px]">Canaux autorisés</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredDomaines.map((d) => {
                          const effectivelyVisible = d.isActive && d.isVisible !== false;
                          const effectivelyAllowsRegistration = d.isActive && d.allowSelfRegistration !== false;
                          const effectivelyAllowsPasswordReset = d.isActive && d.allowPasswordReset !== false;
                          const allowsWeb = d.isActive && d.allowWeb !== false;
                          const allowsDesktop = d.isActive && d.allowDesktop !== false;
                          const allowsApk = d.isActive && d.allowApk !== false;
                          return (
                          <TableRow key={d.id}>
                            <TableCell>{d.nomDomaine}</TableCell>
                            <TableCell>{d.description || "-"}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={d.isActive ? "secondary" : "outline"}
                                  className={d.isActive ? "bg-green-100 text-green-800 border-green-200" : "bg-red-50 text-red-700 border-red-200"}
                                >
                                  {d.isActive ? "Actif" : "Inactif"}
                                </Badge>
                                <Switch
                                  checked={d.isActive}
                                  disabled={toggleMutation.isPending}
                                  onCheckedChange={(checked) => toggleMutation.mutate({ id: d.id, isActive: checked })}
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={effectivelyVisible ? "secondary" : "outline"}
                                  className={
                                    effectivelyVisible
                                      ? "bg-blue-50 text-blue-700 border-blue-200"
                                      : "bg-slate-100 text-slate-600 border-slate-200"
                                  }
                                >
                                  {effectivelyVisible ? "Visible" : "Masqué"}
                                </Badge>
                                <Switch
                                  checked={effectivelyVisible}
                                  disabled={!d.isActive || toggleVisibleMutation.isPending}
                                  title={
                                    !d.isActive
                                      ? "Activez d'abord le statut du domaine pour le rendre visible à la connexion"
                                      : "Afficher ou masquer ce domaine sur l'écran de connexion"
                                  }
                                  onCheckedChange={(checked) =>
                                    toggleVisibleMutation.mutate({ id: d.id, isVisible: checked })
                                  }
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={effectivelyAllowsRegistration ? "secondary" : "outline"}
                                  className={
                                    effectivelyAllowsRegistration
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      : "bg-amber-50 text-amber-700 border-amber-200"
                                  }
                                >
                                  {effectivelyAllowsRegistration ? "Autorisée" : "Désactivée"}
                                </Badge>
                                <Switch
                                  checked={effectivelyAllowsRegistration}
                                  disabled={!d.isActive || toggleRegistrationMutation.isPending}
                                  title={
                                    !d.isActive
                                      ? "Activez d'abord le statut du domaine pour gérer l'auto-inscription"
                                      : "Autoriser ou bloquer l'auto-inscription publique pour ce domaine (les agents restent habilités)"
                                  }
                                  onCheckedChange={(checked) =>
                                    toggleRegistrationMutation.mutate({ id: d.id, allowSelfRegistration: checked })
                                  }
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={effectivelyAllowsPasswordReset ? "secondary" : "outline"}
                                  className={
                                    effectivelyAllowsPasswordReset
                                      ? "bg-sky-50 text-sky-700 border-sky-200"
                                      : "bg-slate-100 text-slate-600 border-slate-200"
                                  }
                                >
                                  {effectivelyAllowsPasswordReset ? "Affiché" : "Masqué"}
                                </Badge>
                                <Switch
                                  checked={effectivelyAllowsPasswordReset}
                                  disabled={!d.isActive || togglePasswordResetMutation.isPending}
                                  title={
                                    !d.isActive
                                      ? "Activez d'abord le statut du domaine pour gérer la réinitialisation"
                                      : "Afficher ou masquer « Mot de passe oublié ? » sur la page de connexion de ce domaine"
                                  }
                                  onCheckedChange={(checked) =>
                                    togglePasswordResetMutation.mutate({ id: d.id, allowPasswordReset: checked })
                                  }
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!d.isActive || pendingChannelKey === `${d.id}:web` || updateAllChannelsMutation.isPending}
                                  onClick={() =>
                                    updateChannelsMutation.mutate({
                                      id: d.id,
                                      nomDomaine: d.nomDomaine,
                                      allowWeb: !allowsWeb,
                                    })
                                  }
                                  title={
                                    allowsWeb
                                      ? `Web autorisé pour ${d.nomDomaine} - cliquer pour bloquer uniquement ce domaine`
                                      : `Web bloqué pour ${d.nomDomaine} - cliquer pour réautoriser uniquement ce domaine`
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                                    allowsWeb
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                      : "bg-red-50 text-red-700 border-red-200 line-through hover:bg-red-100"
                                  }`}
                                >
                                  <Globe className="h-3 w-3 shrink-0" />
                                  Web
                                </button>
                                <button
                                  type="button"
                                  disabled={!d.isActive || pendingChannelKey === `${d.id}:desktop` || updateAllChannelsMutation.isPending}
                                  onClick={() =>
                                    updateChannelsMutation.mutate({
                                      id: d.id,
                                      nomDomaine: d.nomDomaine,
                                      allowDesktop: !allowsDesktop,
                                    })
                                  }
                                  title={
                                    allowsDesktop
                                      ? `Desktop autorisé pour ${d.nomDomaine} - cliquer pour bloquer uniquement ce domaine`
                                      : `Desktop bloqué pour ${d.nomDomaine} - cliquer pour réautoriser uniquement ce domaine`
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                                    allowsDesktop
                                      ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
                                      : "bg-red-50 text-red-700 border-red-200 line-through hover:bg-red-100"
                                  }`}
                                >
                                  <Monitor className="h-3 w-3 shrink-0" />
                                  Desktop
                                </button>
                                <button
                                  type="button"
                                  disabled={!d.isActive || pendingChannelKey === `${d.id}:apk` || updateAllChannelsMutation.isPending}
                                  onClick={() =>
                                    updateChannelsMutation.mutate({
                                      id: d.id,
                                      nomDomaine: d.nomDomaine,
                                      allowApk: !allowsApk,
                                    })
                                  }
                                  title={
                                    allowsApk
                                      ? `APK autorisé pour ${d.nomDomaine} - cliquer pour bloquer uniquement ce domaine`
                                      : `APK bloqué pour ${d.nomDomaine} - cliquer pour réautoriser uniquement ce domaine`
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                                    allowsApk
                                      ? "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100"
                                      : "bg-red-50 text-red-700 border-red-200 line-through hover:bg-red-100"
                                  }`}
                                >
                                  <Smartphone className="h-3 w-3 shrink-0" />
                                  APK
                                </button>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex justify-end flex-wrap gap-2">
                                <Button variant="outline" size="sm" onClick={() => openEdit(d)}>
                                  Modifier
                                </Button>

                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button variant="outline" size="sm" disabled={deleteMutation.isPending}>
                                      <Trash2 className="h-4 w-4 text-red-600" />
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
                                      <AlertDialogDescription>
                                        Voulez-vous vraiment supprimer le domaine "{d.nomDomaine}" ?
                                      </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Annuler</AlertDialogCancel>
                                      <AlertDialogAction onClick={() => deleteMutation.mutate(d.id)}>
                                        Supprimer
                                      </AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </div>
                            </TableCell>
                          </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Colonne droite : Créer un domaine puis Reset Statistiques */}
          <div className="space-y-4 min-w-0">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6 pb-3">
                <CardTitle>Créer un domaine</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-3">
                <div className="space-y-1.5 min-w-0">
                  <Label>Nom du domaine</Label>
                  <Input
                    value={nomDomaine}
                    onChange={(e) => {
                      const next = normalizeNom(e.target.value);
                      setNomDomaine(next);
                      setCodeSlug(toSlug(next));
                    }}
                    placeholder="CHASSE"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-muted-foreground">Code slug (automatique)</Label>
                  <Input
                    value={codeSlug}
                    readOnly
                    disabled
                    tabIndex={-1}
                    placeholder="chasse"
                    className="bg-slate-100 text-slate-500 cursor-not-allowed"
                  />
                </div>
                <Button
                  className="w-full"
                  onClick={() => createMutation.mutate()}
                  disabled={createMutation.isPending || !nomDomaine || !codeSlug}
                >
                  Créer
                </Button>
              </CardContent>
            </Card>

            <Card className="min-w-0 overflow-hidden border-red-200 dark:border-red-900">
              <CardHeader className="p-4 sm:p-6 pb-3">
                <CardTitle className="flex items-center gap-2 text-red-700 dark:text-red-400">
                  <RotateCcw className="h-5 w-5" />
                  Reset Statistiques
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  Supprime les données statistiques du domaine choisi. Les comptes agents sont préservés.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Domaine</Label>
                  <Select value={resetDomaine} onValueChange={(val) => { setResetDomaine(val); setResetTableName(""); }}>
                    <SelectTrigger>
                      <SelectValue placeholder="Sélectionner un domaine" />
                    </SelectTrigger>
                    <SelectContent>
                      {resetDataTypesList.map((d) => (
                        <SelectItem key={d.value} value={d.value}>
                          {d.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedResetDomaine && (
                  <div className="space-y-2">
                    <Label>Type de données</Label>
                    <Select value={resetTableName} onValueChange={setResetTableName}>
                      <SelectTrigger>
                        <SelectValue placeholder="Sélectionner une donnée" />
                      </SelectTrigger>
                      <SelectContent>
                        {selectedResetDomaine.tables.map((t) => (
                          <SelectItem key={t.tableName} value={t.tableName}>
                            {t.display}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {resetDomaine && resetTableName && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="destructive"
                        className="w-full"
                        disabled={resetStatsMutation.isPending}
                      >
                        <RotateCcw className="h-4 w-4 mr-2" />
                        Réinitialiser
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Confirmer la réinitialisation</AlertDialogTitle>
                        <AlertDialogDescription>
                          Voulez-vous vraiment supprimer toutes les données de type
                          « {selectedResetDomaine?.tables.find((t) => t.tableName === resetTableName)?.display || resetTableName} »
                          pour le domaine « {selectedResetDomaine?.label || resetDomaine} » ?
                          <br />
                          <strong className="text-red-600">Cette action est irréversible.</strong>
                          <br />
                          Les comptes agents ne seront pas affectés, mais toutes les données statistiques correspondantes seront définitivement supprimées.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Annuler</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 hover:bg-red-700"
                          onClick={() => resetStatsMutation.mutate({ domaine: resetDomaine, tableName: resetTableName })}
                        >
                          Réinitialiser
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}

                {resetStatsMutation.isPending && (
                  <div className="text-sm text-muted-foreground animate-pulse">
                    Réinitialisation en cours...
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Section paramétrage granulaire Export CSV / Imprimer */}
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="p-4 sm:p-6">
            <div className="flex flex-col gap-1">
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0" />
                Contrôle des Exports (CSV / Excel) &amp; Impressions
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Affichez, désactivez ou masquez et désactivez les boutons d&apos;export et d&apos;impression par domaine, par page et par profil ou utilisateur ciblé.
                Les règles les plus précises priment (Utilisateur &gt; Profil &gt; Tous ; Page spécifique &gt; Toutes ; Domaine spécifique &gt; Tous).
              </p>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-6 min-w-0">
            {/* Formulaire d'ajout / mise à jour de règle */}
            <div className="rounded-xl border bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label>Domaine concerné</Label>
                  <Select value={policyDomain} onValueChange={setPolicyDomain}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Tous les domaines</SelectItem>
                      {domaines.map((d) => (
                        <SelectItem key={d.id} value={String(d.nomDomaine || "").toUpperCase()}>
                          {d.nomDomaine}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Page concernée</Label>
                  <Select value={policyPage} onValueChange={setPolicyPage}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_POLICY_PAGES.map((p) => (
                        <SelectItem key={p.key} value={p.key}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Type de cible</Label>
                  <Select
                    value={policyTargetType}
                    onValueChange={(v) => setPolicyTargetType(v as TargetType)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Tous les utilisateurs</SelectItem>
                      <SelectItem value="ROLE">Par profil / rôle</SelectItem>
                      <SelectItem value="USER">Un utilisateur spécifique</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {policyTargetType === "ROLE" && (
                  <div className="space-y-1.5">
                    <Label>Profil / Rôle ciblé</Label>
                    <Select value={policyTargetRole} onValueChange={setPolicyTargetRole}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ACTION_POLICY_ROLES.map((r) => (
                          <SelectItem key={r.value} value={r.value}>
                            {r.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {policyTargetType === "USER" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Utilisateur ciblé</Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        placeholder="Filtrer par nom, identifiant, région..."
                        value={policyUserSearch}
                        onChange={(e) => setPolicyUserSearch(e.target.value)}
                      />
                      <Select value={policyTargetUserId} onValueChange={setPolicyTargetUserId}>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un utilisateur" />
                        </SelectTrigger>
                        <SelectContent>
                          {filteredPolicyUsers.map((u) => {
                            const label = [
                              u.fullName || u.username,
                              u.username ? `(${u.username})` : "",
                              u.roleMetierLabel || u.hunterCategory || u.role,
                            ]
                              .filter(Boolean)
                              .join(" ");
                            return (
                              <SelectItem key={u.id} value={String(u.id)}>
                                {label}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1.5">
                    <FileDown className="h-3.5 w-3.5 text-emerald-600" />
                    Bouton Exporter (CSV / Excel)
                  </Label>
                  <Select value={policyCsvMode} onValueChange={(v) => setPolicyCsvMode(v as ActionMode)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_MODE_OPTIONS.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1.5">
                    <Printer className="h-3.5 w-3.5 text-blue-600" />
                    Bouton Imprimer
                  </Label>
                  <Select value={policyPrintMode} onValueChange={(v) => setPolicyPrintMode(v as ActionMode)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_MODE_OPTIONS.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  onClick={() => savePolicyMutation.mutate()}
                  disabled={
                    savePolicyMutation.isPending ||
                    (policyTargetType === "USER" && !policyTargetUserId)
                  }
                  className="w-full sm:w-auto"
                >
                  {savePolicyMutation.isPending ? "Enregistrement..." : "Enregistrer la règle"}
                </Button>
              </div>
            </div>

            {/* Tableau des règles existantes */}
            {isRulesLoading ? (
              <div className="py-4 text-sm text-muted-foreground">Chargement des règles...</div>
            ) : actionRules.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground rounded-lg border border-dashed">
                Aucune restriction configurée. Par défaut, les boutons Exporter CSV/Excel et Imprimer sont visibles et actifs.
              </div>
            ) : (
              <div className="w-full overflow-x-auto rounded-md border">
                <Table className="min-w-[820px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Domaine</TableHead>
                      <TableHead>Page</TableHead>
                      <TableHead>Cible</TableHead>
                      <TableHead className="w-[210px]">Exporter (CSV / Excel)</TableHead>
                      <TableHead className="w-[210px]">Imprimer</TableHead>
                      <TableHead className="w-[100px]">Active</TableHead>
                      <TableHead className="text-right w-[70px]">Suppr.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {actionRules.map((rule) => {
                      const targetBadge =
                        rule.targetType === "USER"
                          ? `${rule.targetUserName || rule.targetUsername || "Utilisateur"}`
                          : rule.targetType === "ROLE"
                            ? getRoleLabel(rule.targetRole)
                            : "Tous les utilisateurs";

                      return (
                        <TableRow key={rule.id}>
                          <TableCell className="font-medium">
                            {rule.domainCode === "ALL" ? "Tous les domaines" : rule.domainCode}
                          </TableCell>
                          <TableCell>{getPageLabel(rule.pageKey)}</TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-0.5">
                              <span className="font-medium text-sm">{targetBadge}</span>
                              <span className="text-[11px] text-muted-foreground">
                                {rule.targetType === "USER"
                                  ? `Compte précis${rule.targetUsername ? ` (${rule.targetUsername})` : ""}`
                                  : rule.targetType === "ROLE"
                                    ? "Profil / Rôle"
                                    : "Portée globale"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Select
                              value={rule.exportCsvMode}
                              onValueChange={(val) =>
                                patchPolicyMutation.mutate({ id: rule.id, exportCsvMode: val as ActionMode })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {ACTION_MODE_OPTIONS.map((m) => (
                                  <SelectItem key={m.value} value={m.value}>
                                    {m.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Select
                              value={rule.printMode}
                              onValueChange={(val) =>
                                patchPolicyMutation.mutate({ id: rule.id, printMode: val as ActionMode })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {ACTION_MODE_OPTIONS.map((m) => (
                                  <SelectItem key={m.value} value={m.value}>
                                    {m.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={rule.isActive}
                              onCheckedChange={(checked) =>
                                patchPolicyMutation.mutate({ id: rule.id, isActive: checked })
                              }
                            />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={deletePolicyMutation.isPending}
                              onClick={() => deletePolicyMutation.mutate(rule.id)}
                            >
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Modifier un domaine</DialogTitle>
            </DialogHeader>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Nom du domaine</Label>
                <Input
                  value={editNomDomaine}
                  onChange={(e) => {
                    const next = normalizeNom(e.target.value);
                    setEditNomDomaine(next);
                    if (!editSlugTouched) {
                      setEditCodeSlug(toSlug(next));
                    }
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label>Code slug</Label>
                <Input
                  value={editCodeSlug}
                  onChange={(e) => {
                    setEditSlugTouched(true);
                    setEditCodeSlug(toSlug(e.target.value));
                  }}
                />
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setEditing(null)}>
                Annuler
              </Button>
              <Button
                onClick={() => {
                  if (!editing) return;
                  updateMutation.mutate({
                    id: editing.id,
                    nomDomaine: editNomDomaine,
                    codeSlug: editCodeSlug,
                  });
                }}
                disabled={updateMutation.isPending || !editNomDomaine.trim() || !editCodeSlug.trim()}
              >
                Enregistrer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  );
}
