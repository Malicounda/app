import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { NAV_MENU_POLICY_ME_QUERY_KEY } from "@/hooks/useNavMenuPolicy";
import { apiRequest } from "@/lib/queryClient";
import {
  NAV_MENU_CATALOG,
  NAV_ROLE_OPTIONS,
  type NavMenuRuleRecord,
  type NavRoleKey,
  resolveEffectiveNavPageState,
  resolveUserNavRoleKey,
} from "@shared/navMenuCatalog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LayoutGrid, Lock, RotateCcw, Search, SlidersHorizontal, Unlock, UserCheck, Users } from "lucide-react";
import { useMemo, useState } from "react";

export type NavMenuTargetUser = {
  id: number;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  role: string;
  territorialScope?: string | null;
  isKpiObserver?: boolean;
  isSuperAdmin?: boolean;
};

interface NavMenuVisibilityTabProps {
  users: NavMenuTargetUser[];
}

export default function NavMenuVisibilityTab({ users }: NavMenuVisibilityTabProps) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [mode, setMode] = useState<"ROLE" | "USER">("ROLE");
  const [selectedRole, setSelectedRole] = useState<NavRoleKey>("admin");
  const [userSearch, setUserSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);

  const nonSuperAdminUsers = useMemo(
    () => users.filter((u) => !u.isSuperAdmin),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return nonSuperAdminUsers.slice(0, 60);
    return nonSuperAdminUsers
      .filter((u) =>
        `${u.username} ${u.firstName || ""} ${u.lastName || ""} ${u.email || ""} ${u.role}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 60);
  }, [nonSuperAdminUsers, userSearch]);

  const selectedUser = useMemo(
    () => nonSuperAdminUsers.find((u) => u.id === selectedUserId) || null,
    [nonSuperAdminUsers, selectedUserId]
  );

  const { data: rules = [], isLoading } = useQuery<NavMenuRuleRecord[]>({
    queryKey: ["/api/domaines/nav-menu/rules"],
    queryFn: () =>
      apiRequest<NavMenuRuleRecord[]>({
        url: "/api/domaines/nav-menu/rules",
        method: "GET",
      }),
  });

  const upsertRuleMutation = useMutation({
    mutationFn: (payload: {
      targetType: "ROLE" | "USER";
      targetRole?: string | null;
      targetUserId?: number | null;
      pageKey: string;
      isEnabled?: boolean;
      isLocked?: boolean;
    }) =>
      apiRequest<NavMenuRuleRecord>({
        url: "/api/domaines/nav-menu/rules",
        method: "PUT",
        data: payload,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines/nav-menu/rules"] });
      await qc.invalidateQueries({ queryKey: NAV_MENU_POLICY_ME_QUERY_KEY });
    },
    onError: (e: any) => {
      toast({
        title: "Erreur",
        description: e?.message || "Impossible de mettre à jour la visibilité de cette page.",
        variant: "destructive",
      });
    },
  });

  const resetUserMutation = useMutation({
    mutationFn: (userId: number) =>
      apiRequest({
        url: `/api/domaines/nav-menu/rules/user/${userId}`,
        method: "DELETE",
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/domaines/nav-menu/rules"] });
      await qc.invalidateQueries({ queryKey: NAV_MENU_POLICY_ME_QUERY_KEY });
      toast({
        title: "Règles réinitialisées",
        description: "Ce compte hérite désormais des réglages par défaut de son rôle.",
      });
    },
    onError: (e: any) => {
      toast({
        title: "Erreur",
        description: e?.message || "Impossible de réinitialiser ce compte.",
        variant: "destructive",
      });
    },
  });

  const activeRoleForDisplay: NavRoleKey =
    mode === "USER" && selectedUser ? resolveUserNavRoleKey(selectedUser) : selectedRole;

  const visibleCatalogItems = useMemo(
    () => NAV_MENU_CATALOG.filter((item) => item.roles.includes(activeRoleForDisplay)),
    [activeRoleForDisplay]
  );

  const visiblePageItems = useMemo(
    () => visibleCatalogItems.filter((item) => item.kind !== "function"),
    [visibleCatalogItems]
  );

  const visibleFunctionItems = useMemo(
    () => visibleCatalogItems.filter((item) => item.kind === "function"),
    [visibleCatalogItems]
  );

  const userOverrideCount = useMemo(() => {
    if (!selectedUser) return 0;
    return rules.filter((r) => r.targetType === "USER" && r.targetUserId === selectedUser.id).length;
  }, [rules, selectedUser]);

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <LayoutGrid className="h-5 w-5 text-emerald-700" />
              Menus et Visibilité des pages
            </CardTitle>
            <CardDescription className="mt-1">
              Activez, masquez ou verrouillez (cadenas) les pages et boutons par profil (rôle) ou pour un compte précis sur Web, Desktop et APK. Une page masquée disparaît du menu ; une page verrouillée reste visible avec un cadenas et son accès est bloqué.
            </CardDescription>
          </div>

          <div className="inline-flex rounded-lg border bg-slate-50 p-1 shrink-0 self-start">
            <button
              type="button"
              onClick={() => setMode("ROLE")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                mode === "ROLE"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Par rôle
            </button>
            <button
              type="button"
              onClick={() => setMode("USER")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                mode === "USER"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              Par compte spécifique
            </button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-5">
        {mode === "ROLE" ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3.5 rounded-xl bg-slate-50 border">
            <span className="text-sm font-medium text-slate-700 shrink-0">Profil cible :</span>
            <Select value={selectedRole} onValueChange={(v) => setSelectedRole(v as NavRoleKey)}>
              <SelectTrigger className="w-full sm:w-80 bg-white">
                <SelectValue placeholder="Sélectionner un rôle" />
              </SelectTrigger>
              <SelectContent>
                {NAV_ROLE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.key} value={opt.key}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-slate-500">
              {visiblePageItems.length} pages et {visibleFunctionItems.length} fonctions configurables pour ce rôle
            </span>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-slate-50 border space-y-3">
            <div className="flex flex-col md:flex-row gap-3 md:items-center">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Rechercher un compte (nom, identifiant, e-mail)..."
                  className="pl-9 bg-white"
                />
              </div>
              <Select
                value={selectedUserId ? String(selectedUserId) : ""}
                onValueChange={(v) => setSelectedUserId(Number(v) || null)}
              >
                <SelectTrigger className="w-full md:w-96 bg-white">
                  <SelectValue placeholder="Sélectionner un utilisateur..." />
                </SelectTrigger>
                <SelectContent>
                  {filteredUsers.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>
                      {u.username} - {[u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || u.role}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedUser && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Compte sélectionné : <strong className="text-slate-900">{selectedUser.username}</strong>
                  </span>
                  <Badge variant="outline">
                    Rôle : {NAV_ROLE_OPTIONS.find((r) => r.key === activeRoleForDisplay)?.label || activeRoleForDisplay}
                  </Badge>
                  {userOverrideCount > 0 && (
                    <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200">
                      {userOverrideCount} surcharge(s) individuelle(s)
                    </Badge>
                  )}
                </div>
                {userOverrideCount > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={resetUserMutation.isPending}
                    onClick={() => resetUserMutation.mutate(selectedUser.id)}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                    Réinitialiser aux défauts du rôle
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {mode === "USER" && !selectedUser ? (
          <div className="rounded-xl border border-dashed py-10 text-center text-sm text-slate-500">
            Sélectionnez un compte ci-dessus pour visualiser et personnaliser les pages affichées dans son menu.
          </div>
        ) : isLoading ? (
          <div className="py-8 text-center text-sm text-slate-500">Chargement des règles de menus...</div>
        ) : (
          <div className="space-y-6">
            <div className="overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Page / Élément du menu</TableHead>
                    <TableHead className="w-[130px]">Catégorie</TableHead>
                    <TableHead className="w-[155px]">Origine</TableHead>
                    <TableHead className="w-[165px] text-right">Visibilité</TableHead>
                    <TableHead className="w-[175px] text-right">Verrouillage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visiblePageItems.map((item) => {
                    const eff = resolveEffectiveNavPageState(
                      rules,
                      activeRoleForDisplay,
                      mode === "USER" ? selectedUser?.id : null,
                      item.key
                    );
                    const isLockedHome =
                      item.key === "dashboard" &&
                      (activeRoleForDisplay === "hunter" || activeRoleForDisplay === "hunting-guide");
                    const isLockDisabled = upsertRuleMutation.isPending || isLockedHome || !eff.enabled;
                    return (
                      <TableRow key={item.key}>
                        <TableCell className="font-medium text-slate-900">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{item.label}</span>
                            {isLockedHome && (
                              <Badge
                                variant="outline"
                                className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-medium whitespace-nowrap"
                              >
                                Accueil requis
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs font-normal">
                            {item.category}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {eff.source === "user" ? (
                            <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 text-xs">
                              Personnalisé (compte)
                            </Badge>
                          ) : eff.source === "role" ? (
                            <Badge className="bg-amber-50 text-amber-700 border-amber-200 text-xs">
                              Règle du rôle
                            </Badge>
                          ) : (
                            <span className="text-xs text-slate-400">Par défaut</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-2">
                            <Badge
                              variant={eff.enabled ? "secondary" : "outline"}
                              className={`whitespace-nowrap ${
                                eff.enabled
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-slate-100 text-slate-600 border-slate-200"
                              }`}
                            >
                              {eff.enabled ? "Affichée" : "Masquée"}
                            </Badge>
                            <Switch
                              checked={isLockedHome ? true : eff.enabled}
                              disabled={upsertRuleMutation.isPending || isLockedHome}
                              onCheckedChange={(checked) => {
                                if (isLockedHome) return;
                                upsertRuleMutation.mutate({
                                  targetType: mode,
                                  targetRole: mode === "ROLE" ? selectedRole : null,
                                  targetUserId: mode === "USER" ? selectedUser?.id ?? null : null,
                                  pageKey: item.key,
                                  isEnabled: checked,
                                  isLocked: checked ? eff.locked : false,
                                });
                              }}
                            />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-2">
                            <Badge
                              variant="outline"
                              className={`whitespace-nowrap inline-flex items-center gap-1 ${
                                !eff.enabled
                                  ? "bg-slate-50 text-slate-400 border-slate-200"
                                  : eff.locked
                                    ? "bg-amber-50 text-amber-800 border-amber-300"
                                    : "bg-white text-slate-600 border-slate-200"
                              }`}
                            >
                              {eff.locked && eff.enabled ? (
                                <>
                                  <Lock className="h-3 w-3 shrink-0" />
                                  <span>Verrouillée</span>
                                </>
                              ) : (
                                <>
                                  <Unlock className="h-3 w-3 shrink-0 text-slate-400" />
                                  <span>Ouverte</span>
                                </>
                              )}
                            </Badge>
                            <Switch
                              checked={isLockedHome || !eff.enabled ? false : eff.locked}
                              disabled={isLockDisabled}
                              onCheckedChange={(checked) => {
                                if (isLockDisabled) return;
                                upsertRuleMutation.mutate({
                                  targetType: mode,
                                  targetRole: mode === "ROLE" ? selectedRole : null,
                                  targetUserId: mode === "USER" ? selectedUser?.id ?? null : null,
                                  pageKey: item.key,
                                  isEnabled: eff.enabled,
                                  isLocked: checked,
                                });
                              }}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {visibleFunctionItems.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <SlidersHorizontal className="h-4 w-4 text-emerald-700 shrink-0" />
                    <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                      Fonctions et Capacités
                    </h3>
                    <Badge variant="outline" className="text-xs bg-emerald-50 text-emerald-800 border-emerald-200">
                      {visibleFunctionItems.length}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    Contrôlez dynamiquement chaque action (SMS, pièces jointes, caméra, notes vocales, groupes) par rôle ou par compte.
                  </p>
                </div>

                <div className="overflow-x-auto rounded-xl border border-emerald-200/70">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-emerald-50/40">
                        <TableHead>Fonction / Capacité</TableHead>
                        <TableHead className="w-[130px]">Catégorie</TableHead>
                        <TableHead className="w-[155px]">Origine</TableHead>
                        <TableHead className="w-[165px] text-right">Visibilité</TableHead>
                        <TableHead className="w-[175px] text-right">Verrouillage</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleFunctionItems.map((item) => {
                        const eff = resolveEffectiveNavPageState(
                          rules,
                          activeRoleForDisplay,
                          mode === "USER" ? selectedUser?.id : null,
                          item.key
                        );
                        const isLockDisabled = upsertRuleMutation.isPending || !eff.enabled;
                        return (
                          <TableRow key={item.key}>
                            <TableCell className="font-medium text-slate-900">
                              <div className="space-y-0.5">
                                <div>{item.label}</div>
                                {item.description && (
                                  <p className="text-[11px] font-normal text-slate-500 leading-snug">
                                    {item.description}
                                  </p>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs font-normal bg-emerald-50/60 text-emerald-800 border-emerald-200">
                                {item.category}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {eff.source === "user" ? (
                                <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 text-xs">
                                  Personnalisé (compte)
                                </Badge>
                              ) : eff.source === "role" ? (
                                <Badge className="bg-amber-50 text-amber-700 border-amber-200 text-xs">
                                  Règle du rôle
                                </Badge>
                              ) : (
                                <span className="text-xs text-slate-400">Par défaut</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center justify-end gap-2">
                                <Badge
                                  variant={eff.enabled ? "secondary" : "outline"}
                                  className={`whitespace-nowrap ${
                                    eff.enabled
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      : "bg-slate-100 text-slate-600 border-slate-200"
                                  }`}
                                >
                                  {eff.enabled ? "Affichée" : "Masquée"}
                                </Badge>
                                <Switch
                                  checked={eff.enabled}
                                  disabled={upsertRuleMutation.isPending}
                                  onCheckedChange={(checked) => {
                                    upsertRuleMutation.mutate({
                                      targetType: mode,
                                      targetRole: mode === "ROLE" ? selectedRole : null,
                                      targetUserId: mode === "USER" ? selectedUser?.id ?? null : null,
                                      pageKey: item.key,
                                      isEnabled: checked,
                                      isLocked: checked ? eff.locked : false,
                                    });
                                  }}
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center justify-end gap-2">
                                <Badge
                                  variant="outline"
                                  className={`whitespace-nowrap inline-flex items-center gap-1 ${
                                    !eff.enabled
                                      ? "bg-slate-50 text-slate-400 border-slate-200"
                                      : eff.locked
                                        ? "bg-amber-50 text-amber-800 border-amber-300"
                                        : "bg-white text-slate-600 border-slate-200"
                                  }`}
                                >
                                  {eff.locked && eff.enabled ? (
                                    <>
                                      <Lock className="h-3 w-3 shrink-0" />
                                      <span>Verrouillée</span>
                                    </>
                                  ) : (
                                    <>
                                      <Unlock className="h-3 w-3 shrink-0 text-slate-400" />
                                      <span>Ouverte</span>
                                    </>
                                  )}
                                </Badge>
                                <Switch
                                  checked={!eff.enabled ? false : eff.locked}
                                  disabled={isLockDisabled}
                                  onCheckedChange={(checked) => {
                                    if (isLockDisabled) return;
                                    upsertRuleMutation.mutate({
                                      targetType: mode,
                                      targetRole: mode === "ROLE" ? selectedRole : null,
                                      targetUserId: mode === "USER" ? selectedUser?.id ?? null : null,
                                      pageKey: item.key,
                                      isEnabled: eff.enabled,
                                      isLocked: checked,
                                    });
                                  }}
                                />
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
