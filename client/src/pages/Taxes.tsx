import TaxForm from "@/components/taxes/TaxForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useToast } from "@/hooks/use-toast";
import { useTaxes } from "@/lib/hooks/useTaxes";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { exportToCsv } from "@/utils/export";
import { isSectorSubRole } from "@/utils/navigation";
import { format } from "date-fns";
import { Coins, FileDown, FileText, Pencil, Search, Trash, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";

interface TaxRecord {
  id: number;
  taxNumber?: string | null;
  hunterId?: number | null;
  permitId?: number | null;
  issueDate?: string | null;
  animalType?: string | null;
  quantity?: number | null;
  receiptNumber?: string | null;
  amount?: number | string | null;
  hunterFirstName?: string | null;
  hunterLastName?: string | null;
  hunterIdNumber?: string | null;
  hunterNationality?: string | null;
  permitNumber?: string | null;
  permitType?: string | null;
  permitStatus?: string | null;
}

function formatTaxDate(raw?: string | null): string {
  if (!raw) return "-";
  const d = new Date(raw);
  return isNaN(d.getTime()) ? "-" : format(d, "dd/MM/yyyy");
}

export default function Taxes() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("taxes");
  const [searchTerm, setSearchTerm] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editTaxId, setEditTaxId] = useState<number | null>(null);
  const [showEditForm, setShowEditForm] = useState(false);
  const [deleteTaxId, setDeleteTaxId] = useState<number | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const deferredSearchTerm = useDeferredValue(searchTerm);

  const { taxes, isLoading, error } = useTaxes();

  const canManageTaxes =
    user?.role === "admin" || user?.role === "agent" || isSectorSubRole(user?.role);
  const canDeleteTaxes = user?.role === "admin" || user?.role === "agent";

  const list: TaxRecord[] = useMemo(
    () => (Array.isArray(taxes) ? (taxes as unknown as TaxRecord[]) : []),
    [taxes]
  );

  const filteredTaxes = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    if (!q) return list;
    return list.filter((tax) => {
      const haystack = [
        tax.taxNumber,
        tax.receiptNumber,
        tax.animalType,
        `${tax.hunterFirstName || ""} ${tax.hunterLastName || ""}`,
        tax.hunterIdNumber,
        tax.hunterNationality,
        tax.permitNumber,
        (tax as any).quittance,
        (tax as any).receipt,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [list, deferredSearchTerm]);

  const totalAmount = useMemo(
    () => filteredTaxes.reduce((acc, t) => acc + (Number(t.amount) || 0), 0),
    [filteredTaxes]
  );

  const taxesWindow = useVirtualTableWindow(filteredTaxes, {
    rowHeight: 62,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: deferredSearchTerm,
  });

  const handleExportCsv = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    const columns = [
      { key: "taxNumber", label: "N° Taxe" },
      { key: "date", label: "Date" },
      { key: "animal", label: "Animal" },
      { key: "quantity", label: "Quantité" },
      { key: "receiptNumber", label: "N° Quittance" },
      { key: "hunter", label: "Chasseur" },
      { key: "permit", label: "Permis" },
      { key: "amount", label: "Montant" },
    ];
    const rows = filteredTaxes.map((t) => ({
      taxNumber: t.taxNumber || "",
      date: formatTaxDate(t.issueDate),
      animal: t.animalType || "",
      quantity: String(t.quantity ?? ""),
      receiptNumber: t.receiptNumber || "",
      hunter: `${t.hunterFirstName ?? ""} ${t.hunterLastName ?? ""}`.trim(),
      permit: t.permitNumber ? `${t.permitNumber} (${t.permitType ?? ""})` : "",
      amount: (Number(t.amount) || 0).toLocaleString("fr-FR"),
    }));
    exportToCsv(`taxes-${format(new Date(), "yyyy-MM-dd")}.csv`, columns, rows);
    toast({ title: "Export CSV", description: "Le fichier a été téléchargé." });
  };

  const scopeLabel =
    user?.role === "agent"
      ? `Portée : Régionale${user?.region ? ` (${user.region})` : ""}`
      : isSectorSubRole(user?.role)
        ? `Portée : Département${(user as any)?.departement || user?.zone ? ` (${(user as any)?.departement || user?.zone})` : ""}`
        : user?.role === "hunter"
          ? "Mes taxes d'abattage"
          : "Portée : Nationale";

  return (
    <>
      <div className="scodi-table-page">
        {/* En-tête responsive (jamais tronqué horizontalement) */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
              {scopeLabel}
            </span>
            <span className="text-xs text-slate-600 font-medium">
              {filteredTaxes.length} taxe{filteredTaxes.length > 1 ? "s" : ""}
            </span>
            {filteredTaxes.length > 0 && (
              <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Total : {totalAmount.toLocaleString("fr-FR")} FCFA
              </span>
            )}
          </div>

          {canManageTaxes && (
            <Button
              onClick={() => setShowAddForm(true)}
              className="flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white shrink-0 w-full sm:w-auto"
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span>Ajouter une Taxe</span>
            </Button>
          )}
        </div>

        {/* Barre de recherche et actions */}
        <Card className="shrink-0 border border-slate-200 shadow-2xs w-full min-w-0">
          <CardContent className="p-3 sm:p-4">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 h-4 w-4 pointer-events-none" />
                <Input
                  type="text"
                  placeholder="Rechercher (N° taxe, quittance, chasseur, permis, espèce...)"
                  className="pl-9 pr-9 w-full"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Effacer la recherche"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {showExportCsv && (
                <Button
                  variant="outline"
                  className="flex items-center justify-center gap-2 shrink-0 print:hidden"
                  disabled={!canExportCsv || filteredTaxes.length === 0}
                  title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                  onClick={handleExportCsv}
                >
                  <FileDown className="h-4 w-4" />
                  <span>Exporter CSV</span>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Contenu : cartes fluides sur mobile/APK + tableau scrollable sur desktop */}
        <Card className="scodi-table-card border border-slate-200 shadow-2xs w-full min-w-0 overflow-hidden">
          <CardContent className="p-0 flex-1 min-h-0 flex flex-col overflow-hidden">
            {isLoading && list.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-slate-500">Chargement des taxes...</div>
            ) : error ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-red-600">
                Impossible de charger les taxes. Veuillez réessayer.
              </div>
            ) : filteredTaxes.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-slate-500">
                Aucune taxe d&apos;abattage trouvée
              </div>
            ) : (
              <>
                {/* Vue mobile / APK : cartes tactiles sans débordement horizontal */}
                <div className="md:hidden divide-y divide-slate-100 scodi-table-scroll">
                  {filteredTaxes.map((tax) => (
                    <div key={tax.id} className="p-3.5 space-y-2 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">
                            {tax.taxNumber || `#${tax.id}`}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatTaxDate(tax.issueDate)} · Quittance : {tax.receiptNumber || "-"}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 shrink-0">
                          {(Number(tax.amount) || 0).toLocaleString("fr-FR")} FCFA
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-semibold capitalize">
                          {tax.animalType || "-"}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                          Qté : {tax.quantity ?? 1}
                        </span>
                        {tax.permitNumber && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-medium truncate max-w-full">
                            Permis : {tax.permitNumber}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="text-xs text-slate-600 min-w-0 truncate">
                          <span className="font-semibold text-slate-900">
                            {tax.hunterFirstName} {tax.hunterLastName}
                          </span>
                          {tax.hunterIdNumber ? ` · ID ${tax.hunterIdNumber}` : ""}
                        </div>
                        {canManageTaxes && (
                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              title="Modifier"
                              onClick={() => {
                                setEditTaxId(tax.id);
                                setShowEditForm(true);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            {canDeleteTaxes && (
                              <Button
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 text-red-600 border-red-200 hover:bg-red-50"
                                title="Supprimer"
                                onClick={() => {
                                  setDeleteTaxId(tax.id);
                                  setShowDeleteConfirm(true);
                                }}
                              >
                                <Trash className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Vue desktop / tablette : tableau virtualisé avec barre de défilement dédiée */}
                <div
                  ref={taxesWindow.scrollRef}
                  onScroll={taxesWindow.onScroll}
                  className="hidden md:block scodi-table-scroll"
                >
                  <table className="w-full min-w-[840px] table-fixed divide-y divide-slate-200">
                    <colgroup>
                      <col className="w-[125px]" />
                      <col className="w-[105px]" />
                      <col className="w-[155px]" />
                      <col className="w-[125px]" />
                      <col className={canManageTaxes ? "w-[225px]" : "w-[310px]"} />
                      <col className="w-[130px]" />
                      {canManageTaxes && <col className="w-[95px]" />}
                    </colgroup>
                    <thead className="bg-slate-50 sticky top-0 z-10">
                      <tr>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          N° Taxe
                        </th>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          Date
                        </th>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          Animal / Qté
                        </th>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          Quittance
                        </th>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          Chasseur et Permis
                        </th>
                        <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase truncate">
                          Montant
                        </th>
                        {canManageTaxes && (
                          <th scope="col" className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase truncate">
                            Actions
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-slate-100">
                      {taxesWindow.topSpacerHeight > 0 && (
                        <tr aria-hidden="true" className="border-0">
                          <td colSpan={canManageTaxes ? 7 : 6} className="p-0 border-0" style={{ height: taxesWindow.topSpacerHeight }} />
                        </tr>
                      )}
                      {taxesWindow.visibleItems.map((tax) => (
                        <tr key={tax.id} className="h-[62px] hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-2 text-sm font-semibold text-slate-900 truncate" title={tax.taxNumber || `#${tax.id}`}>
                            {tax.taxNumber || `#${tax.id}`}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap text-sm text-slate-600 tabular-nums">
                            {formatTaxDate(tax.issueDate)}
                          </td>
                          <td className="px-4 py-2 text-sm text-slate-700 truncate" title={`${tax.animalType || "-"} x${tax.quantity ?? 1}`}>
                            <span className="capitalize font-medium">{tax.animalType || "-"}</span>
                            <span className="ml-1.5 text-xs text-slate-500">×{tax.quantity ?? 1}</span>
                          </td>
                          <td className="px-4 py-2 text-sm text-slate-600 font-mono truncate" title={tax.receiptNumber || "-"}>
                            {tax.receiptNumber || "-"}
                          </td>
                          <td className="px-4 py-2 text-sm text-slate-600">
                            <div className="space-y-0.5 min-w-0">
                              <div className="font-semibold text-slate-900 truncate">
                                {tax.hunterFirstName} {tax.hunterLastName}
                              </div>
                              <div className="text-xs text-slate-500 truncate">
                                {tax.hunterIdNumber ? `ID : ${tax.hunterIdNumber}` : ""}
                                {tax.hunterNationality ? ` · ${tax.hunterNationality}` : ""}
                                {tax.permitNumber ? ` · Permis : ${tax.permitNumber}` : ""}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap text-sm font-semibold text-slate-900 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              {(Number(tax.amount) || 0).toLocaleString("fr-FR")}
                              <Coins className="h-3.5 w-3.5 text-amber-500" />
                              <span className="text-xs font-normal text-slate-500">FCFA</span>
                            </span>
                          </td>
                          {canManageTaxes && (
                            <td className="px-4 py-2 whitespace-nowrap text-sm text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  variant="outline"
                                  size="icon"
                                  className="h-8 w-8"
                                  title="Modifier"
                                  onClick={() => {
                                    setEditTaxId(tax.id);
                                    setShowEditForm(true);
                                  }}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                {canDeleteTaxes && (
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    className="h-8 w-8 text-red-600 border-red-200 hover:bg-red-50"
                                    title="Supprimer"
                                    onClick={() => {
                                      setDeleteTaxId(tax.id);
                                      setShowDeleteConfirm(true);
                                    }}
                                  >
                                    <Trash className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                      {taxesWindow.bottomSpacerHeight > 0 && (
                        <tr aria-hidden="true" className="border-0">
                          <td colSpan={canManageTaxes ? 7 : 6} className="p-0 border-0" style={{ height: taxesWindow.bottomSpacerHeight }} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pied de synthèse */}
                <div className="shrink-0 px-4 py-2.5 flex justify-between items-center gap-2 text-xs bg-slate-50 border-t border-slate-200 text-slate-600">
                  <span>
                    Total : <strong className="text-slate-900">{filteredTaxes.length}</strong> taxe{filteredTaxes.length > 1 ? "s" : ""}
                    {list.length !== filteredTaxes.length ? ` sur ${list.length}` : ""}
                  </span>
                  <span className="text-[11px] text-slate-400">Liste continue</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Modale Ajout Taxe */}
      {showAddForm && <TaxForm open={showAddForm} onClose={() => setShowAddForm(false)} />}

      {/* Modale Édition Taxe */}
      {showEditForm && editTaxId != null && (
        <TaxForm
          taxId={editTaxId}
          open={showEditForm}
          onClose={() => {
            setShowEditForm(false);
            setEditTaxId(null);
          }}
        />
      )}

      {/* Modale Confirmation Suppression */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="w-[92vw] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Supprimer la taxe</DialogTitle>
            <DialogDescription>
              Cette action est irréversible. Confirmez la suppression de cette taxe d&apos;abattage.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)} disabled={isDeleting}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (!deleteTaxId) return;
                setIsDeleting(true);
                try {
                  await apiRequest({ url: `/api/taxes/${deleteTaxId}`, method: "DELETE" });
                  await queryClient.invalidateQueries({ queryKey: ["/api/taxes"] });
                  setShowDeleteConfirm(false);
                  setDeleteTaxId(null);
                  toast({ title: "Supprimée", description: "La taxe a été supprimée avec succès." });
                } catch (e: any) {
                  toast({
                    title: "Erreur",
                    description: e?.message || "Impossible de supprimer la taxe.",
                    variant: "destructive",
                  });
                } finally {
                  setIsDeleting(false);
                }
              }}
              disabled={isDeleting}
            >
              {isDeleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
