import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { FileDown, Printer, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

type DomaineItem = {
  id: number;
  nomDomaine: string;
};

export default function ExportActionPoliciesCard() {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [policyDomain, setPolicyDomain] = useState<string>("ALL");
  const [policyPage, setPolicyPage] = useState<string>("ALL");
  const [policyTargetType, setPolicyTargetType] = useState<TargetType>("ALL");
  const [policyTargetRole, setPolicyTargetRole] = useState<string>("agent");
  const [policyTargetUserId, setPolicyTargetUserId] = useState<string>("");
  const [policyUserSearch, setPolicyUserSearch] = useState<string>("");
  const [policyCsvMode, setPolicyCsvMode] = useState<ActionMode>("enabled");
  const [policyPrintMode, setPolicyPrintMode] = useState<ActionMode>("enabled");

  const { data: domainesRaw } = useQuery<DomaineItem[]>({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<DomaineItem[]>({ url: "/api/domaines", method: "GET" }),
  });

  const { data: actionRulesRaw, isLoading: isRulesLoading } = useQuery<ExportActionRule[]>({
    queryKey: ["/api/domaines/action-policies"],
    queryFn: () => apiRequest<ExportActionRule[]>({ url: "/api/domaines/action-policies", method: "GET" }),
  });

  const { data: policyUsersRaw } = useQuery<any[]>({
    queryKey: ["/api/domaines/action-policies/users"],
    queryFn: () => apiRequest<any[]>({ url: "/api/domaines/action-policies/users", method: "GET" }),
    enabled: policyTargetType === "USER",
  });

  const domaines = useMemo(() => (Array.isArray(domainesRaw) ? domainesRaw : []), [domainesRaw]);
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
              className="w-full sm:w-auto whitespace-nowrap"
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
  );
}
