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
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Monitor, MoreVertical, Pencil, RotateCcw, Smartphone, Trash2 } from "lucide-react";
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
  allowSelfRegistrationDesktop?: boolean;
  allowSelfRegistrationApk?: boolean;
  allowPasswordReset?: boolean;
  allowPasswordResetDesktop?: boolean;
  allowPasswordResetApk?: boolean;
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
  const [deleteTarget, setDeleteTarget] = useState<Domaine | null>(null);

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
      { nomDomaine: 'CITES', codeSlug: 'cites' },
    ],
    []
  );

  const missingDefaultDomaines = useMemo(() => {
    const existingNames = new Set(domaines.map((d) => String(d?.nomDomaine || '').trim().toUpperCase()));
    const existingSlugs = new Set(domaines.map((d) => String(d?.codeSlug || '').trim().toLowerCase()));
    return defaultDomaines.filter(
      (d) => !existingNames.has(d.nomDomaine.toUpperCase()) && !existingSlugs.has(d.codeSlug.toLowerCase())
    );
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

  const [pendingFeatureKey, setPendingFeatureKey] = useState<string | null>(null);

  const updateRegistrationChannelsMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      nomDomaine?: string;
      web?: boolean;
      desktop?: boolean;
      apk?: boolean;
    }) => {
      const { id, nomDomaine: _ignoredName, ...body } = vars;
      return apiRequest<Domaine>({
        url: `/api/domaines/${id}/registration-channels`,
        method: "PATCH",
        data: body,
      });
    },
    onMutate: (vars) => {
      const ch = vars.web !== undefined ? "web" : vars.desktop !== undefined ? "desktop" : "apk";
      setPendingFeatureKey(`reg:${vars.id}:${ch}`);
    },
    onSuccess: async (updated, vars) => {
      if (updated && typeof updated.id === "number") {
        qc.setQueryData<Domaine[]>(["/api/domaines"], (prev) =>
          Array.isArray(prev) ? prev.map((item) => (item.id === updated.id ? updated : item)) : prev
        );
      }
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      const chLabel = vars.web !== undefined ? "Web" : vars.desktop !== undefined ? "Desktop" : "APK";
      const val = vars.web ?? vars.desktop ?? vars.apk;
      toast({
        title: `Auto-inscription ${chLabel} - ${updated?.nomDomaine || vars.nomDomaine || ""}`,
        description: `Auto-inscription ${val ? "activée" : "désactivée"} sur ${chLabel}.`,
      });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" });
    },
    onSettled: () => setPendingFeatureKey(null),
  });

  const updatePasswordResetChannelsMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      nomDomaine?: string;
      web?: boolean;
      desktop?: boolean;
      apk?: boolean;
    }) => {
      const { id, nomDomaine: _ignoredName, ...body } = vars;
      return apiRequest<Domaine>({
        url: `/api/domaines/${id}/password-reset-channels`,
        method: "PATCH",
        data: body,
      });
    },
    onMutate: (vars) => {
      const ch = vars.web !== undefined ? "web" : vars.desktop !== undefined ? "desktop" : "apk";
      setPendingFeatureKey(`pwd:${vars.id}:${ch}`);
    },
    onSuccess: async (updated, vars) => {
      if (updated && typeof updated.id === "number") {
        qc.setQueryData<Domaine[]>(["/api/domaines"], (prev) =>
          Array.isArray(prev) ? prev.map((item) => (item.id === updated.id ? updated : item)) : prev
        );
      }
      await qc.invalidateQueries({ queryKey: ["/api/domaines"] });
      await qc.invalidateQueries({ queryKey: ["/api/domaines/public/active"] });
      const chLabel = vars.web !== undefined ? "Web" : vars.desktop !== undefined ? "Desktop" : "APK";
      const val = vars.web ?? vars.desktop ?? vars.apk;
      toast({
        title: `Mot de passe oublié ${chLabel} - ${updated?.nomDomaine || vars.nomDomaine || ""}`,
        description: `Réinitialisation par e-mail ${val ? "affichée" : "masquée"} sur ${chLabel}.`,
      });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible", variant: "destructive" });
    },
    onSettled: () => setPendingFeatureKey(null),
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
                  <>
                  <div className="w-full overflow-x-auto rounded-lg border bg-white">
                    <Table className="w-full">
                      <TableHeader>
                        <TableRow className="bg-slate-50/70">
                          <TableHead className="min-w-[140px]">Domaine</TableHead>
                          <TableHead className="w-[120px]">Statut</TableHead>
                          <TableHead className="min-w-[215px]">Visibilité et Accès</TableHead>
                          <TableHead className="min-w-[195px]">Canaux autorisés</TableHead>
                          <TableHead className="w-[68px] text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredDomaines.map((d) => {
                          const effectivelyVisible = d.isActive && d.isVisible !== false;
                          const regWeb = d.isActive && d.allowSelfRegistration !== false;
                          const regDesktop =
                            d.isActive && (d.allowSelfRegistrationDesktop ?? d.allowSelfRegistration) !== false;
                          const regApk =
                            d.isActive && (d.allowSelfRegistrationApk ?? d.allowSelfRegistration) !== false;
                          const regEnabledCount = [regWeb, regDesktop, regApk].filter(Boolean).length;
                          const effectivelyAllowsRegistration = regEnabledCount > 0;

                          const pwdWeb = d.isActive && d.allowPasswordReset !== false;
                          const pwdDesktop =
                            d.isActive && (d.allowPasswordResetDesktop ?? d.allowPasswordReset) !== false;
                          const pwdApk =
                            d.isActive && (d.allowPasswordResetApk ?? d.allowPasswordReset) !== false;
                          const pwdEnabledCount = [pwdWeb, pwdDesktop, pwdApk].filter(Boolean).length;
                          const effectivelyAllowsPasswordReset = pwdEnabledCount > 0;

                          const allowsWeb = d.isActive && d.allowWeb !== false;
                          const allowsDesktop = d.isActive && d.allowDesktop !== false;
                          const allowsApk = d.isActive && d.allowApk !== false;
                          return (
                            <TableRow key={d.id} className="align-middle hover:bg-slate-50/50">
                              <TableCell className="py-3.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-sm text-slate-900">{d.nomDomaine}</span>
                                  {String(d.codeSlug || "").toLowerCase() === "cites" && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] bg-teal-50 text-teal-800 border-teal-200 whitespace-nowrap"
                                    >
                                      e-CITES
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 font-mono">{d.codeSlug}</div>
                              </TableCell>
                              <TableCell className="py-3.5">
                                <div className="flex items-center gap-2">
                                  <Switch
                                    checked={d.isActive}
                                    disabled={toggleMutation.isPending}
                                    className="data-[state=checked]:bg-emerald-600"
                                    onCheckedChange={(checked) =>
                                      toggleMutation.mutate({ id: d.id, isActive: checked })
                                    }
                                  />
                                  <span
                                    className={`text-xs font-medium whitespace-nowrap ${
                                      d.isActive ? "text-emerald-700" : "text-slate-400"
                                    }`}
                                  >
                                    {d.isActive ? "Actif" : "Inactif"}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell className="py-3">
                                <div className="space-y-2.5">
                                  <div className="flex items-center gap-2">
                                    <Switch
                                      checked={effectivelyVisible}
                                      disabled={!d.isActive || toggleVisibleMutation.isPending}
                                      className="scale-90 origin-left data-[state=checked]:bg-emerald-600"
                                      title={
                                        !d.isActive
                                          ? "Activez d'abord le statut du domaine pour le rendre visible à la connexion"
                                          : "Afficher ou masquer ce domaine sur l'écran de connexion"
                                      }
                                      onCheckedChange={(checked) =>
                                        toggleVisibleMutation.mutate({ id: d.id, isVisible: checked })
                                      }
                                    />
                                    <span className="text-xs text-slate-600 whitespace-nowrap">
                                      Affichage :{" "}
                                      <strong className={effectivelyVisible ? "text-slate-900" : "text-slate-500 font-normal"}>
                                        {effectivelyVisible ? "Visible" : "Masqué"}
                                      </strong>
                                    </span>
                                  </div>

                                  {/* Auto-inscription : interrupteur global + 3 pilules indépendantes Web / Desktop / APK */}
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      <Switch
                                        checked={effectivelyAllowsRegistration}
                                        disabled={!d.isActive || toggleRegistrationMutation.isPending}
                                        className="scale-90 origin-left data-[state=checked]:bg-emerald-600"
                                        title={
                                          !d.isActive
                                            ? "Activez d'abord le statut du domaine pour gérer l'auto-inscription"
                                            : "Activer ou désactiver l'auto-inscription sur tous les appareils (Web, Desktop et APK)"
                                        }
                                        onCheckedChange={(checked) =>
                                          toggleRegistrationMutation.mutate({ id: d.id, allowSelfRegistration: checked })
                                        }
                                      />
                                      <span className="text-xs text-slate-600 whitespace-nowrap">
                                        Auto-inscription :{" "}
                                        <strong
                                          className={
                                            effectivelyAllowsRegistration ? "text-slate-900" : "text-slate-500 font-normal"
                                          }
                                        >
                                          {regEnabledCount === 3
                                            ? "Tous"
                                            : regEnabledCount === 0
                                              ? "Désactivée"
                                              : `${regEnabledCount}/3 canaux`}
                                        </strong>
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1 pl-9">
                                      {([
                                        {
                                          key: "web" as const,
                                          label: "Web",
                                          active: regWeb,
                                          onCls: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100",
                                          icon: <Globe className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                        {
                                          key: "desktop" as const,
                                          label: "Desktop",
                                          active: regDesktop,
                                          onCls: "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100",
                                          icon: <Monitor className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                        {
                                          key: "apk" as const,
                                          label: "APK",
                                          active: regApk,
                                          onCls: "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100",
                                          icon: <Smartphone className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                      ]).map((ch) => (
                                        <button
                                          key={`reg-${ch.key}`}
                                          type="button"
                                          disabled={!d.isActive || pendingFeatureKey === `reg:${d.id}:${ch.key}`}
                                          onClick={() =>
                                            updateRegistrationChannelsMutation.mutate({
                                              id: d.id,
                                              nomDomaine: d.nomDomaine,
                                              [ch.key]: !ch.active,
                                            })
                                          }
                                          title={`Auto-inscription ${ch.label} pour ${d.nomDomaine} : ${ch.active ? "activée" : "désactivée"} - cliquer pour basculer`}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                                            ch.active
                                              ? ch.onCls
                                              : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100 line-through"
                                          }`}
                                        >
                                          {ch.icon}
                                          <span>{ch.label}</span>
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  {/* Mot de passe oublié : interrupteur global + 3 pilules indépendantes Web / Desktop / APK */}
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      <Switch
                                        checked={effectivelyAllowsPasswordReset}
                                        disabled={!d.isActive || togglePasswordResetMutation.isPending}
                                        className="scale-90 origin-left data-[state=checked]:bg-emerald-600"
                                        title={
                                          !d.isActive
                                            ? "Activez d'abord le statut du domaine pour gérer la réinitialisation"
                                            : "Afficher ou masquer « Mot de passe oublié ? » sur tous les appareils (Web, Desktop et APK)"
                                        }
                                        onCheckedChange={(checked) =>
                                          togglePasswordResetMutation.mutate({ id: d.id, allowPasswordReset: checked })
                                        }
                                      />
                                      <span className="text-xs text-slate-600 whitespace-nowrap">
                                        Mot de passe oublié :{" "}
                                        <strong
                                          className={
                                            effectivelyAllowsPasswordReset ? "text-slate-900" : "text-slate-500 font-normal"
                                          }
                                        >
                                          {pwdEnabledCount === 3
                                            ? "Tous"
                                            : pwdEnabledCount === 0
                                              ? "Masqué"
                                              : `${pwdEnabledCount}/3 canaux`}
                                        </strong>
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1 pl-9">
                                      {([
                                        {
                                          key: "web" as const,
                                          label: "Web",
                                          active: pwdWeb,
                                          onCls: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100",
                                          icon: <Globe className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                        {
                                          key: "desktop" as const,
                                          label: "Desktop",
                                          active: pwdDesktop,
                                          onCls: "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100",
                                          icon: <Monitor className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                        {
                                          key: "apk" as const,
                                          label: "APK",
                                          active: pwdApk,
                                          onCls: "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100",
                                          icon: <Smartphone className="h-2.5 w-2.5 shrink-0" />,
                                        },
                                      ]).map((ch) => (
                                        <button
                                          key={`pwd-${ch.key}`}
                                          type="button"
                                          disabled={!d.isActive || pendingFeatureKey === `pwd:${d.id}:${ch.key}`}
                                          onClick={() =>
                                            updatePasswordResetChannelsMutation.mutate({
                                              id: d.id,
                                              nomDomaine: d.nomDomaine,
                                              [ch.key]: !ch.active,
                                            })
                                          }
                                          title={`Mot de passe oublié ${ch.label} pour ${d.nomDomaine} : ${ch.active ? "affiché" : "masqué"} - cliquer pour basculer`}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                                            ch.active
                                              ? ch.onCls
                                              : "bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100 line-through"
                                          }`}
                                        >
                                          {ch.icon}
                                          <span>{ch.label}</span>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="py-3.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={
                                      !d.isActive ||
                                      pendingChannelKey === `${d.id}:web` ||
                                      updateAllChannelsMutation.isPending
                                    }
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
                                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                                      allowsWeb
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                        : "bg-red-50/80 text-red-600 border-red-200 hover:bg-red-100"
                                    }`}
                                  >
                                    <Globe className="h-3 w-3 shrink-0" />
                                    Web
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      !d.isActive ||
                                      pendingChannelKey === `${d.id}:desktop` ||
                                      updateAllChannelsMutation.isPending
                                    }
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
                                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                                      allowsDesktop
                                        ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
                                        : "bg-red-50/80 text-red-600 border-red-200 hover:bg-red-100"
                                    }`}
                                  >
                                    <Monitor className="h-3 w-3 shrink-0" />
                                    Desktop
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      !d.isActive ||
                                      pendingChannelKey === `${d.id}:apk` ||
                                      updateAllChannelsMutation.isPending
                                    }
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
                                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                                      allowsApk
                                        ? "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100"
                                        : "bg-red-50/80 text-red-600 border-red-200 hover:bg-red-100"
                                    }`}
                                  >
                                    <Smartphone className="h-3 w-3 shrink-0" />
                                    APK
                                  </button>
                                </div>
                              </TableCell>
                              <TableCell className="py-3.5 text-right">
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon"
                                      className="h-8 w-8 rounded-lg"
                                      aria-label={`Actions pour ${d.nomDomaine}`}
                                    >
                                      <MoreVertical className="h-4 w-4 text-slate-600" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" className="w-40">
                                    <DropdownMenuItem onClick={() => openEdit(d)} className="cursor-pointer gap-2">
                                      <Pencil className="h-3.5 w-3.5 text-slate-600" />
                                      <span>Modifier</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => setDeleteTarget(d)}
                                      disabled={deleteMutation.isPending}
                                      className="cursor-pointer gap-2 text-red-600 focus:text-red-600 focus:bg-red-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      <span>Supprimer</span>
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
                    <AlertDialogContent className="max-w-[calc(100vw-2rem)]">
                      <AlertDialogHeader>
                        <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
                        <AlertDialogDescription>
                          Voulez-vous vraiment supprimer le domaine "{deleteTarget?.nomDomaine}" ?
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Annuler</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            if (deleteTarget) {
                              deleteMutation.mutate(deleteTarget.id);
                              setDeleteTarget(null);
                            }
                          }}
                        >
                          Supprimer
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  </>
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
