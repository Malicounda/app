import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { apiRequest } from "@/lib/api";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns,
  Database,
  Edit3,
  Eraser,
  Loader2,
  Search,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FaDrawPolygon, FaLeaf, FaMapMarkedAlt, FaPaw } from "react-icons/fa";

export interface LayerColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  isGeometry: boolean;
  isSystemTimestamp: boolean;
  isJson: boolean;
  editable: boolean;
  maxLength: number | null;
}

interface TableLoadResponse {
  ok: boolean;
  table: string;
  label: string;
  primaryKey: string;
  totalCount: number;
  truncatedPreview: boolean;
  columns: LayerColumnMeta[];
  rows: Record<string, any>[];
  error?: string;
}

interface ZoneTypeOption {
  key: string;
  label: string;
  isActive?: boolean;
}

interface LayerTableManagerPanelProps {
  zoneTypes: ZoneTypeOption[];
  protectedZoneTypes: ZoneTypeOption[];
  fixedTable?: string;
  refreshKey?: number;
}

const TABLE_OPTIONS = [
  {
    value: "regions",
    label: "Régions",
    icon: (
      <img
        src="/icone_Senegal.ico"
        alt="Sénégal"
        style={{ width: 18, height: 18, mixBlendMode: "multiply" }}
      />
    ),
  },
  {
    value: "departements",
    label: "Départements",
    icon: <FaMapMarkedAlt className="w-4 h-4 text-green-600" />,
  },
  {
    value: "communes",
    label: "Communes",
    icon: <FaMapMarkedAlt className="w-4 h-4 text-yellow-600" />,
  },
  {
    value: "arrondissements",
    label: "Arrondissements",
    icon: <FaMapMarkedAlt className="w-4 h-4 text-purple-600" />,
  },
  {
    value: "localites",
    label: "Localités de Référence",
    icon: <FaMapMarkedAlt className="w-4 h-4 text-emerald-700" />,
  },
  {
    value: "eco_geographie_zones",
    label: "Zones Éco-Géographiques",
    icon: <FaLeaf className="w-4 h-4 text-teal-600" />,
  },
  {
    value: "protected_zones",
    label: "Zones Protégées",
    icon: <FaDrawPolygon className="w-4 h-4 text-green-700" />,
  },
  {
    value: "zones",
    label: "Zones d'Exploitation (Chasse)",
    icon: <FaPaw className="w-4 h-4 text-orange-600" />,
  },
];

function getShortTypeBadge(col: LayerColumnMeta): string {
  if (col.isPrimaryKey) return "PK";
  if (col.isGeometry) return "Géom";
  if (col.isJson) return "JSON";
  const dt = col.dataType.toLowerCase();
  if (dt.includes("int") || dt.includes("numeric") || dt.includes("double") || dt.includes("real")) {
    return "Num";
  }
  if (dt.includes("bool")) return "Bool";
  if (dt.includes("timestamp") || dt.includes("date")) return "Date";
  return "Texte";
}

function isNumericCol(col: LayerColumnMeta): boolean {
  const udt = col.udtName.toLowerCase();
  const dt = col.dataType.toLowerCase();
  return (
    ["int2", "int4", "int8", "float4", "float8", "numeric", "decimal"].includes(udt) ||
    dt.includes("int") ||
    dt.includes("numeric") ||
    dt.includes("double") ||
    dt.includes("real")
  );
}

function isBooleanCol(col: LayerColumnMeta): boolean {
  return col.udtName.toLowerCase() === "bool" || col.dataType.toLowerCase() === "boolean";
}

function formatCellValue(value: any, col: LayerColumnMeta): string {
  if (value === null || value === undefined) return "";
  if (col.isJson && typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

export default function LayerTableManagerPanel({
  zoneTypes,
  protectedZoneTypes,
  fixedTable,
  refreshKey,
}: LayerTableManagerPanelProps) {
  const { toast } = useToast();

  // Table sélectionnée et données
  const [selectedTable, setSelectedTable] = useState<string>(fixedTable || "");
  const [tableMeta, setTableMeta] = useState<{
    label: string;
    primaryKey: string;
    totalCount: number;
    truncatedPreview: boolean;
  } | null>(null);
  const [columns, setColumns] = useState<LayerColumnMeta[]>([]);
  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  // Filtres, tri, pagination, visibilité colonnes
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [filterType, setFilterType] = useState<string>("all");
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const [sortCol, setSortCol] = useState<string>("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Sélections de lignes
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);

  // Édition inline d'une cellule
  const [inlineEdit, setInlineEdit] = useState<{
    rowId: string | number;
    colName: string;
    value: string;
  } | null>(null);
  const [savingInline, setSavingInline] = useState<boolean>(false);

  // Édition complète d'une ligne (modale)
  const [editRowModalOpen, setEditRowModalOpen] = useState<boolean>(false);
  const [editingRow, setEditingRow] = useState<Record<string, any> | null>(null);
  const [editFormValues, setEditFormValues] = useState<Record<string, string>>({});
  const [savingRow, setSavingRow] = useState<boolean>(false);

  // Édition / vidage d'une colonne (ligne spécifique, sélection cochée ou table entière avec confirmation)
  const [bulkColModalOpen, setBulkColModalOpen] = useState<boolean>(false);
  const [bulkColName, setBulkColName] = useState<string>("");
  const [bulkColValue, setBulkColValue] = useState<string>("");
  const [bulkColClearNull, setBulkColClearNull] = useState<boolean>(false);
  const [bulkColScope, setBulkColScope] = useState<"single" | "selected" | "all">("single");
  const [bulkSingleRowId, setBulkSingleRowId] = useState<string>("");
  const [bulkRowSearch, setBulkRowSearch] = useState<string>("");
  const [bulkConfirmAll, setBulkConfirmAll] = useState<boolean>(false);
  const [savingBulkCol, setSavingBulkCol] = useState<boolean>(false);

  // Suppression de lignes (unique ou sélection)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState<boolean>(false);
  const [deleteTargetIds, setDeleteTargetIds] = useState<Array<string | number>>([]);
  const [detachReferencesOnDelete, setDetachReferencesOnDelete] = useState<boolean>(false);
  const [deletingRows, setDeletingRows] = useState<boolean>(false);

  // Vider la table complète
  const [truncateDialogOpen, setTruncateDialogOpen] = useState<boolean>(false);
  const [truncateConfirmText, setTruncateConfirmText] = useState<string>("");
  const [truncateRestartIdentity, setTruncateRestartIdentity] = useState<boolean>(true);
  const [truncateDetachRefs, setTruncateDetachRefs] = useState<boolean>(true);
  const [truncatingTable, setTruncatingTable] = useState<boolean>(false);

  const loadTable = useCallback(
    async (tableName: string) => {
      if (!tableName) return;
      setLoading(true);
      try {
        const queryLimit = tableName === "localites" ? "?limit=20000" : "";
        const res = await apiRequest<TableLoadResponse>(
          "GET",
          `/api/settings/layer-tables/${encodeURIComponent(tableName)}${queryLimit}`
        );
        if (!res.ok || !res.data?.ok) {
          throw new Error(res.error || res.data?.error || "Impossible de charger la table");
        }
        setColumns(res.data.columns || []);
        setRows(res.data.rows || []);
        setTableMeta({
          label: res.data.label,
          primaryKey: res.data.primaryKey,
          totalCount: res.data.totalCount,
          truncatedPreview: res.data.truncatedPreview,
        });
        setSelectedIds([]);
        setInlineEdit(null);
        setCurrentPage(1);
        setSortCol(res.data.primaryKey || "");
        setSortDir("asc");
      } catch (err: any) {
        toast({
          title: "Erreur de chargement",
          description: err?.message || "Impossible de charger les données de la table",
          variant: "destructive",
        });
        setColumns([]);
        setRows([]);
        setTableMeta(null);
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    if (!fixedTable) return;
    setSelectedTable(fixedTable);
    void loadTable(fixedTable);
  }, [fixedTable, refreshKey, loadTable]);

  useEffect(() => {
    if (!selectedTable) return;
    const onGlobalRefresh = () => {
      void loadTable(selectedTable);
    };
    window.addEventListener("scodi:refresh-all", onGlobalRefresh);
    return () => window.removeEventListener("scodi:refresh-all", onGlobalRefresh);
  }, [selectedTable, loadTable]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterType, pageSize]);

  const primaryKey = tableMeta?.primaryKey || "id";

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenColumns.includes(c.name)),
    [columns, hiddenColumns]
  );

  const editableColumns = useMemo(
    () => columns.filter((c) => c.editable),
    [columns]
  );

  const hasTypeColumn = useMemo(
    () =>
      (selectedTable === "protected_zones" || selectedTable === "zones") &&
      columns.some((c) => c.name === "type"),
    [selectedTable, columns]
  );

  const filteredAndSortedRows = useMemo(() => {
    let list = rows;

    if (hasTypeColumn && filterType !== "all") {
      list = list.filter((r) => String(r.type ?? "") === filterType);
    }

    const q = searchTerm.trim().toLowerCase();
    if (q) {
      list = list.filter((row) =>
        columns.some((col) => {
          const val = row[col.name];
          if (val === null || val === undefined) return false;
          return formatCellValue(val, col).toLowerCase().includes(q);
        })
      );
    }

    if (sortCol) {
      const colMeta = columns.find((c) => c.name === sortCol);
      list = [...list].sort((a, b) => {
        const va = a[sortCol];
        const vb = b[sortCol];
        if (va === vb) return 0;
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;

        let cmp = 0;
        if (colMeta && isNumericCol(colMeta)) {
          cmp = Number(va) - Number(vb);
        } else {
          cmp = String(va).localeCompare(String(vb), "fr", { numeric: true, sensitivity: "base" });
        }
        return sortDir === "asc" ? cmp : -cmp;
      });
    }

    return list;
  }, [rows, columns, hasTypeColumn, filterType, searchTerm, sortCol, sortDir]);

  const totalPages = useMemo(() => {
    if (pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(filteredAndSortedRows.length / pageSize));
  }, [filteredAndSortedRows.length, pageSize]);

  const pagedRows = useMemo(() => {
    if (pageSize <= 0) return filteredAndSortedRows;
    const start = (currentPage - 1) * pageSize;
    return filteredAndSortedRows.slice(start, start + pageSize);
  }, [filteredAndSortedRows, currentPage, pageSize]);

  const layerRowsWindow = useVirtualTableWindow(pagedRows, {
    rowHeight: 42,
    viewportHeight: 520,
    overscan: 12,
    threshold: 60,
    resetKey: `${selectedTable}|${currentPage}|${pageSize}|${searchTerm}|${sortCol}|${sortDir}`,
  });

  const selectedInViewCount = useMemo(() => {
    const idSet = new Set(selectedIds.map(String));
    return filteredAndSortedRows.reduce(
      (acc, r) => acc + (idSet.has(String(r[primaryKey])) ? 1 : 0),
      0
    );
  }, [filteredAndSortedRows, selectedIds, primaryKey]);

  const toggleSort = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(colName);
      setSortDir("asc");
    }
  };

  const toggleSelectAllInView = (checked: boolean) => {
    const viewIds = filteredAndSortedRows.map((r) => r[primaryKey]);
    if (checked) {
      const merged = new Set([...selectedIds, ...viewIds]);
      setSelectedIds(Array.from(merged));
    } else {
      const viewSet = new Set(viewIds.map(String));
      setSelectedIds((prev) => prev.filter((id) => !viewSet.has(String(id))));
    }
  };

  const toggleRowSelection = (rowId: string | number) => {
    setSelectedIds((prev) => {
      const exists = prev.some((id) => String(id) === String(rowId));
      return exists ? prev.filter((id) => String(id) !== String(rowId)) : [...prev, rowId];
    });
  };

  // Sauvegarde d'une édition inline sur une cellule
  const saveInlineCell = async () => {
    if (!inlineEdit || !selectedTable) return;
    setSavingInline(true);
    try {
      const res = await apiRequest<{ ok: boolean; row?: Record<string, any>; error?: string }>(
        "PATCH",
        `/api/settings/layer-tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(inlineEdit.rowId))}`,
        {
          updates: {
            [inlineEdit.colName]: inlineEdit.value,
          },
        }
      );
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Modification refusée");
      }
      if (res.data.row) {
        setRows((prev) =>
          prev.map((r) => (String(r[primaryKey]) === String(inlineEdit.rowId) ? res.data!.row! : r))
        );
      }
      toast({
        title: "Cellule modifiée",
        description: `Colonne "${inlineEdit.colName}" mise à jour (ID ${inlineEdit.rowId}).`,
      });
      setInlineEdit(null);
    } catch (err: any) {
      toast({
        title: "Erreur de modification",
        description: err?.message || "Impossible de modifier cette cellule",
        variant: "destructive",
      });
    } finally {
      setSavingInline(false);
    }
  };

  // Ouvrir la modale d'édition complète d'une ligne
  const openEditRowModal = (row: Record<string, any>) => {
    const initial: Record<string, string> = {};
    for (const col of editableColumns) {
      initial[col.name] = formatCellValue(row[col.name], col);
    }
    setEditingRow(row);
    setEditFormValues(initial);
    setEditRowModalOpen(true);
  };

  const handleSaveEditRow = async () => {
    if (!editingRow || !selectedTable) return;
    const rowId = editingRow[primaryKey];
    const updates: Record<string, any> = {};

    for (const col of editableColumns) {
      const prevStr = formatCellValue(editingRow[col.name], col);
      const nextStr = editFormValues[col.name] ?? "";
      if (prevStr !== nextStr) {
        updates[col.name] = nextStr === "" && col.nullable ? null : nextStr;
      }
    }

    if (Object.keys(updates).length === 0) {
      setEditRowModalOpen(false);
      return;
    }

    setSavingRow(true);
    try {
      const res = await apiRequest<{ ok: boolean; row?: Record<string, any>; error?: string }>(
        "PATCH",
        `/api/settings/layer-tables/${encodeURIComponent(selectedTable)}/rows/${encodeURIComponent(String(rowId))}`,
        { updates }
      );
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Erreur lors de l'enregistrement");
      }
      if (res.data.row) {
        setRows((prev) => prev.map((r) => (String(r[primaryKey]) === String(rowId) ? res.data!.row! : r)));
      }
      toast({
        title: "Ligne mise à jour",
        description: `Enregistrement ${primaryKey}=${rowId} modifié avec succès.`,
      });
      setEditRowModalOpen(false);
    } catch (err: any) {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible d'enregistrer les modifications",
        variant: "destructive",
      });
    } finally {
      setSavingRow(false);
    }
  };

  const formatRowDisplayLabel = (row: Record<string, any>): string => {
    const idVal = row[primaryKey];
    const nameCandidate =
      row.name ?? row.nom ?? row.nom_dep ?? row.nom_region ?? row.libelle ?? row.label ?? row.code ?? "";
    const cleanName = String(nameCandidate ?? "").trim();
    const extra = row.region ? ` (${row.region})` : row.type ? ` (${row.type})` : "";
    return cleanName ? `#${idVal} - ${cleanName}${extra}` : `Ligne #${idVal}`;
  };

  // Ouvrir la modale de modification/vidage d'une colonne (sécurisée : jamais "toute la table" par défaut)
  const openBulkColModal = () => {
    const firstEditable = editableColumns[0]?.name || "";
    const defaultRow = rows[0] || null;
    const defaultRowId = defaultRow ? String(defaultRow[primaryKey]) : "";
    const initialScope: "single" | "selected" = selectedIds.length > 0 ? "selected" : "single";
    setBulkColName(firstEditable);
    setBulkColClearNull(false);
    setBulkColScope(initialScope);
    setBulkSingleRowId(defaultRowId);
    setBulkRowSearch("");
    setBulkConfirmAll(false);
    if (initialScope === "single" && defaultRow && firstEditable) {
      const colMeta = columns.find((c) => c.name === firstEditable);
      setBulkColValue(colMeta ? formatCellValue(defaultRow[firstEditable], colMeta) : String(defaultRow[firstEditable] ?? ""));
    } else {
      setBulkColValue("");
    }
    setBulkColModalOpen(true);
  };

  const syncSingleRowInputValue = (rowIdStr: string, colName: string) => {
    if (!rowIdStr || !colName) return;
    const foundRow = rows.find((r) => String(r[primaryKey]) === rowIdStr);
    const colMeta = columns.find((c) => c.name === colName);
    if (foundRow) {
      setBulkColValue(colMeta ? formatCellValue(foundRow[colName], colMeta) : String(foundRow[colName] ?? ""));
    }
  };

  const handleApplyBulkCol = async () => {
    if (!selectedTable || !bulkColName) return;
    const colMeta = columns.find((c) => c.name === bulkColName);
    if (bulkColClearNull && colMeta && !colMeta.nullable) {
      toast({
        title: "Action impossible",
        description: `La colonne "${bulkColName}" est obligatoire (NOT NULL) et ne peut pas être vidée.`,
        variant: "destructive",
      });
      return;
    }

    if (bulkColScope === "single" && !bulkSingleRowId) {
      toast({
        title: "Ligne cible requise",
        description: "Sélectionnez l'enregistrement précis à modifier.",
        variant: "destructive",
      });
      return;
    }
    if (bulkColScope === "selected" && selectedIds.length === 0) {
      toast({
        title: "Aucune ligne cochée",
        description: "Cochez au moins une ligne dans le tableau ou choisissez « Une ligne spécifique ».",
        variant: "destructive",
      });
      return;
    }
    if (bulkColScope === "all" && !bulkConfirmAll) {
      toast({
        title: "Confirmation requise",
        description: "Cochez la case de confirmation pour modifier toutes les lignes de la table.",
        variant: "destructive",
      });
      return;
    }

    setSavingBulkCol(true);
    try {
      const payload: Record<string, any> = {
        column: bulkColName,
        clearToNull: bulkColClearNull,
        value: bulkColClearNull ? null : bulkColValue,
      };
      if (bulkColScope === "single") {
        const targetRow = rows.find((r) => String(r[primaryKey]) === bulkSingleRowId);
        payload.ids = [targetRow ? targetRow[primaryKey] : bulkSingleRowId];
      } else if (bulkColScope === "selected") {
        payload.ids = selectedIds;
      } else {
        payload.confirmAllRows = true;
      }

      const res = await apiRequest<{ ok: boolean; updatedCount?: number; error?: string }>(
        "POST",
        `/api/settings/layer-tables/${encodeURIComponent(selectedTable)}/bulk-update`,
        payload
      );
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Mise à jour impossible");
      }

      toast({
        title: bulkColScope === "single" ? "Enregistrement mis à jour" : "Colonne mise à jour",
        description: `${res.data.updatedCount ?? 0} ligne(s) modifiée(s) sur la colonne "${bulkColName}".`,
      });
      setBulkColModalOpen(false);
      await loadTable(selectedTable);
    } catch (err: any) {
      toast({
        title: "Erreur",
        description: err?.message || "Échec de la mise à jour",
        variant: "destructive",
      });
    } finally {
      setSavingBulkCol(false);
    }
  };

  // Suppression de lignes (1 ou N)
  const openDeleteModal = (ids: Array<string | number>) => {
    if (ids.length === 0) return;
    setDeleteTargetIds(ids);
    setDetachReferencesOnDelete(false);
    setDeleteDialogOpen(true);
  };

  const handleConfirmDeleteRows = async () => {
    if (!selectedTable || deleteTargetIds.length === 0) return;
    setDeletingRows(true);
    try {
      const res = await apiRequest<{ ok: boolean; deletedCount?: number; error?: string }>(
        "POST",
        `/api/settings/layer-tables/${encodeURIComponent(selectedTable)}/bulk-delete`,
        {
          ids: deleteTargetIds,
          detachReferences: detachReferencesOnDelete,
        }
      );
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Suppression impossible");
      }
      toast({
        title: "Suppression réussie",
        description: `${res.data.deletedCount ?? deleteTargetIds.length} ligne(s) supprimée(s) de "${selectedTable}".`,
      });
      setDeleteDialogOpen(false);
      await loadTable(selectedTable);
    } catch (err: any) {
      toast({
        title: "Erreur de suppression",
        description: err?.message || "Impossible de supprimer les lignes sélectionnées",
        variant: "destructive",
      });
    } finally {
      setDeletingRows(false);
    }
  };

  // Vider la table complète
  const handleConfirmTruncate = async () => {
    if (!selectedTable || truncateConfirmText.trim().toUpperCase() !== "VIDER") return;
    setTruncatingTable(true);
    try {
      const res = await apiRequest<{ ok: boolean; deletedCount?: number; error?: string }>(
        "POST",
        `/api/settings/layer-tables/${encodeURIComponent(selectedTable)}/truncate`,
        {
          restartIdentity: truncateRestartIdentity,
          detachReferences: truncateDetachRefs,
        }
      );
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Impossible de vider la table");
      }
      toast({
        title: "Table vidée",
        description: `Toutes les données (${res.data.deletedCount ?? 0} ligne(s)) de "${selectedTable}" ont été supprimées.`,
      });
      setTruncateDialogOpen(false);
      setTruncateConfirmText("");
      await loadTable(selectedTable);
    } catch (err: any) {
      toast({
        title: "Erreur lors du vidage",
        description: err?.message || "Impossible de vider cette table",
        variant: "destructive",
      });
    } finally {
      setTruncatingTable(false);
    }
  };

  const renderTypeLabel = (rawType: string) => {
    const list = selectedTable === "zones" ? zoneTypes : protectedZoneTypes;
    return list.find((t) => t.key === rawType)?.label || rawType;
  };

  const bulkSelectedColMeta = columns.find((c) => c.name === bulkColName);

  return (
    <div className="space-y-4">
      <div className="bg-amber-50/75 border border-amber-200/80 rounded-xl p-3.5 space-y-1">
        <p className="text-amber-900 text-sm font-semibold flex items-center gap-2">
          <Database className="h-4 w-4 text-amber-700 shrink-0" />
          Console SuperAdmin - Gestion complète des Tables SIG
        </p>
        <p className="text-xs text-amber-800/90 leading-relaxed">
          Chargez n&apos;importe quelle table pour inspecter toutes ses colonnes, modifier une cellule (double-clic) ou une ligne complète, supprimer des enregistrements précis, modifier une colonne ciblée ou vider entièrement le tableau.
        </p>
      </div>

      <Card className="border border-slate-200/80 rounded-2xl bg-white shadow-xs">
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                <Table2 className="h-4.5 w-4.5 text-slate-700 shrink-0" />
                {fixedTable
                  ? `Table complète : ${tableMeta?.label || TABLE_OPTIONS.find((t) => t.value === fixedTable)?.label || fixedTable}`
                  : "Explorateur et Éditeur de Tables"}
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm text-slate-500">
                {fixedTable
                  ? "Consultez toutes les colonnes, modifiez en ligne, supprimez par élément ou par sélection, ou videz complètement le tableau."
                  : "Sélectionnez une table source pour charger ses colonnes et lignes depuis PostgreSQL"}
              </CardDescription>
            </div>
            {selectedTable && (
              <div className="flex items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  className="whitespace-nowrap rounded-lg"
                  onClick={() => {
                    setTruncateConfirmText("");
                    setTruncateRestartIdentity(true);
                    setTruncateDetachRefs(selectedTable === "regions");
                    setTruncateDialogOpen(true);
                  }}
                  disabled={loading || rows.length === 0}
                >
                  <Eraser className="h-4 w-4 mr-1.5" />
                  Vider la table
                </Button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Sélecteur de table + filtre type éventuel (masqué si fixedTable est imposé) */}
          {!fixedTable && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-sm font-semibold">Table source</Label>
              <Select
                value={selectedTable}
                onValueChange={(v) => {
                  setSelectedTable(v);
                  setFilterType("all");
                  setSearchTerm("");
                  setHiddenColumns([]);
                  void loadTable(v);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Sélectionner une table à charger" />
                </SelectTrigger>
                <SelectContent>
                  {TABLE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <div className="flex items-center gap-2">
                        {opt.icon}
                        <span>{opt.label}</span>
                        <code className="text-xs text-muted-foreground ml-1">({opt.value})</code>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {hasTypeColumn && (
              <div className="space-y-1.5">
                <Label className="text-sm font-semibold">Filtrer par Type de Zone</Label>
                <Select value={filterType} onValueChange={setFilterType}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Tous les types" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les types</SelectItem>
                    {(selectedTable === "zones" ? zoneTypes : protectedZoneTypes).map((t) => (
                      <SelectItem key={t.key} value={t.key}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          )}

          {/* Barre d'outils une fois la table chargée */}
          {selectedTable && (
            <>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-72">
                    <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Rechercher dans toutes les colonnes..."
                      className="pl-9 h-9"
                    />
                  </div>

                  {/* Sélecteur de colonnes visibles */}
                  {columns.length > 0 && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" size="sm" className="h-9">
                          <Columns className="h-4 w-4 mr-1.5" />
                          Colonnes ({visibleColumns.length}/{columns.length})
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-72 p-3" align="start">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold uppercase text-gray-500">
                            Colonnes affichées
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={() => setHiddenColumns([])}
                          >
                            Tout afficher
                          </Button>
                        </div>
                        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                          {columns.map((col) => {
                            const visible = !hiddenColumns.includes(col.name);
                            return (
                              <label
                                key={col.name}
                                className="flex items-center justify-between gap-2 text-sm py-1 px-1.5 rounded hover:bg-gray-50 cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Checkbox
                                    checked={visible}
                                    onCheckedChange={(chk) => {
                                      if (chk) {
                                        setHiddenColumns((prev) => prev.filter((c) => c !== col.name));
                                      } else {
                                        setHiddenColumns((prev) => [...prev, col.name]);
                                      }
                                    }}
                                  />
                                  <span className="truncate font-mono text-xs">{col.name}</span>
                                </div>
                                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                  {getShortTypeBadge(col)}
                                </Badge>
                              </label>
                            );
                          })}
                        </div>
                      </PopoverContent>
                    </Popover>
                  )}

                  {editableColumns.length > 0 && rows.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={openBulkColModal}
                    >
                      <Edit3 className="h-4 w-4 mr-1.5" />
                      Modifier / Vider une colonne
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {tableMeta && (
                    <Badge variant="outline" className="text-xs py-1">
                      {filteredAndSortedRows.length} / {tableMeta.totalCount} ligne(s) · {columns.length} col.
                    </Badge>
                  )}

                  {selectedIds.length > 0 && (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-9"
                      onClick={() => openDeleteModal(selectedIds)}
                    >
                      <Trash2 className="h-4 w-4 mr-1.5" />
                      Supprimer la sélection ({selectedIds.length})
                    </Button>
                  )}
                </div>
              </div>

              {/* Zone tableau */}
              {loading ? (
                <div className="text-center py-12 border rounded-lg bg-gray-50">
                  <Loader2 className="h-7 w-7 animate-spin mx-auto text-gray-500" />
                  <p className="text-sm text-gray-600 mt-2">
                    Chargement complet de la table <strong>{selectedTable}</strong>...
                  </p>
                </div>
              ) : rows.length === 0 ? (
                <div className="text-center py-12 bg-gray-50 rounded-lg border border-dashed border-gray-300">
                  <Database className="h-8 w-8 mx-auto text-gray-400 mb-2" />
                  <p className="text-sm font-medium text-gray-700">
                    La table <code>{selectedTable}</code> est actuellement vide (0 ligne).
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    {columns.length > 0
                      ? `Colonnes détectées (${columns.length}) : ${columns.map((c) => c.name).join(", ")}`
                      : ""}
                  </p>
                </div>
              ) : filteredAndSortedRows.length === 0 ? (
                <div className="text-center py-10 bg-gray-50 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">Aucune ligne ne correspond à votre filtre.</p>
                </div>
              ) : (
                <>
                  <div
                    ref={layerRowsWindow.scrollRef}
                    onScroll={layerRowsWindow.onScroll}
                    className="border border-slate-200/90 rounded-xl overflow-auto max-w-full max-h-[calc(100dvh-340px)] min-h-[240px] bg-white shadow-xs"
                  >
                    <table className="w-max min-w-full table-fixed border-collapse text-sm">
                      <colgroup>
                        <col className="w-[42px]" />
                        <col className="w-[82px]" />
                        {visibleColumns.map((col) => (
                          <col key={col.name} className="w-[180px]" />
                        ))}
                      </colgroup>
                      <thead className="bg-slate-50 sticky top-0 z-20 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2.5 text-left w-10 sticky left-0 bg-slate-100 z-20 border-r border-slate-200">
                            <input
                              type="checkbox"
                              aria-label="Tout sélectionner dans la vue"
                              className="h-4 w-4 rounded border-gray-300 cursor-pointer"
                              checked={
                                filteredAndSortedRows.length > 0 &&
                                selectedInViewCount === filteredAndSortedRows.length
                              }
                              onChange={(e) => toggleSelectAllInView(e.currentTarget.checked)}
                            />
                          </th>
                          <th className="px-3 py-2.5 text-left text-xs font-semibold text-slate-600 uppercase whitespace-nowrap border-r border-slate-200">
                            Actions
                          </th>
                          {visibleColumns.map((col) => (
                            <th
                              key={col.name}
                              onClick={() => toggleSort(col.name)}
                              className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer select-none hover:bg-slate-200/70 border-r border-slate-200 last:border-r-0"
                              title={`Trier par ${col.name} (${col.dataType}${col.nullable ? ", nullable" : ", NOT NULL"})`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono">{col.name}</span>
                                <Badge
                                  variant="secondary"
                                  className={`text-[10px] px-1 py-0 font-normal ${
                                    col.isPrimaryKey
                                      ? "bg-amber-100 text-amber-800"
                                      : col.isGeometry
                                        ? "bg-emerald-100 text-emerald-800"
                                        : ""
                                  }`}
                                >
                                  {getShortTypeBadge(col)}
                                </Badge>
                                {sortCol === col.name ? (
                                  sortDir === "asc" ? (
                                    <ArrowUp className="h-3.5 w-3.5 text-slate-700" />
                                  ) : (
                                    <ArrowDown className="h-3.5 w-3.5 text-slate-700" />
                                  )
                                ) : (
                                  <ArrowUpDown className="h-3 w-3 text-slate-400 opacity-60" />
                                )}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {layerRowsWindow.topSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td
                              colSpan={visibleColumns.length + 2}
                              style={{ height: layerRowsWindow.topSpacerHeight, padding: 0, border: 0 }}
                            />
                          </tr>
                        )}
                        {layerRowsWindow.visibleItems.map((row) => {
                          const rowId = row[primaryKey];
                          const isSelected = selectedIds.some((id) => String(id) === String(rowId));
                          return (
                            <tr
                              key={String(rowId)}
                              className={`h-[42px] hover:bg-slate-50 transition-colors ${
                                isSelected ? "bg-red-50/70" : "bg-white"
                              }`}
                            >
                              <td
                                className={`px-3 py-2 sticky left-0 z-10 border-r border-slate-100 ${
                                  isSelected ? "bg-red-50" : "bg-white"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Sélectionner ligne ${rowId}`}
                                  className="h-4 w-4 rounded border-gray-300 cursor-pointer"
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(rowId)}
                                />
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap border-r border-slate-100">
                                <div className="flex items-center gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                                    title="Modifier toute la ligne"
                                    onClick={() => openEditRowModal(row)}
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                                    title="Supprimer cette ligne"
                                    onClick={() => openDeleteModal([rowId])}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </td>

                              {visibleColumns.map((col) => {
                                const rawVal = row[col.name];
                                const isInlineActive =
                                  inlineEdit &&
                                  String(inlineEdit.rowId) === String(rowId) &&
                                  inlineEdit.colName === col.name;

                                if (isInlineActive) {
                                  return (
                                    <td key={col.name} className="px-2 py-1 min-w-[180px] border-r border-slate-100">
                                      <div className="flex items-center gap-1">
                                        <Input
                                          autoFocus
                                          value={inlineEdit.value}
                                          onChange={(e) =>
                                            setInlineEdit((prev) =>
                                              prev ? { ...prev, value: e.target.value } : null
                                            )
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                              e.preventDefault();
                                              void saveInlineCell();
                                            } else if (e.key === "Escape") {
                                              setInlineEdit(null);
                                            }
                                          }}
                                          className="h-7 text-xs px-2"
                                          disabled={savingInline}
                                        />
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          className="h-7 w-7 text-emerald-600"
                                          onClick={() => void saveInlineCell()}
                                          disabled={savingInline}
                                          title="Enregistrer (Entrée)"
                                        >
                                          {savingInline ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                          ) : (
                                            <Check className="h-3.5 w-3.5" />
                                          )}
                                        </Button>
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          className="h-7 w-7 text-gray-500"
                                          onClick={() => setInlineEdit(null)}
                                          disabled={savingInline}
                                          title="Annuler (Échap)"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </Button>
                                      </div>
                                    </td>
                                  );
                                }

                                return (
                                  <td
                                    key={col.name}
                                    onDoubleClick={() => {
                                      if (!col.editable) return;
                                      setInlineEdit({
                                        rowId,
                                        colName: col.name,
                                        value: formatCellValue(rawVal, col),
                                      });
                                    }}
                                    title={
                                      col.editable
                                        ? "Double-cliquez pour modifier directement cette cellule"
                                        : undefined
                                    }
                                    className={`px-3 py-2 whitespace-nowrap max-w-[260px] truncate border-r border-slate-100 last:border-r-0 ${
                                      col.editable ? "cursor-text hover:bg-blue-50/40" : "text-slate-600"
                                    }`}
                                  >
                                    {rawVal === null || rawVal === undefined ? (
                                      <span className="text-[11px] italic text-slate-400">NULL</span>
                                    ) : col.isGeometry ? (
                                      <Badge variant="outline" className="font-mono text-[11px] bg-emerald-50 text-emerald-800 border-emerald-200">
                                        {String(rawVal)}
                                      </Badge>
                                    ) : col.name === "color" ? (
                                      <div className="flex items-center gap-2">
                                        <span
                                          className="inline-block h-4 w-5 rounded border border-slate-300 shrink-0"
                                          style={{ backgroundColor: String(rawVal) }}
                                        />
                                        <span className="font-mono text-xs">{String(rawVal)}</span>
                                      </div>
                                    ) : col.name === "type" && hasTypeColumn ? (
                                      <Badge variant="secondary" className="text-xs font-normal">
                                        {renderTypeLabel(String(rawVal))}
                                      </Badge>
                                    ) : isBooleanCol(col) ? (
                                      <Badge variant={rawVal ? "default" : "secondary"} className="text-xs">
                                        {rawVal ? "Oui" : "Non"}
                                      </Badge>
                                    ) : (
                                      <span className={col.isPrimaryKey ? "font-mono font-semibold text-slate-900" : ""}>
                                        {formatCellValue(rawVal, col)}
                                      </span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                        {layerRowsWindow.bottomSpacerHeight > 0 && (
                          <tr aria-hidden="true" className="border-0">
                            <td
                              colSpan={visibleColumns.length + 2}
                              style={{ height: layerRowsWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                            />
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination et légende */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 pt-1">
                    <div>
                      Astuce : double-cliquez sur une cellule modifiable ou utilisez l&apos;icône{" "}
                      <Edit3 className="inline h-3 w-3 text-blue-600" /> pour modifier toute la ligne.
                    </div>
                    <div className="flex items-center gap-2">
                      <span>Lignes / page :</span>
                      <Select
                        value={String(pageSize)}
                        onValueChange={(v) => setPageSize(Number(v))}
                      >
                        <SelectTrigger className="h-8 w-24 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="50">50</SelectItem>
                          <SelectItem value="100">100</SelectItem>
                          <SelectItem value="250">250</SelectItem>
                          <SelectItem value="0">Toutes</SelectItem>
                        </SelectContent>
                      </Select>
                      {pageSize > 0 && totalPages > 1 && (
                        <div className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2 text-xs"
                            disabled={currentPage <= 1}
                            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          >
                            Préc.
                          </Button>
                          <span className="px-2">
                            {currentPage} / {totalPages}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2 text-xs"
                            disabled={currentPage >= totalPages}
                            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                          >
                            Suiv.
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Modale : Modifier une ligne complète */}
      <Dialog open={editRowModalOpen} onOpenChange={setEditRowModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit3 className="h-5 w-5 text-blue-600" />
              Modifier l&apos;enregistrement ({selectedTable} · {primaryKey}=
              {editingRow?.[primaryKey]})
            </DialogTitle>
            <DialogDescription>
              Modifiez les colonnes souhaitées. Laissez vide un champ optionnel pour le passer à NULL.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-2">
            {editableColumns.map((col) => {
              const val = editFormValues[col.name] ?? "";
              return (
                <div key={col.name} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-mono font-semibold flex items-center gap-1.5">
                      {col.name}
                      {!col.nullable && <span className="text-red-500">*</span>}
                    </Label>
                    <div className="flex items-center gap-1">
                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                        {getShortTypeBadge(col)}
                      </Badge>
                      {col.nullable && val !== "" && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditFormValues((prev) => ({ ...prev, [col.name]: "" }))
                          }
                          className="text-[11px] text-slate-400 hover:text-red-600 underline"
                        >
                          NULL
                        </button>
                      )}
                    </div>
                  </div>

                  {col.name === "color" ? (
                    <div className="flex items-center gap-2">
                      <Input
                        type="color"
                        value={/^#[0-9A-Fa-f]{6}$/.test(val) ? val : "#808080"}
                        onChange={(e) =>
                          setEditFormValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                        }
                        className="w-14 h-9 p-1 cursor-pointer"
                      />
                      <Input
                        value={val}
                        placeholder="#808080"
                        onChange={(e) =>
                          setEditFormValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                        }
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  ) : col.name === "statut_chasse" ? (
                    <Select
                      value={val || "__empty__"}
                      onValueChange={(v) =>
                        setEditFormValues((prev) => ({
                          ...prev,
                          [col.name]: v === "__empty__" ? "" : v,
                        }))
                      }
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue placeholder="Choisir un statut" />
                      </SelectTrigger>
                      <SelectContent>
                        {col.nullable && <SelectItem value="__empty__">(NULL / Vide)</SelectItem>}
                        <SelectItem value="open">open (Ouvert)</SelectItem>
                        <SelectItem value="partial">partial (Partiel)</SelectItem>
                        <SelectItem value="closed">closed (Fermé)</SelectItem>
                        <SelectItem value="unknown">unknown (Inconnu)</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : isBooleanCol(col) ? (
                    <Select
                      value={val || "__empty__"}
                      onValueChange={(v) =>
                        setEditFormValues((prev) => ({
                          ...prev,
                          [col.name]: v === "__empty__" ? "" : v,
                        }))
                      }
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue placeholder="Booléen" />
                      </SelectTrigger>
                      <SelectContent>
                        {col.nullable && <SelectItem value="__empty__">(NULL)</SelectItem>}
                        <SelectItem value="true">true (Oui)</SelectItem>
                        <SelectItem value="false">false (Non)</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : col.isJson || col.name === "notes" ? (
                    <Textarea
                      value={val}
                      rows={2}
                      placeholder={col.nullable ? "NULL" : "Obligatoire"}
                      onChange={(e) =>
                        setEditFormValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                      }
                      className="text-xs"
                    />
                  ) : (
                    <Input
                      value={val}
                      placeholder={col.nullable ? "NULL" : "Obligatoire"}
                      onChange={(e) =>
                        setEditFormValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                      }
                      className="h-9 text-sm"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setEditRowModalOpen(false)}
              disabled={savingRow}
            >
              Annuler
            </Button>
            <Button onClick={() => void handleSaveEditRow()} disabled={savingRow}>
              {savingRow ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Enregistrement...
                </>
              ) : (
                "Enregistrer les modifications"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale : Modifier une valeur ou une colonne (ligne spécifique, sélection ou table entière sécurisée) */}
      <Dialog open={bulkColModalOpen} onOpenChange={setBulkColModalOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit3 className="h-5 w-5 text-blue-600 shrink-0" />
              <span>Modifier une colonne ({selectedTable})</span>
            </DialogTitle>
            <DialogDescription>
              Choisissez la portée exacte (une ligne précise, les lignes cochées ou toute la table) avant d&apos;appliquer la modification.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Portée de la modification</Label>
              <Select
                value={bulkColScope}
                onValueChange={(v) => {
                  const next = v as "single" | "selected" | "all";
                  setBulkColScope(next);
                  setBulkConfirmAll(false);
                  if (next === "single") {
                    const rowIdToUse = bulkSingleRowId || (rows[0] ? String(rows[0][primaryKey]) : "");
                    setBulkSingleRowId(rowIdToUse);
                    syncSingleRowInputValue(rowIdToUse, bulkColName);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="single">
                    Une ligne spécifique (recommandé)
                  </SelectItem>
                  {selectedIds.length > 0 && (
                    <SelectItem value="selected">
                      Uniquement les lignes cochées ({selectedIds.length})
                    </SelectItem>
                  )}
                  <SelectItem value="all">
                    Toutes les lignes de la table ({rows.length}) - Action globale
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {bulkColScope === "single" && (
              <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                <Label className="text-xs font-semibold text-emerald-950">
                  Enregistrement cible (seule cette ligne sera modifiée)
                </Label>
                {rows.length > 10 && (
                  <Input
                    value={bulkRowSearch}
                    onChange={(e) => setBulkRowSearch(e.target.value)}
                    placeholder="Filtrer par nom ou ID..."
                    className="h-8 text-xs bg-white"
                  />
                )}
                <Select
                  value={bulkSingleRowId}
                  onValueChange={(v) => {
                    setBulkSingleRowId(v);
                    syncSingleRowInputValue(v, bulkColName);
                  }}
                >
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Sélectionner la ligne à modifier..." />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {rows
                      .filter((r) => {
                        const q = bulkRowSearch.trim().toLowerCase();
                        if (!q) return true;
                        return formatRowDisplayLabel(r).toLowerCase().includes(q);
                      })
                      .slice(0, 200)
                      .map((r) => {
                        const rid = String(r[primaryKey]);
                        return (
                          <SelectItem key={rid} value={rid}>
                            {formatRowDisplayLabel(r)}
                          </SelectItem>
                        );
                      })}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Colonne cible</Label>
              <Select
                value={bulkColName}
                onValueChange={(nextCol) => {
                  setBulkColName(nextCol);
                  const nextMeta = columns.find((c) => c.name === nextCol);
                  if (nextMeta && !nextMeta.nullable) {
                    setBulkColClearNull(false);
                  }
                  if (bulkColScope === "single" && bulkSingleRowId) {
                    syncSingleRowInputValue(bulkSingleRowId, nextCol);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choisir une colonne" />
                </SelectTrigger>
                <SelectContent>
                  {editableColumns.map((col) => (
                    <SelectItem key={col.name} value={col.name}>
                      <span className="font-mono">{col.name}</span>{" "}
                      <span className="text-xs text-muted-foreground">
                        ({getShortTypeBadge(col)}{col.nullable ? "" : " · requis"})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-md border p-3 bg-slate-50">
              <div className="space-y-0.5 pr-3">
                <Label className="text-sm font-medium">Vider la colonne (mettre à NULL)</Label>
                <p className="text-xs text-muted-foreground">
                  {bulkSelectedColMeta && !bulkSelectedColMeta.nullable
                    ? "Indisponible : cette colonne est NOT NULL."
                    : "Efface la valeur de cette colonne uniquement sur la portée choisie."}
                </p>
              </div>
              <Switch
                checked={bulkColClearNull}
                disabled={Boolean(bulkSelectedColMeta && !bulkSelectedColMeta.nullable)}
                onCheckedChange={setBulkColClearNull}
              />
            </div>

            {!bulkColClearNull && (
              <div className="space-y-1.5">
                <Label>Nouvelle valeur</Label>
                <Input
                  value={bulkColValue}
                  onChange={(e) => setBulkColValue(e.target.value)}
                  placeholder={`Valeur pour ${bulkColName || "la colonne"}...`}
                />
              </div>
            )}

            {bulkColScope === "all" && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-2.5 text-xs text-red-900">
                <div className="font-semibold">
                  Attention : action globale sur toutes les {rows.length} ligne(s) de « {selectedTable} »
                </div>
                <p className="leading-relaxed">
                  La colonne <strong className="font-mono">{bulkColName}</strong> sera écrasée avec la même valeur sur l&apos;ensemble de la table.
                  {["name", "nom", "code"].includes(bulkColName.toLowerCase()) && (
                    <> Toutes les zones porteront alors le même nom !</>
                  )}
                </p>
                <label className="flex items-center gap-2 cursor-pointer font-medium text-red-950 pt-1">
                  <input
                    type="checkbox"
                    checked={bulkConfirmAll}
                    onChange={(e) => setBulkConfirmAll(e.target.checked)}
                    className="h-4 w-4 rounded accent-red-600 shrink-0"
                  />
                  <span>Je confirme vouloir écraser les {rows.length} lignes de la table</span>
                </label>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setBulkColModalOpen(false)}
              disabled={savingBulkCol}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              variant={bulkColScope === "all" || bulkColClearNull ? "destructive" : "default"}
              onClick={() => void handleApplyBulkCol()}
              disabled={
                savingBulkCol ||
                !bulkColName ||
                (bulkColScope === "single" && !bulkSingleRowId) ||
                (bulkColScope === "selected" && selectedIds.length === 0) ||
                (bulkColScope === "all" && !bulkConfirmAll)
              }
              className="whitespace-nowrap"
            >
              {savingBulkCol ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Application...
                </>
              ) : bulkColClearNull ? (
                bulkColScope === "single"
                  ? "Vider sur cette ligne"
                  : bulkColScope === "selected"
                    ? `Vider sur ${selectedIds.length} ligne(s)`
                    : `Vider sur ${rows.length} lignes`
              ) : bulkColScope === "single" ? (
                "Enregistrer cette ligne"
              ) : bulkColScope === "selected" ? (
                `Appliquer aux ${selectedIds.length} ligne(s)`
              ) : (
                `Écraser les ${rows.length} lignes`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale : Confirmer suppression d'une ou plusieurs lignes */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" />
              Confirmer la suppression
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-1">
            <p className="text-sm text-gray-700">
              Êtes-vous sûr de vouloir supprimer{" "}
              <strong>{deleteTargetIds.length}</strong> ligne(s) de la table{" "}
              <code className="bg-slate-100 px-1.5 py-0.5 rounded">{selectedTable}</code> ?
            </p>
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700 space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" />
                Action irréversible
              </p>
              <p>
                Les enregistrements et leurs géométries associées seront définitivement retirés de la base de données.
              </p>
            </div>

            {selectedTable === "regions" && (
              <label className="flex items-start gap-2.5 p-3 rounded-md border bg-amber-50/60 border-amber-200 cursor-pointer">
                <Checkbox
                  checked={detachReferencesOnDelete}
                  onCheckedChange={(v) => setDetachReferencesOnDelete(Boolean(v))}
                />
                <div className="text-xs text-amber-900 space-y-0.5">
                  <div className="font-semibold">Détacher les départements liés</div>
                  <div>
                    Met <code>departements.region_id</code> à <code>NULL</code> pour éviter un blocage par clé étrangère.
                  </div>
                </div>
              </label>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={deletingRows}
            >
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleConfirmDeleteRows()}
              disabled={deletingRows}
            >
              {deletingRows ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Suppression...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4 mr-2" />
                  Supprimer définitivement
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale : Vider complètement la table */}
      <Dialog open={truncateDialogOpen} onOpenChange={setTruncateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Eraser className="h-5 w-5" />
              Vider complètement la table « {selectedTable} »
            </DialogTitle>
            <DialogDescription>
              Cette opération supprimera l&apos;intégralité des <strong>{rows.length}</strong>{" "}
              enregistrement(s) de la table.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" />
                Attention : Suppression totale de la table
              </p>
              <p>
                Toutes les entités et géométries de <strong>{selectedTable}</strong> seront effacées. Idéal pour repartir sur un import shapefile propre.
              </p>
            </div>

            <label className="flex items-center justify-between p-2.5 rounded border bg-slate-50 cursor-pointer">
              <span className="text-xs font-medium text-slate-700">
                Réinitialiser le compteur d&apos;ID à 1 (RESTART IDENTITY)
              </span>
              <Switch
                checked={truncateRestartIdentity}
                onCheckedChange={setTruncateRestartIdentity}
              />
            </label>

            {selectedTable === "regions" && (
              <label className="flex items-center justify-between p-2.5 rounded border bg-amber-50/70 border-amber-200 cursor-pointer">
                <span className="text-xs font-medium text-amber-900">
                  Détacher <code>departements.region_id</code> avant de vider
                </span>
                <Switch
                  checked={truncateDetachRefs}
                  onCheckedChange={setTruncateDetachRefs}
                />
              </label>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Tapez <code className="bg-red-100 text-red-700 px-1.5 py-0.5 rounded">VIDER</code> pour confirmer :
              </Label>
              <Input
                value={truncateConfirmText}
                onChange={(e) => setTruncateConfirmText(e.target.value)}
                placeholder="VIDER"
                className="uppercase"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setTruncateDialogOpen(false)}
              disabled={truncatingTable}
            >
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleConfirmTruncate()}
              disabled={truncatingTable || truncateConfirmText.trim().toUpperCase() !== "VIDER"}
            >
              {truncatingTable ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Vidage en cours...
                </>
              ) : (
                <>
                  <Eraser className="h-4 w-4 mr-2" />
                  Vider toute la table
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
