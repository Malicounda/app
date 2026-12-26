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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Eye,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Search,
  Server,
  Table2,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import DbRowViewModal from "./DbRowViewModal";

interface TreeTableItem {
  schema: string;
  name: string;
  approxRows: number;
  totalBytes: number;
  totalSizePretty: string;
  columnCount: number;
  protectedFromTruncate: boolean;
  preservesSuperAdmins?: boolean;
}

interface TreeSchemaItem {
  name: string;
  tableCount: number;
  tables: TreeTableItem[];
}

interface DatabaseTreeResponse {
  databaseName: string;
  postgresVersion: string;
  totalSizeBytes: number;
  totalSizePretty: string;
  totalTables: number;
  totalApproxRows: number;
  schemas: TreeSchemaItem[];
}

interface TableColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  isNullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
}

interface TableIndexMeta {
  name: string;
  isUnique: boolean;
  isPrimary: boolean;
  definition: string;
}

interface TableForeignKeyMeta {
  columnName: string;
  foreignSchema: string;
  foreignTable: string;
  foreignColumn: string;
}

interface TableDetailResponse {
  schema: string;
  table: string;
  protectedFromTruncate: boolean;
  preservesSuperAdmins?: boolean;
  protectedPrimaryKeyValues?: Array<string | number>;
  totalRows: number;
  filteredRows: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sizePretty: string;
  tableSizePretty: string;
  indexSizePretty: string;
  columns: TableColumnMeta[];
  indexes: TableIndexMeta[];
  foreignKeys: TableForeignKeyMeta[];
  rows: Record<string, unknown>[];
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") {
    try {
      const s = JSON.stringify(value);
      return s.length > 140 ? `${s.slice(0, 140)}...` : s;
    } catch {
      return String(value);
    }
  }
  const s = String(value);
  return s.length > 140 ? `${s.slice(0, 140)}...` : s;
}

export default function DatabaseExplorerPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [treeSearch, setTreeSearch] = useState("");
  const [expandedDb, setExpandedDb] = useState(true);
  const [expandedSchemas, setExpandedSchemas] = useState<Record<string, boolean>>({ public: true });
  const [selectedTable, setSelectedTable] = useState<{ schema: string; table: string } | null>(null);
  const [checkedTables, setCheckedTables] = useState<Set<string>>(new Set());

  const [rowSearchInput, setRowSearchInput] = useState("");
  const [rowSearch, setRowSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortBy, setSortBy] = useState<string>("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [activeSubTab, setActiveSubTab] = useState<"data" | "structure">("data");

  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  // Sélection ciblée de lignes pour suppression (avec effet cascade)
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [deleteRowsModalOpen, setDeleteRowsModalOpen] = useState(false);
  const [pendingDeleteValues, setPendingDeleteValues] = useState<Array<string | number>>([]);
  const [pendingDeletePreviews, setPendingDeletePreviews] = useState<string[]>([]);
  const [deleteRowsCascade, setDeleteRowsCascade] = useState(true);

  // Modale de synthèse DB (déplacée dans la barre d'actions supérieure)
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);

  // Mode View pour photos, géométries, documents & pièces jointes
  const [rowViewTarget, setRowViewTarget] = useState<{
    pkCol: string;
    pkVal: string;
    focusColumn?: string | null;
  } | null>(null);

  const isViewableCell = (col: TableColumnMeta, val: unknown): boolean => {
    if (val === null || val === undefined) return false;
    if (col.udtName === "geometry" || col.udtName === "geography") return true;
    if (col.udtName === "bytea") return true;
    if (typeof val === "string") {
      const s = val.trim();
      if (
        s.startsWith("<binary ") ||
        s.startsWith("data:") ||
        s.startsWith("s3://") ||
        s.startsWith("/uploads/") ||
        /^https?:\/\/.+\.(png|jpe?g|webp|gif|svg|pdf|docx?|xlsx?)(\?.*)?$/i.test(s)
      ) {
        return true;
      }
      if (
        /photo|image|avatar|signature|geom|doc|file|piece|pdf|blob|attachment|justif|cni|passeport/i.test(
          col.name
        ) &&
        s.length > 40
      ) {
        return true;
      }
    }
    if (typeof val === "object") return true;
    return false;
  };

  // Modale de vidage sécurisé (TRUNCATE / purge complète)
  const [truncateModalOpen, setTruncateModalOpen] = useState(false);
  const [confirmTableInput, setConfirmTableInput] = useState("");
  const [restartIdentity, setRestartIdentity] = useState(true);
  const [cascadeTruncate, setCascadeTruncate] = useState(false);

  const treeQuery = useQuery<DatabaseTreeResponse>({
    queryKey: ["/api/superadmin/database/tree"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/superadmin/database/tree");
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Erreur ${res.status}`);
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.schemas)) {
        throw new Error("Réponse incomplète du serveur pour l'arborescence de la base.");
      }
      return data as DatabaseTreeResponse;
    },
    staleTime: 30_000,
  });

  const tableDetailQuery = useQuery<TableDetailResponse>({
    queryKey: [
      "/api/superadmin/database/table",
      selectedTable?.schema,
      selectedTable?.table,
      page,
      pageSize,
      rowSearch,
      sortBy,
      sortDir,
    ],
    enabled: Boolean(selectedTable),
    queryFn: async () => {
      if (!selectedTable) throw new Error("Aucune table sélectionnée");
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (rowSearch) params.set("search", rowSearch);
      if (sortBy) {
        params.set("sortBy", sortBy);
        params.set("sortDir", sortDir);
      }
      const res = await authenticatedFetch(
        `/api/superadmin/database/tables/${encodeURIComponent(selectedTable.schema)}/${encodeURIComponent(selectedTable.table)}?${params.toString()}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Erreur ${res.status}`);
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows)) {
        throw new Error("Réponse incomplète du serveur pour les détails de la table.");
      }
      return data as TableDetailResponse;
    },
  });

  const tree = treeQuery.data;
  const detail = tableDetailQuery.data;

  const dbRowsWindow = useVirtualTableWindow(detail?.rows ?? [], {
    rowHeight: 36,
    viewportHeight: 520,
    overscan: 12,
    threshold: 40,
    resetKey: `${selectedTable?.schema || ""}.${selectedTable?.table || ""}|${page}|${pageSize}|${rowSearch}|${sortBy}|${sortDir}`,
  });

  const pkColumn = useMemo(() => {
    if (!detail) return null;
    return detail.columns.find((c) => c.isPrimaryKey)?.name || null;
  }, [detail]);

  const protectedPkSet = useMemo(() => {
    return new Set((detail?.protectedPrimaryKeyValues ?? []).map((v) => String(v)));
  }, [detail?.protectedPrimaryKeyValues]);

  const canDeleteRows = Boolean(pkColumn && detail && !detail.protectedFromTruncate);

  const deletableRowsOnPage = useMemo(() => {
    if (!detail || !pkColumn || !canDeleteRows) return [];
    return detail.rows.filter((row) => {
      const val = row[pkColumn];
      return val !== null && val !== undefined && !protectedPkSet.has(String(val));
    });
  }, [detail, pkColumn, canDeleteRows, protectedPkSet]);

  const allDeletableSelectedOnPage =
    deletableRowsOnPage.length > 0 &&
    pkColumn !== null &&
    deletableRowsOnPage.every((r) => selectedRowKeys.has(String(r[pkColumn])));

  const truncateMutation = useMutation({
    mutationFn: async () => {
      if (!selectedTable) throw new Error("Aucune table sélectionnée");
      const res = await authenticatedFetch(
        `/api/superadmin/database/tables/${encodeURIComponent(selectedTable.schema)}/${encodeURIComponent(selectedTable.table)}/truncate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmTableName: confirmTableInput.trim(),
            restartIdentity,
            cascade: cascadeTruncate,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `Échec du vidage (HTTP ${res.status})`);
      }
      return data;
    },
    onSuccess: (data) => {
      toast({
        title: "Table vidée",
        description: data?.message || "Le contenu de la table a été supprimé.",
      });
      setTruncateModalOpen(false);
      setConfirmTableInput("");
      setCascadeTruncate(false);
      setSelectedRowKeys(new Set());
      setPage(1);
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/database/tree"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/database/table"] });
    },
    onError: (err: Error) => {
      toast({
        title: "Impossible de vider la table",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const deleteRowsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedTable || !pkColumn || pendingDeleteValues.length === 0) {
        throw new Error("Aucune ligne sélectionnée.");
      }
      const res = await authenticatedFetch(
        `/api/superadmin/database/tables/${encodeURIComponent(selectedTable.schema)}/${encodeURIComponent(selectedTable.table)}/delete-rows`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            primaryKeyColumn: pkColumn,
            values: pendingDeleteValues,
            cascade: deleteRowsCascade,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `Échec de la suppression (HTTP ${res.status})`);
      }
      return data;
    },
    onSuccess: (data) => {
      toast({
        title: "Suppression effectuée",
        description: data?.message || "Ligne(s) supprimée(s) avec succès.",
      });
      setDeleteRowsModalOpen(false);
      setPendingDeleteValues([]);
      setPendingDeletePreviews([]);
      setSelectedRowKeys(new Set());
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/database/tree"] });
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/database/table"] });
    },
    onError: (err: Error) => {
      toast({
        title: "Impossible de supprimer",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const filteredSchemas = useMemo(() => {
    const schemas = Array.isArray(tree?.schemas) ? tree.schemas : [];
    const q = treeSearch.trim().toLowerCase();
    if (!q) return schemas;
    return schemas
      .map((s) => ({
        ...s,
        tables: (Array.isArray(s?.tables) ? s.tables : []).filter(
          (t) => t.name.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
        ),
      }))
      .filter((s) => s.tables.length > 0);
  }, [tree, treeSearch]);

  const topTablesBySize = useMemo(() => {
    const schemas = Array.isArray(tree?.schemas) ? tree.schemas : [];
    return schemas
      .flatMap((s) => (Array.isArray(s?.tables) ? s.tables : []))
      .sort((a, b) => (b.totalBytes || 0) - (a.totalBytes || 0))
      .slice(0, 12);
  }, [tree]);

  const handleBackToOverview = () => {
    setSelectedTable(null);
    setSelectedRowKeys(new Set());
    setRowSearch("");
    setRowSearchInput("");
    setPage(1);
  };

  const handleSelectTable = (schema: string, table: string) => {
    setSelectedTable({ schema, table });
    setSelectedRowKeys(new Set());
    setPage(1);
    setRowSearch("");
    setRowSearchInput("");
    setSortBy("");
    setSortDir("desc");
    setActiveSubTab("data");
  };

  const toggleCheckedTable = (fqtn: string) => {
    setCheckedTables((prev) => {
      const next = new Set(prev);
      if (next.has(fqtn)) next.delete(fqtn);
      else next.add(fqtn);
      return next;
    });
  };

  const toggleRowSelection = (pkStr: string) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(pkStr)) next.delete(pkStr);
      else next.add(pkStr);
      return next;
    });
  };

  const toggleAllRowsOnPage = () => {
    if (!pkColumn) return;
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (allDeletableSelectedOnPage) {
        for (const r of deletableRowsOnPage) next.delete(String(r[pkColumn]));
      } else {
        for (const r of deletableRowsOnPage) next.add(String(r[pkColumn]));
      }
      return next;
    });
  };

  const buildRowPreviewLabel = (row: Record<string, unknown>, pkVal: unknown): string => {
    const labelCol =
      row.username ??
      row.email ??
      row.name ??
      row.nom ??
      row.title ??
      row.code ??
      row.permit_number ??
      null;
    const base = `${pkColumn}=${String(pkVal)}`;
    return labelCol ? `${base} (${String(labelCol).slice(0, 40)})` : base;
  };

  const openSingleRowDelete = (row: Record<string, unknown>) => {
    if (!pkColumn) return;
    const pkVal = row[pkColumn];
    if (pkVal === null || pkVal === undefined) return;
    const typedVal = typeof pkVal === "number" ? pkVal : String(pkVal);
    setPendingDeleteValues([typedVal]);
    setPendingDeletePreviews([buildRowPreviewLabel(row, pkVal)]);
    setDeleteRowsCascade(true);
    setDeleteRowsModalOpen(true);
  };

  const openBulkRowDelete = () => {
    if (!detail || !pkColumn || selectedRowKeys.size === 0) return;
    const values: Array<string | number> = [];
    const previews: string[] = [];
    for (const row of detail.rows) {
      const pkVal = row[pkColumn];
      if (pkVal === null || pkVal === undefined) continue;
      if (selectedRowKeys.has(String(pkVal)) && !protectedPkSet.has(String(pkVal))) {
        values.push(typeof pkVal === "number" ? pkVal : String(pkVal));
        previews.push(buildRowPreviewLabel(row, pkVal));
      }
    }
    if (values.length === 0) return;
    setPendingDeleteValues(values);
    setPendingDeletePreviews(previews);
    setDeleteRowsCascade(true);
    setDeleteRowsModalOpen(true);
  };

  const toggleSort = (colName: string) => {
    if (sortBy === colName) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(colName);
      setSortDir("asc");
    }
    setPage(1);
    setSelectedRowKeys(new Set());
  };

  const triggerDownload = async (url: string, fallbackFilename: string, key: string) => {
    if (downloadingKey) return;
    setDownloadingKey(key);
    try {
      const res = await authenticatedFetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Erreur HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") || "";
      const match = cd.match(/filename="?([^"]+)"?/i);
      const filename = match?.[1] || fallbackFilename;
      const objUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(objUrl);
      toast({
        title: "Téléchargement lancé",
        description: filename,
      });
    } catch (err: any) {
      toast({
        title: "Erreur de téléchargement",
        description: err?.message || "Impossible d'exporter les données.",
        variant: "destructive",
      });
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleExportTable = (format: "csv" | "json" | "sql") => {
    if (!selectedTable) return;
    const url = `/api/superadmin/database/tables/${encodeURIComponent(selectedTable.schema)}/${encodeURIComponent(selectedTable.table)}/export?format=${format}`;
    triggerDownload(url, `${selectedTable.schema}_${selectedTable.table}.${format}`, `table-${format}`);
  };

  const handleExportGlobal = (format: "sql" | "json", onlySelected = false) => {
    const params = new URLSearchParams({ format });
    if (onlySelected && checkedTables.size > 0) {
      params.set("tables", Array.from(checkedTables).join(","));
    }
    const url = `/api/superadmin/database/export-all?${params.toString()}`;
    const tag = onlySelected ? "selection" : "full";
    triggerDownload(url, `${tree?.databaseName || "scodi"}_${tag}.${format}`, `${tag}-${format}`);
  };

  return (
    <div className="w-full px-2 sm:px-4 py-2.5 sm:py-3 space-y-3">
      {/* Barre supérieure épurée : métadonnées DB + actions d'export global */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs sm:text-sm text-muted-foreground truncate">
            {tree
              ? `${tree.databaseName} · ${tree.postgresVersion} · ${tree.totalTables} table(s) · ${tree.totalSizePretty}`
              : "Chargement du catalogue PostgreSQL..."}
          </p>

          {/* Fil d'Ariane cliquable avec soulignement jaune sur la position active */}
          <nav aria-label="Fil d'Ariane" className="flex flex-wrap items-center gap-1.5 text-xs pt-0.5">
            <button
              type="button"
              onClick={handleBackToOverview}
              className={`inline-flex items-center px-1 py-0.5 transition-colors border-b-2 ${
                !selectedTable
                  ? "border-amber-400 text-foreground font-semibold"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-amber-300/60"
              }`}
            >
              <span>Vue globale (Tables principales)</span>
            </button>

            {selectedTable && (
              <>
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/70" />
                <span className="text-muted-foreground font-mono">{selectedTable.schema}</span>
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/70" />
                <span className="font-mono font-semibold text-foreground border-b-2 border-amber-400 pb-0.5">
                  {selectedTable.table}
                </span>
              </>
            )}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {checkedTables.size > 0 && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={Boolean(downloadingKey)}
                onClick={() => handleExportGlobal("sql", true)}
                className="gap-1.5 border-teal-500/50 text-teal-400 hover:bg-teal-500/10"
              >
                {downloadingKey === "selection-sql" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileCode2 className="h-4 w-4" />
                )}
                Exporter sélection ({checkedTables.size}) SQL
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={Boolean(downloadingKey)}
                onClick={() => handleExportGlobal("json", true)}
                className="gap-1.5"
              >
                {downloadingKey === "selection-json" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileJson className="h-4 w-4" />
                )}
                Sélection JSON
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCheckedTables(new Set())}
                className="text-xs"
              >
                Effacer ({checkedTables.size})
              </Button>
            </>
          )}

          <Button
            variant="outline"
            size="sm"
            disabled={treeQuery.isLoading}
            onClick={() => setSummaryModalOpen(true)}
            className="gap-1.5"
            title="Voir les statistiques de la base (tables, taille disque, lignes estimées)"
          >
            <BarChart3 className="h-4 w-4 text-teal-600" />
            Synthèse DB
          </Button>

          <Button
            variant="default"
            size="sm"
            disabled={Boolean(downloadingKey) || treeQuery.isLoading}
            onClick={() => handleExportGlobal("sql", false)}
            className="gap-1.5 bg-teal-600 hover:bg-teal-700 text-white"
          >
            {downloadingKey === "full-sql" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Dump SQL complet
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(downloadingKey) || treeQuery.isLoading}
            onClick={() => handleExportGlobal("json", false)}
            className="gap-1.5"
          >
            {downloadingKey === "full-json" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileJson className="h-4 w-4" />
            )}
            Tout en JSON
          </Button>
        </div>
      </div>

      {/* Mise en page pleine largeur responsive : Arborescence à gauche + Inspecteur à droite */}
      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-3 items-start w-full">
        {/* Volet Arborescence PostgreSQL */}
        <Card className="overflow-hidden w-full">
          <CardHeader className="p-3 pb-2.5 border-b border-border/60 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Server className="h-4 w-4 text-teal-400" />
                Navigateur d&apos;objets
              </CardTitle>
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                {tree?.totalTables ?? 0} tables
              </Badge>
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                placeholder="Filtrer une table..."
                className="pl-8 h-8 text-xs"
              />
            </div>
          </CardHeader>

          <CardContent className="p-2 max-h-[68vh] lg:max-h-[calc(100vh-14.5rem)] overflow-y-auto text-xs select-none">
            {treeQuery.isLoading ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Chargement du catalogue...
              </div>
            ) : treeQuery.isError ? (
              <div className="p-3 text-destructive text-xs">
                {(treeQuery.error as Error)?.message || "Erreur de chargement."}
              </div>
            ) : (
              <div className="space-y-1">
                {/* Noeud racine Base de données (clic sur le nom = retour Vue globale) */}
                <div className="w-full flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-muted/70">
                  <button
                    type="button"
                    onClick={() => setExpandedDb((v) => !v)}
                    className="p-0.5 text-muted-foreground hover:text-foreground"
                    aria-label="Déplier ou replier la base"
                  >
                    {expandedDb ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToOverview}
                    className="flex items-center gap-1.5 flex-1 min-w-0 font-semibold text-left"
                    title="Revenir à la vue globale (Tables principales)"
                  >
                    <Database className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                    <span className="truncate">{tree?.databaseName || "scodi_prod"}</span>
                    <span className="ml-auto text-[10px] text-muted-foreground font-normal">
                      {tree?.totalSizePretty}
                    </span>
                  </button>
                </div>

                {/* Noeuds Schémas */}
                {expandedDb && (
                  <div className="pl-3 space-y-1 border-l border-border/50 ml-3">
                    {filteredSchemas.map((schemaObj) => {
                      const isSchemaOpen = expandedSchemas[schemaObj.name] ?? true;
                      return (
                        <div key={schemaObj.name} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSchemas((prev) => ({
                                ...prev,
                                [schemaObj.name]: !isSchemaOpen,
                              }))
                            }
                            className="w-full flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-muted/70 font-medium text-left"
                          >
                            {isSchemaOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span className="truncate">{schemaObj.name}</span>
                            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
                              ({schemaObj.tables.length})
                            </span>
                          </button>

                          {/* Liste des Tables du schéma */}
                          {isSchemaOpen && (
                            <div className="pl-2.5 space-y-0.5 border-l border-border/40 ml-3">
                              {schemaObj.tables.map((tbl) => {
                                const fqtn = `${tbl.schema}.${tbl.name}`;
                                const isActive =
                                  selectedTable?.schema === tbl.schema &&
                                  selectedTable?.table === tbl.name;
                                const isChecked = checkedTables.has(fqtn);
                                return (
                                  <div
                                    key={fqtn}
                                    className={`group flex items-center gap-1.5 px-1.5 py-1 rounded-md transition-colors ${
                                      isActive
                                        ? "bg-teal-500/15 text-teal-400 border border-teal-500/35 font-semibold"
                                        : "hover:bg-muted/60 border border-transparent"
                                    }`}
                                  >
                                    <Checkbox
                                      checked={isChecked}
                                      onCheckedChange={() => toggleCheckedTable(fqtn)}
                                      aria-label={`Sélectionner ${fqtn} pour export`}
                                      className="h-3.5 w-3.5 shrink-0"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleSelectTable(tbl.schema, tbl.name)}
                                      className="flex items-center gap-1.5 flex-1 min-w-0 text-left py-0.5"
                                      title={`${fqtn} · ${tbl.approxRows.toLocaleString("fr-FR")} lignes · ${tbl.totalSizePretty}`}
                                    >
                                      <Table2
                                        className={`h-3.5 w-3.5 shrink-0 ${
                                          isActive ? "text-teal-400" : "text-sky-400/80"
                                        }`}
                                      />
                                      <span className="truncate">{tbl.name}</span>
                                      {tbl.protectedFromTruncate && (
                                        <Lock
                                          className="h-3 w-3 shrink-0 text-amber-400/80"
                                          aria-label="Table système protégée"
                                        />
                                      )}
                                      <span className="ml-auto text-[10px] text-muted-foreground tabular-nums shrink-0 pl-1">
                                        {tbl.approxRows.toLocaleString("fr-FR")}
                                      </span>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {filteredSchemas.length === 0 && (
                      <p className="px-2 py-4 text-center text-muted-foreground">
                        Aucune table ne correspond à &quot;{treeSearch}&quot;.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Panneau droit pleine largeur : Vue globale alignée ou Inspecteur de la table sélectionnée */}
        <div className="space-y-3 min-w-0 w-full">
          {!selectedTable ? (
            <div className="space-y-3">
              {/* Accès rapide aux plus grosses tables (aligné avec le Navigateur d'objets) */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Tables principales par volume disque</CardTitle>
                  <CardDescription>
                    Sélectionnez une table dans l&apos;arborescence de gauche ou ci-dessous pour inspecter ses lignes, supprimer des entrées ciblées, l&apos;exporter ou la vider.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
                          <th className="py-2 px-3">Table</th>
                          <th className="py-2 px-3 text-right">Colonnes</th>
                          <th className="py-2 px-3 text-right">Lignes (est.)</th>
                          <th className="py-2 px-3 text-right">Taille disque</th>
                          <th className="py-2 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {topTablesBySize.map((t) => (
                          <tr
                            key={`${t.schema}.${t.name}`}
                            className="border-b border-border/40 hover:bg-muted/40 transition-colors"
                          >
                            <td className="py-2 px-3 font-mono text-xs">
                              <span className="text-muted-foreground">{t.schema}.</span>
                              <span className="font-semibold">{t.name}</span>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-xs">{t.columnCount}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-xs">
                              {t.approxRows.toLocaleString("fr-FR")}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-xs">{t.totalSizePretty}</td>
                            <td className="py-2 px-3 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => handleSelectTable(t.schema, t.name)}
                              >
                                Ouvrir
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
            <Card className="overflow-hidden w-full">
              {/* En-tête de la table sélectionnée */}
              <CardHeader className="p-3.5 sm:p-4 border-b border-border/60 space-y-2.5">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleBackToOverview}
                        className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                        title="Retour à la vue globale des tables"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Tables
                      </Button>
                      <Table2 className="h-4 w-4 text-teal-400 shrink-0" />
                      <CardTitle className="text-base sm:text-lg font-mono truncate">
                        {selectedTable.schema}.{selectedTable.table}
                      </CardTitle>
                      {detail && (
                        <>
                          <Badge variant="secondary" className="text-xs tabular-nums">
                            {detail.totalRows.toLocaleString("fr-FR")} ligne(s)
                          </Badge>
                          <Badge variant="outline" className="text-xs tabular-nums">
                            {detail.columns.length} col. · {detail.sizePretty}
                          </Badge>
                        </>
                      )}
                      {detail?.protectedFromTruncate && (
                        <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-400 gap-1">
                          <Lock className="h-3 w-3" />
                          Verrouillée (PostgreSQL)
                        </Badge>
                      )}
                      {detail?.preservesSuperAdmins && (
                        <Badge variant="outline" className="text-xs border-emerald-500/50 text-emerald-400 gap-1">
                          <Lock className="h-3 w-3" />
                          Super Admins préservés
                        </Badge>
                      )}
                    </div>
                    {detail && (
                      <CardDescription className="text-xs mt-1">
                        Données : {detail.tableSizePretty} · Index : {detail.indexSizePretty} ({detail.indexes.length} index)
                      </CardDescription>
                    )}
                  </div>

                  {/* Barre d'exports spécifiques & Vidage sécurisé */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(downloadingKey)}
                      onClick={() => handleExportTable("csv")}
                      className="h-8 text-xs gap-1.5"
                    >
                      {downloadingKey === "table-csv" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(downloadingKey)}
                      onClick={() => handleExportTable("json")}
                      className="h-8 text-xs gap-1.5"
                    >
                      {downloadingKey === "table-json" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileJson className="h-3.5 w-3.5 text-sky-400" />
                      )}
                      JSON
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(downloadingKey)}
                      onClick={() => handleExportTable("sql")}
                      className="h-8 text-xs gap-1.5"
                    >
                      {downloadingKey === "table-sql" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileCode2 className="h-3.5 w-3.5 text-amber-400" />
                      )}
                      SQL
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={Boolean(detail?.protectedFromTruncate) || tableDetailQuery.isLoading}
                      title={
                        detail?.protectedFromTruncate
                          ? "Table système critique protégée contre le vidage"
                          : "Vider toutes les lignes de cette table (confirmation requise)"
                      }
                      onClick={() => {
                        setConfirmTableInput("");
                        setRestartIdentity(true);
                        setCascadeTruncate(false);
                        setTruncateModalOpen(true);
                      }}
                      className="h-8 text-xs gap-1.5"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Vider la table
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-3.5 sm:p-4 space-y-3">
                <Tabs
                  value={activeSubTab}
                  onValueChange={(v) => setActiveSubTab(v as "data" | "structure")}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
                    <TabsList>
                      <TabsTrigger value="data" className="text-xs gap-1.5">
                        <Table2 className="h-3.5 w-3.5" />
                        Données ({detail?.filteredRows?.toLocaleString("fr-FR") ?? 0})
                      </TabsTrigger>
                      <TabsTrigger value="structure" className="text-xs gap-1.5">
                        <KeyRound className="h-3.5 w-3.5" />
                        Structure et Index ({detail?.columns.length ?? 0})
                      </TabsTrigger>
                    </TabsList>

                    {activeSubTab === "data" && (
                      <div className="flex flex-wrap items-center gap-2">
                        {canDeleteRows && selectedRowKeys.size > 0 && (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            onClick={openBulkRowDelete}
                            className="h-8 text-xs gap-1.5"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Supprimer ({selectedRowKeys.size})
                          </Button>
                        )}

                        <form
                          className="flex items-center gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            setRowSearch(rowSearchInput.trim());
                            setSelectedRowKeys(new Set());
                            setPage(1);
                          }}
                        >
                          <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                              value={rowSearchInput}
                              onChange={(e) => setRowSearchInput(e.target.value)}
                              placeholder="Rechercher dans la table..."
                              className="pl-8 h-8 text-xs w-44 sm:w-56"
                            />
                          </div>
                          <Button type="submit" variant="secondary" size="sm" className="h-8 text-xs">
                            Filtrer
                          </Button>
                          {rowSearch && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => {
                                setRowSearchInput("");
                                setRowSearch("");
                                setSelectedRowKeys(new Set());
                                setPage(1);
                              }}
                            >
                              Effacer
                            </Button>
                          )}
                        </form>

                        <Select
                          value={String(pageSize)}
                          onValueChange={(v) => {
                            setPageSize(Number(v));
                            setSelectedRowKeys(new Set());
                            setPage(1);
                          }}
                        >
                          <SelectTrigger className="w-[95px] h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="25">25 / page</SelectItem>
                            <SelectItem value="50">50 / page</SelectItem>
                            <SelectItem value="100">100 / page</SelectItem>
                            <SelectItem value="200">200 / page</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>

                  {/* Onglet Données */}
                  <TabsContent value="data" className="mt-0 space-y-3">
                    {tableDetailQuery.isLoading ? (
                      <div className="flex items-center justify-center py-14 text-muted-foreground gap-2">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Chargement des lignes...
                      </div>
                    ) : tableDetailQuery.isError ? (
                      <div className="p-6 text-center text-destructive text-sm">
                        {(tableDetailQuery.error as Error)?.message || "Erreur de chargement."}
                      </div>
                    ) : detail && detail.rows.length === 0 ? (
                      <div className="py-12 text-center text-muted-foreground text-sm border border-dashed rounded-lg">
                        {rowSearch
                          ? `Aucune ligne ne correspond au filtre "${rowSearch}".`
                          : "Cette table est actuellement vide (0 ligne)."}
                      </div>
                    ) : detail ? (
                      <>
                        <div
                          ref={dbRowsWindow.scrollRef}
                          onScroll={dbRowsWindow.onScroll}
                          className="overflow-auto border border-border/60 rounded-lg max-h-[60vh] lg:max-h-[calc(100vh-21rem)]"
                        >
                          <table className="w-max min-w-full table-fixed text-xs border-collapse">
                            <colgroup>
                              {canDeleteRows && <col className="w-[38px]" />}
                              {detail.columns.map((col) => (
                                <col key={col.name} className="w-[180px]" />
                              ))}
                              {pkColumn && <col className="w-[82px]" />}
                            </colgroup>
                            <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur border-b border-border/70">
                              <tr>
                                {canDeleteRows && (
                                  <th className="w-9 px-2.5 py-2 text-center border-r border-border/40">
                                    <Checkbox
                                      checked={allDeletableSelectedOnPage}
                                      disabled={deletableRowsOnPage.length === 0}
                                      onCheckedChange={toggleAllRowsOnPage}
                                      aria-label="Sélectionner toutes les lignes de cette page"
                                      className="h-3.5 w-3.5"
                                    />
                                  </th>
                                )}
                                {detail.columns.map((col) => {
                                  const isSorted = sortBy === col.name;
                                  return (
                                    <th
                                      key={col.name}
                                      className="text-left font-semibold px-3 py-2 whitespace-nowrap border-r border-border/40 last:border-r-0"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => toggleSort(col.name)}
                                        className="inline-flex items-center gap-1 hover:text-teal-400 transition-colors"
                                        title={`Trier par ${col.name} (${col.dataType})`}
                                      >
                                        {col.isPrimaryKey && (
                                          <KeyRound className="h-3 w-3 text-amber-400 shrink-0" />
                                        )}
                                        <span className="font-mono">{col.name}</span>
                                        {isSorted ? (
                                          sortDir === "asc" ? (
                                            <ArrowUp className="h-3 w-3 text-teal-400" />
                                          ) : (
                                            <ArrowDown className="h-3 w-3 text-teal-400" />
                                          )
                                        ) : (
                                          <ArrowUpDown className="h-3 w-3 opacity-35" />
                                        )}
                                      </button>
                                      <div className="text-[10px] font-normal text-muted-foreground font-mono">
                                        {col.udtName}
                                      </div>
                                    </th>
                                  );
                                })}
                                {pkColumn && (
                                  <th className="w-20 px-2 py-2 text-center sticky right-0 bg-muted/95 backdrop-blur border-l border-border/50">
                                    Actions
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {dbRowsWindow.topSpacerHeight > 0 && (
                                <tr aria-hidden="true" className="border-0">
                                  <td
                                    colSpan={detail.columns.length + (canDeleteRows ? 1 : 0) + (pkColumn ? 1 : 0)}
                                    style={{ height: dbRowsWindow.topSpacerHeight, padding: 0, border: 0 }}
                                  />
                                </tr>
                              )}
                              {dbRowsWindow.visibleItems.map((row, idx) => {
                                const pkVal = pkColumn ? row[pkColumn] : null;
                                const pkStr = pkVal !== null && pkVal !== undefined ? String(pkVal) : "";
                                const isProtectedRow = Boolean(pkStr && protectedPkSet.has(pkStr));
                                const isRowSelected = Boolean(pkStr && selectedRowKeys.has(pkStr));
                                return (
                                  <tr
                                    key={pkStr || dbRowsWindow.startIndex + idx}
                                    className={`h-[36px] border-b border-border/40 transition-colors ${
                                      isRowSelected ? "bg-destructive/10" : "hover:bg-muted/40"
                                    }`}
                                  >
                                    {canDeleteRows && (
                                      <td className="px-2.5 py-1.5 text-center border-r border-border/30">
                                        {isProtectedRow ? (
                                          <Lock
                                            className="h-3.5 w-3.5 text-emerald-500 mx-auto"
                                            aria-label="Compte Super Admin protégé"
                                          />
                                        ) : (
                                          <Checkbox
                                            checked={isRowSelected}
                                            disabled={!pkStr}
                                            onCheckedChange={() => pkStr && toggleRowSelection(pkStr)}
                                            aria-label={`Sélectionner la ligne ${pkStr}`}
                                            className="h-3.5 w-3.5"
                                          />
                                        )}
                                      </td>
                                    )}
                                    {detail.columns.map((col) => {
                                      const val = row[col.name];
                                      const isNull = val === null || val === undefined;
                                      const viewable = Boolean(pkColumn && pkStr && isViewableCell(col, val));
                                      return (
                                        <td
                                          key={col.name}
                                          className="px-3 py-1.5 font-mono max-w-[280px] truncate border-r border-border/30 last:border-r-0"
                                          title={
                                            isNull
                                              ? "NULL"
                                              : typeof val === "object"
                                                ? JSON.stringify(val)
                                                : String(val)
                                          }
                                        >
                                          {isNull ? (
                                            <span className="italic text-muted-foreground/60">NULL</span>
                                          ) : typeof val === "boolean" ? (
                                            <span
                                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                                val
                                                  ? "bg-emerald-500/15 text-emerald-400"
                                                  : "bg-rose-500/15 text-rose-400"
                                              }`}
                                            >
                                              {String(val)}
                                            </span>
                                          ) : viewable ? (
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setRowViewTarget({
                                                    pkCol: pkColumn!,
                                                    pkVal: pkStr,
                                                    focusColumn: col.name,
                                                  })
                                                }
                                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-600/10 text-teal-700 hover:bg-teal-600/20 font-sans text-[10px] font-semibold shrink-0 transition-colors"
                                                title={`Ouvrir le mode View sur ${col.name}`}
                                              >
                                                <Eye className="h-3 w-3" />
                                                Voir
                                              </button>
                                              <span className="truncate">{formatCellValue(val)}</span>
                                            </div>
                                          ) : (
                                            formatCellValue(val)
                                          )}
                                        </td>
                                      );
                                    })}
                                    {pkColumn && (
                                      <td className="px-2 py-1 text-center sticky right-0 bg-card/95 backdrop-blur border-l border-border/40">
                                        <div className="inline-flex items-center justify-center gap-1">
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            disabled={!pkStr}
                                            onClick={() =>
                                              setRowViewTarget({
                                                pkCol: pkColumn,
                                                pkVal: pkStr,
                                                focusColumn: null,
                                              })
                                            }
                                            className="h-6 w-6 p-0 text-teal-700 hover:text-teal-800 hover:bg-teal-500/10"
                                            title="Mode View (photos, documents, géométries et détails)"
                                            aria-label={`Voir la ligne ${pkStr}`}
                                          >
                                            <Eye className="h-3.5 w-3.5" />
                                          </Button>
                                          {canDeleteRows && (
                                            isProtectedRow ? (
                                              <span
                                                className="inline-flex items-center justify-center h-6 w-6 text-emerald-500"
                                                title="Compte Super Admin protégé au niveau PostgreSQL"
                                              >
                                                <Lock className="h-3.5 w-3.5" />
                                              </span>
                                            ) : (
                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                disabled={!pkStr}
                                                onClick={() => openSingleRowDelete(row)}
                                                className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                                title={`Supprimer cette ligne (${pkColumn}=${pkStr})`}
                                                aria-label={`Supprimer la ligne ${pkStr}`}
                                              >
                                                <Trash2 className="h-3.5 w-3.5" />
                                              </Button>
                                            )
                                          )}
                                        </div>
                                      </td>
                                    )}
                                  </tr>
                                );
                              })}
                              {dbRowsWindow.bottomSpacerHeight > 0 && (
                                <tr aria-hidden="true" className="border-0">
                                  <td
                                    colSpan={detail.columns.length + (canDeleteRows ? 1 : 0) + (pkColumn ? 1 : 0)}
                                    style={{ height: dbRowsWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                                  />
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>

                        {/* Pagination */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            Affichage de{" "}
                            {((detail.page - 1) * detail.pageSize + 1).toLocaleString("fr-FR")} à{" "}
                            {Math.min(detail.page * detail.pageSize, detail.filteredRows).toLocaleString("fr-FR")}{" "}
                            sur {detail.filteredRows.toLocaleString("fr-FR")} ligne(s)
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              disabled={detail.page <= 1}
                              onClick={() => {
                                setPage((p) => Math.max(1, p - 1));
                                setSelectedRowKeys(new Set());
                              }}
                            >
                              <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                              Précédent
                            </Button>
                            <span className="px-2 tabular-nums">
                              Page {detail.page} / {detail.totalPages}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              disabled={detail.page >= detail.totalPages}
                              onClick={() => {
                                setPage((p) => Math.min(detail.totalPages, p + 1));
                                setSelectedRowKeys(new Set());
                              }}
                            >
                              Suivant
                              <ChevronRight className="h-3.5 w-3.5 ml-1" />
                            </Button>
                          </div>
                        </div>
                      </>
                    ) : null}
                  </TabsContent>

                  {/* Onglet Structure & Index */}
                  <TabsContent value="structure" className="mt-0 space-y-5">
                    {detail && (
                      <>
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                            Colonnes ({detail.columns.length})
                          </h3>
                          <div className="overflow-x-auto border border-border/60 rounded-lg">
                            <table className="w-full text-xs">
                              <thead className="bg-muted/70 border-b border-border/60 text-left">
                                <tr>
                                  <th className="py-2 px-3">Colonne</th>
                                  <th className="py-2 px-3">Type PostgreSQL</th>
                                  <th className="py-2 px-3">Nullable</th>
                                  <th className="py-2 px-3">Valeur par défaut</th>
                                </tr>
                              </thead>
                              <tbody>
                                {detail.columns.map((c) => (
                                  <tr key={c.name} className="border-b border-border/40">
                                    <td className="py-1.5 px-3 font-mono font-semibold flex items-center gap-1.5">
                                      {c.isPrimaryKey && (
                                        <KeyRound className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                                      )}
                                      {c.name}
                                    </td>
                                    <td className="py-1.5 px-3 font-mono text-teal-400">
                                      {c.dataType} ({c.udtName})
                                    </td>
                                    <td className="py-1.5 px-3">
                                      {c.isNullable ? "YES" : "NOT NULL"}
                                    </td>
                                    <td className="py-1.5 px-3 font-mono text-muted-foreground truncate max-w-[260px]">
                                      {c.defaultValue ?? "-"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {detail.foreignKeys.length > 0 && (
                          <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                              Clés étrangères ({detail.foreignKeys.length})
                            </h3>
                            <div className="space-y-1.5">
                              {detail.foreignKeys.map((fk, idx) => (
                                <div
                                  key={idx}
                                  className="flex flex-wrap items-center gap-2 text-xs font-mono px-3 py-2 rounded-md border border-border/50 bg-muted/30"
                                >
                                  <span className="font-semibold">{fk.columnName}</span>
                                  <span className="text-muted-foreground">-&gt;</span>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectTable(fk.foreignSchema, fk.foreignTable)}
                                    className="text-teal-400 hover:underline"
                                  >
                                    {fk.foreignSchema}.{fk.foreignTable}({fk.foreignColumn})
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                            Index ({detail.indexes.length})
                          </h3>
                          <div className="space-y-1.5">
                            {detail.indexes.map((ix) => (
                              <div
                                key={ix.name}
                                className="p-2.5 rounded-md border border-border/50 bg-muted/30 space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-semibold">
                                  <span>{ix.name}</span>
                                  {ix.isPrimary && (
                                    <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-400">
                                      PRIMARY KEY
                                    </Badge>
                                  )}
                                  {ix.isUnique && !ix.isPrimary && (
                                    <Badge variant="outline" className="text-[10px] border-sky-500/50 text-sky-400">
                                      UNIQUE
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-[11px] font-mono text-muted-foreground break-all">
                                  {ix.definition}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Modale de suppression ciblée de ligne(s) avec effet cascade */}
      <Dialog
        open={deleteRowsModalOpen}
        onOpenChange={(open) => {
          setDeleteRowsModalOpen(open);
          if (!open) {
            setPendingDeleteValues([]);
            setPendingDeletePreviews([]);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5 shrink-0" />
              Supprimer {pendingDeleteValues.length} ligne(s) ciblée(s)
            </DialogTitle>
            <DialogDescription>
              Suppression ciblée dans{" "}
              <code className="font-mono font-semibold text-foreground">
                {selectedTable?.schema}.{selectedTable?.table}
              </code>
              . Cette opération est irréversible.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="rounded-lg border border-border/60 bg-muted/40 p-2.5 max-h-36 overflow-y-auto space-y-1">
              {pendingDeletePreviews.slice(0, 15).map((label, idx) => (
                <div key={idx} className="text-xs font-mono truncate">
                  • {label}
                </div>
              ))}
              {pendingDeletePreviews.length > 15 && (
                <div className="text-xs text-muted-foreground">
                  ... et {pendingDeletePreviews.length - 15} autre(s) ligne(s)
                </div>
              )}
            </div>

            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <Checkbox
                checked={deleteRowsCascade}
                onCheckedChange={(v) => setDeleteRowsCascade(Boolean(v))}
                className="mt-0.5"
              />
              <span>
                <strong>Respecter l&apos;effet cascade</strong> (détache automatiquement les clés étrangères optionnelles et supprime les enregistrements enfants obligatoires liés à ces lignes, sans jamais toucher à <code className="font-mono">super_admins</code>).
              </span>
            </label>
          </div>

          <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteRowsModalOpen(false)}
              disabled={deleteRowsMutation.isPending}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pendingDeleteValues.length === 0 || deleteRowsMutation.isPending}
              onClick={() => deleteRowsMutation.mutate()}
              className="gap-1.5"
            >
              {deleteRowsMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Supprimer {pendingDeleteValues.length} ligne(s)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale de confirmation stricte pour vider une table */}
      <Dialog
        open={truncateModalOpen}
        onOpenChange={(open) => {
          setTruncateModalOpen(open);
          if (!open) setConfirmTableInput("");
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              Vider définitivement la table
            </DialogTitle>
            <DialogDescription>
              Cette action supprime irréversiblement toutes les{" "}
              <strong>{detail?.totalRows?.toLocaleString("fr-FR") ?? 0}</strong> ligne(s) de{" "}
              <code className="font-mono font-semibold text-foreground">
                {selectedTable?.schema}.{selectedTable?.table}
              </code>
              .
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {detail?.preservesSuperAdmins && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  Protection PostgreSQL active pour Super Admin
                </p>
                <p>
                  Les comptes présents dans <code className="font-mono font-semibold">super_admins</code> sont verrouillés au niveau de la base de données : ils ne seront <strong>pas supprimés</strong> et resteront intacts dans <code className="font-mono font-semibold">users</code>.
                </p>
              </div>
            )}

            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1">
              <p className="font-semibold">Action irréversible</p>
              <p>
                Pensez à effectuer un <strong>Dump SQL</strong> ou un export <strong>CSV / JSON</strong> de cette table avant de la vider.
              </p>
            </div>

            <div className="space-y-2.5">
              {!detail?.preservesSuperAdmins && (
                <label className="flex items-center gap-2.5 text-xs cursor-pointer">
                  <Checkbox
                    checked={restartIdentity}
                    onCheckedChange={(v) => setRestartIdentity(Boolean(v))}
                  />
                  <span>Réinitialiser les compteurs auto-incrémentés (RESTART IDENTITY)</span>
                </label>
              )}
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <Checkbox
                  checked={cascadeTruncate}
                  onCheckedChange={(v) => setCascadeTruncate(Boolean(v))}
                  className="mt-0.5"
                />
                <span>
                  {detail?.preservesSuperAdmins
                    ? "Activer CASCADE (détache / nettoie aussi les enregistrements liés aux utilisateurs non-SuperAdmin)"
                    : "Activer CASCADE (vide également les tables liées par clé étrangère si nécessaire)"}
                </span>
              </label>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirm-truncate-table" className="text-xs">
                Pour confirmer, saisissez exactement le nom de la table :{" "}
                <code className="font-mono font-bold px-1.5 py-0.5 rounded bg-muted">
                  {selectedTable?.table}
                </code>
              </Label>
              <Input
                id="confirm-truncate-table"
                value={confirmTableInput}
                onChange={(e) => setConfirmTableInput(e.target.value)}
                placeholder={selectedTable?.table || ""}
                autoComplete="off"
                className="font-mono text-sm"
              />
            </div>
          </div>

          <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setTruncateModalOpen(false)}
              disabled={truncateMutation.isPending}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={
                !selectedTable ||
                confirmTableInput.trim() !== selectedTable.table ||
                truncateMutation.isPending
              }
              onClick={() => truncateMutation.mutate()}
              className="gap-1.5"
            >
              {truncateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Vider {selectedTable?.table}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale taille moyenne : Synthèse PostgreSQL (3 cartes déplacées pour aligner l'interface) */}
      <Dialog open={summaryModalOpen} onOpenChange={setSummaryModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Synthèse de la base PostgreSQL
            </DialogTitle>
            <DialogDescription className="text-xs">
              {tree
                ? `${tree.databaseName} - ${tree.postgresVersion}`
                : "Informations globales du serveur PostgreSQL"}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-2">
            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3 px-3.5 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Tables utilisateur
                </CardTitle>
                <Layers className="h-4 w-4 text-teal-500" />
              </CardHeader>
              <CardContent className="px-3.5 pb-3">
                <div className="text-xl font-bold tabular-nums">{tree?.totalTables ?? "..."}</div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {tree?.schemas.length ?? 0} schéma(s)
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3 px-3.5 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Taille totale DB
                </CardTitle>
                <HardDrive className="h-4 w-4 text-sky-500" />
              </CardHeader>
              <CardContent className="px-3.5 pb-3">
                <div className="text-xl font-bold tabular-nums">{tree?.totalSizePretty ?? "..."}</div>
                <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                  Base : {tree?.databaseName || "-"}
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-1.5 pt-3 px-3.5 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Lignes estimées
                </CardTitle>
                <Table2 className="h-4 w-4 text-amber-500" />
              </CardHeader>
              <CardContent className="px-3.5 pb-3">
                <div className="text-xl font-bold tabular-nums">
                  {(tree?.totalApproxRows ?? 0).toLocaleString("fr-FR")}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">Total estimé</p>
              </CardContent>
            </Card>
          </div>

          {tree && (
            <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Moteur</span>
                <span className="font-mono font-medium">{tree.postgresVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Table la plus volumineuse</span>
                <span className="font-mono font-medium">
                  {topTablesBySize[0]
                    ? `${topTablesBySize[0].schema}.${topTablesBySize[0].name} (${topTablesBySize[0].totalSizePretty})`
                    : "-"}
                </span>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setSummaryModalOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mode View : prévisualisation photos, documents, pièces jointes & géométries PostGIS */}
      {selectedTable && rowViewTarget && (
        <DbRowViewModal
          open={Boolean(rowViewTarget)}
          onOpenChange={(o) => !o && setRowViewTarget(null)}
          schema={selectedTable.schema}
          table={selectedTable.table}
          pkCol={rowViewTarget.pkCol}
          pkVal={rowViewTarget.pkVal}
          focusColumn={rowViewTarget.focusColumn}
        />
      )}
    </div>
  );
}
