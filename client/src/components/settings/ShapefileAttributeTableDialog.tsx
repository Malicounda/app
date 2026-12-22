import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertTriangle,
  Calculator,
  Check,
  Columns,
  Pencil,
  RotateCcw,
  Ruler,
  Search,
  TableProperties,
  Trash2,
  X,
} from "lucide-react";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { useDeferredValue, useMemo, useState } from "react";

export interface DbfColumnState {
  originalKey: string;
  label: string;
  deleted: boolean;
}

export interface TargetFieldSpec {
  key: string;
  label: string;
  required: boolean;
  hint: string;
}

interface ShapefileAttributeTableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destTable: string;
  sourceProj: string;
  detectedEncoding?: string;
  rows: Array<Record<string, any>>;
  columns: DbfColumnState[];
  columnMapping: Record<string, string>;
  targetSchema: TargetFieldSpec[];
  dbfCellEdits: Record<number, Record<string, string>>;
  rowOverrides: Record<string, Record<string, string>>;
  deletedRowIndices: Set<number>;
  onEditDbfCell: (rowIndex: number, originalColKey: string, value: string) => void;
  onRenameColumn: (originalColKey: string, newLabel: string) => void;
  onDeleteColumns: (originalColKeys: string[]) => void;
  onRestoreAllColumns: () => void;
  onDeleteRows: (rowIndices: number[]) => void;
  onRestoreAllRows: () => void;
  onApplyComputedMetrics: (options: {
    rowIndices: number[];
    applySurface: boolean;
    applyPerimeter: boolean;
  }) => void;
}

function parseNumericValue(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const cleaned = String(v).replace(/\s+/g, "").replace(/,/g, ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function formatFrNumber(n: number | null | undefined, maxDecimals = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  return n.toLocaleString("fr-FR", { maximumFractionDigits: maxDecimals });
}

export default function ShapefileAttributeTableDialog({
  open,
  onOpenChange,
  destTable,
  sourceProj,
  detectedEncoding,
  rows,
  columns,
  columnMapping,
  targetSchema,
  dbfCellEdits,
  rowOverrides,
  deletedRowIndices,
  onEditDbfCell,
  onRenameColumn,
  onDeleteColumns,
  onRestoreAllColumns,
  onDeleteRows,
  onRestoreAllRows,
  onApplyComputedMetrics,
}: ShapefileAttributeTableDialogProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());
  const [selectedColKeys, setSelectedColKeys] = useState<Set<string>>(new Set());
  const [editingColKey, setEditingColKey] = useState<string | null>(null);
  const [editingColDraft, setEditingColDraft] = useState("");

  const activeColumns = useMemo(() => columns.filter((c) => !c.deleted), [columns]);
  const deletedColumnsCount = useMemo(() => columns.filter((c) => c.deleted).length, [columns]);

  // Associer chaque colonne source DBF au champ cible (si mappée) pour un repère visuel immédiat
  const mappedTargetByCol = useMemo(() => {
    const map = new Map<string, string>();
    for (const [targetKey, sourceKey] of Object.entries(columnMapping)) {
      if (sourceKey && sourceKey !== "__none__") {
        map.set(sourceKey, targetKey);
      }
    }
    return map;
  }, [columnMapping]);

  const hasSurfaceTarget = useMemo(
    () => targetSchema.some((f) => f.key === "surface_ha"),
    [targetSchema]
  );
  const hasPerimeterTarget = useMemo(
    () => targetSchema.some((f) => f.key === "perimetre_m"),
    [targetSchema]
  );

  const getCellValue = (row: Record<string, any>, rowIndex: number, colKey: string): string => {
    const edited = dbfCellEdits[rowIndex]?.[colKey];
    if (edited !== undefined) return edited;
    const raw = row[colKey];
    return raw === undefined || raw === null ? "" : String(raw);
  };

  const getCurrentSurfaceValue = (row: Record<string, any>, rowIndex: number): number | null => {
    const ov = rowOverrides[String(rowIndex)]?.surface_ha;
    if (ov !== undefined && ov !== "") return parseNumericValue(ov);
    const mappedSurfaceCol = columnMapping.surface_ha;
    if (mappedSurfaceCol && mappedSurfaceCol !== "__none__") {
      return parseNumericValue(getCellValue(row, rowIndex, mappedSurfaceCol));
    }
    return null;
  };

  const getCurrentPerimeterValue = (row: Record<string, any>, rowIndex: number): number | null => {
    const ov = rowOverrides[String(rowIndex)]?.perimetre_m;
    if (ov !== undefined && ov !== "") return parseNumericValue(ov);
    const mappedPerimCol = columnMapping.perimetre_m;
    if (mappedPerimCol && mappedPerimCol !== "__none__") {
      return parseNumericValue(getCellValue(row, rowIndex, mappedPerimCol));
    }
    return null;
  };

  const activeRows = useMemo(
    () => rows.filter((row, idx) => !deletedRowIndices.has(Number(row.__rowIndex ?? idx))),
    [rows, deletedRowIndices]
  );

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const visibleRows = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return activeRows;
    return activeRows.filter((row, idx) => {
      const rIdx = Number(row.__rowIndex ?? idx);
      for (const col of activeColumns) {
        if (getCellValue(row, rIdx, col.originalKey).toLowerCase().includes(q)) {
          return true;
        }
      }
      if (String(rIdx + 1).includes(q)) return true;
      return false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRows, activeColumns, deferredSearchQuery, dbfCellEdits]);

  const rowsWindow = useVirtualTableWindow(visibleRows, {
    rowHeight: 42,
    viewportHeight: 560,
    overscan: 12,
    threshold: 60,
    resetKey: `${destTable}|${deferredSearchQuery}|${activeRows.length}`,
  });

  const hasAnyGeometryMetrics = useMemo(
    () =>
      activeRows.some(
        (r) =>
          (typeof r.__computedSurfaceHa === "number" && Number.isFinite(r.__computedSurfaceHa)) ||
          (typeof r.__computedPerimeterM === "number" && Number.isFinite(r.__computedPerimeterM))
      ),
    [activeRows]
  );

  const metricsSummary = useMemo(() => {
    let totalSurfaceHa = 0;
    let discrepancyCount = 0;
    let missingPerimeterCount = 0;
    for (let i = 0; i < activeRows.length; i++) {
      const row = activeRows[i];
      const rIdx = Number(row.__rowIndex ?? i);
      const calcSurf = typeof row.__computedSurfaceHa === "number" ? row.__computedSurfaceHa : null;
      const calcPerim = typeof row.__computedPerimeterM === "number" ? row.__computedPerimeterM : null;
      if (calcSurf !== null) {
        totalSurfaceHa += calcSurf;
        const currSurf = getCurrentSurfaceValue(row, rIdx);
        if (currSurf !== null && calcSurf > 0) {
          const diffRatio = Math.abs(currSurf - calcSurf) / calcSurf;
          if (diffRatio > 0.05) discrepancyCount++;
        }
      }
      if (calcPerim !== null && hasPerimeterTarget) {
        const currPerim = getCurrentPerimeterValue(row, rIdx);
        if (currPerim === null) missingPerimeterCount++;
      }
    }
    return { totalSurfaceHa, discrepancyCount, missingPerimeterCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRows, rowOverrides, dbfCellEdits, columnMapping, hasPerimeterTarget]);

  const allVisibleRowIds = useMemo(
    () => visibleRows.map((r, idx) => Number(r.__rowIndex ?? idx)),
    [visibleRows]
  );
  const allVisibleSelected =
    allVisibleRowIds.length > 0 && allVisibleRowIds.every((id) => selectedRowIds.has(id));

  const toggleSelectAllVisibleRows = () => {
    if (allVisibleSelected) {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        allVisibleRowIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        allVisibleRowIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  const toggleRowSelection = (rowIndex: number) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const toggleColumnSelection = (colKey: string) => {
    setSelectedColKeys((prev) => {
      const next = new Set(prev);
      if (next.has(colKey)) next.delete(colKey);
      else next.add(colKey);
      return next;
    });
  };

  const handleBulkDeleteSelectedRows = () => {
    const ids = Array.from(selectedRowIds);
    if (ids.length === 0) return;
    onDeleteRows(ids);
    setSelectedRowIds(new Set());
  };

  const handleBulkDeleteSelectedCols = () => {
    const keys = Array.from(selectedColKeys);
    if (keys.length === 0) return;
    onDeleteColumns(keys);
    setSelectedColKeys(new Set());
  };

  const commitColumnRename = () => {
    if (!editingColKey) return;
    const trimmed = editingColDraft.trim();
    if (trimmed) {
      onRenameColumn(editingColKey, trimmed);
    }
    setEditingColKey(null);
    setEditingColDraft("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-[98vw] h-[94vh] max-h-[94vh] flex flex-col p-0 gap-0 overflow-hidden rounded-xl">
        {/* En-tête style QGIS */}
        <DialogHeader className="px-4 py-3 border-b bg-slate-50 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <DialogTitle className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2">
                <TableProperties className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>Table attributaire - {destTable}</span>
              </DialogTitle>
              <Badge variant="outline" className="bg-white text-xs">
                {activeRows.length} / {rows.length} entité(s)
              </Badge>
              <Badge variant="outline" className="bg-white text-xs text-slate-700">
                <Columns className="h-3 w-3 mr-1" />
                {activeColumns.length} col.
              </Badge>
              <Badge variant="outline" className="bg-white text-xs text-emerald-800 border-emerald-300">
                {sourceProj}
              </Badge>
              {detectedEncoding && (
                <Badge variant="outline" className="bg-white text-xs text-blue-800 border-blue-200 uppercase">
                  {detectedEncoding}
                </Badge>
              )}
            </div>
          </div>
        </DialogHeader>

        {/* Barre d'outils QGIS : recherche, suppression lignes/colonnes, recalcul surface/périmètre */}
        <div className="px-4 py-2.5 border-b bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer lignes, noms, attributs..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectedRowIds.size > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-8 text-xs whitespace-nowrap shrink-0"
                onClick={handleBulkDeleteSelectedRows}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                Supprimer lignes ({selectedRowIds.size})
              </Button>
            )}

            {selectedColKeys.size > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-8 text-xs whitespace-nowrap shrink-0"
                onClick={handleBulkDeleteSelectedCols}
              >
                <Columns className="h-3.5 w-3.5 mr-1.5" />
                Supprimer colonnes ({selectedColKeys.size})
              </Button>
            )}

            {hasAnyGeometryMetrics && (hasSurfaceTarget || columnMapping.surface_ha) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                onClick={() =>
                  onApplyComputedMetrics({
                    rowIndices: activeRows.map((r, i) => Number(r.__rowIndex ?? i)),
                    applySurface: true,
                    applyPerimeter: false,
                  })
                }
              >
                <Calculator className="h-3.5 w-3.5 mr-1.5" />
                Appliquer surfaces géom.
              </Button>
            )}

            {hasAnyGeometryMetrics && (hasPerimeterTarget || columnMapping.perimetre_m) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs border-blue-300 text-blue-800 hover:bg-blue-50 whitespace-nowrap shrink-0"
                onClick={() =>
                  onApplyComputedMetrics({
                    rowIndices: activeRows.map((r, i) => Number(r.__rowIndex ?? i)),
                    applySurface: false,
                    applyPerimeter: true,
                  })
                }
              >
                <Ruler className="h-3.5 w-3.5 mr-1.5" />
                Appliquer périmètres géom.
              </Button>
            )}

            {deletedRowIndices.size > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs whitespace-nowrap shrink-0"
                onClick={() => {
                  onRestoreAllRows();
                  setSelectedRowIds(new Set());
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Restaurer lignes ({deletedRowIndices.size})
              </Button>
            )}

            {deletedColumnsCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs whitespace-nowrap shrink-0"
                onClick={() => {
                  onRestoreAllColumns();
                  setSelectedColKeys(new Set());
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Restaurer colonnes ({deletedColumnsCount})
              </Button>
            )}
          </div>
        </div>

        {/* Bannière d'alerte d'écart superficie / périmètre si détecté */}
        {hasAnyGeometryMetrics &&
          (metricsSummary.discrepancyCount > 0 || metricsSummary.missingPerimeterCount > 0) && (
            <div className="px-4 py-2 border-b bg-amber-50 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  {metricsSummary.discrepancyCount > 0 && (
                    <strong>
                      {metricsSummary.discrepancyCount} entité(s) présentent un écart &gt; 5 % entre la superficie DBF et la géométrie réelle.{" "}
                    </strong>
                  )}
                  {metricsSummary.missingPerimeterCount > 0 && (
                    <span>
                      {metricsSummary.missingPerimeterCount} périmètre(s) non renseigné(s) peuvent être calculés depuis la géométrie.
                    </span>
                  )}
                </span>
              </div>
              {(hasSurfaceTarget || hasPerimeterTarget) && (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white whitespace-nowrap shrink-0"
                  onClick={() =>
                    onApplyComputedMetrics({
                      rowIndices: activeRows.map((r, i) => Number(r.__rowIndex ?? i)),
                      applySurface: hasSurfaceTarget,
                      applyPerimeter: hasPerimeterTarget,
                    })
                  }
                >
                  <Calculator className="h-3.5 w-3.5 mr-1.5" />
                  Recalculer tout (Ha &amp; m)
                </Button>
              )}
            </div>
          )}

        {/* Grille attributaire plein écran (virtualisée avec colonnes verrouillées) */}
        <div
          ref={rowsWindow.scrollRef}
          onScroll={rowsWindow.onScroll}
          className="flex-1 min-h-0 overflow-auto bg-white"
        >
          <table className="w-max min-w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[40px]" />
              <col className="w-[50px]" />
              {activeColumns.map((col) => (
                <col key={col.originalKey} className="w-[185px]" />
              ))}
              {hasAnyGeometryMetrics && (
                <>
                  <col className="w-[165px]" />
                  <col className="w-[160px]" />
                </>
              )}
              <col className="w-[52px]" />
            </colgroup>
            <TableHeader className="sticky top-0 z-20 bg-slate-100 shadow-[0_1px_0_0_rgba(203,213,225,1)]">
              <TableRow className="bg-slate-100 hover:bg-slate-100">
                <TableHead className="w-10 text-center px-2 border-r border-slate-200">
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={toggleSelectAllVisibleRows}
                    aria-label="Tout sélectionner"
                  />
                </TableHead>
                <TableHead className="w-12 text-center px-2 text-xs font-mono border-r border-slate-200">
                  #
                </TableHead>

                {activeColumns.map((col) => {
                  const isEditingThis = editingColKey === col.originalKey;
                  const mappedTarget = mappedTargetByCol.get(col.originalKey);
                  const isColSelected = selectedColKeys.has(col.originalKey);

                  return (
                    <TableHead
                      key={col.originalKey}
                      className={`min-w-[175px] px-2 py-1.5 border-r border-slate-200 align-top ${
                        isColSelected ? "bg-red-50/70" : ""
                      }`}
                    >
                      {isEditingThis ? (
                        <div className="flex items-center gap-1">
                          <Input
                            value={editingColDraft}
                            onChange={(e) => setEditingColDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") commitColumnRename();
                              if (e.key === "Escape") {
                                setEditingColKey(null);
                                setEditingColDraft("");
                              }
                            }}
                            autoFocus
                            className="h-7 text-xs px-1.5 bg-white"
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 text-emerald-700 shrink-0"
                            onClick={commitColumnRename}
                            title="Valider le nom"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 text-slate-500 shrink-0"
                            onClick={() => {
                              setEditingColKey(null);
                              setEditingColDraft("");
                            }}
                            title="Annuler"
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Checkbox
                                checked={isColSelected}
                                onCheckedChange={() => toggleColumnSelection(col.originalKey)}
                                aria-label={`Sélectionner colonne ${col.label}`}
                              />
                              <span
                                className="font-semibold text-xs text-slate-800 truncate"
                                title={
                                  col.label !== col.originalKey
                                    ? `${col.label} (source DBF : ${col.originalKey})`
                                    : col.label
                                }
                              >
                                {col.label}
                              </span>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                                title="Renommer la colonne"
                                onClick={() => {
                                  setEditingColKey(col.originalKey);
                                  setEditingColDraft(col.label);
                                }}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600"
                                title="Supprimer cette colonne"
                                onClick={() => {
                                  onDeleteColumns([col.originalKey]);
                                  setSelectedColKeys((prev) => {
                                    const next = new Set(prev);
                                    next.delete(col.originalKey);
                                    return next;
                                  });
                                }}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                          {mappedTarget && (
                            <Badge
                              variant="secondary"
                              className="text-[10px] px-1.5 py-0 h-4 bg-emerald-100 text-emerald-800 border-emerald-200"
                            >
                              → {mappedTarget}
                            </Badge>
                          )}
                        </div>
                      )}
                    </TableHead>
                  );
                })}

                {hasAnyGeometryMetrics && (
                  <>
                    <TableHead className="min-w-[165px] px-2 py-1.5 border-r border-slate-200 bg-emerald-50/70 text-emerald-950 text-xs">
                      <div className="font-semibold">Surface géom. (Ha)</div>
                      <div className="text-[10px] font-normal text-emerald-700">
                        Calculée (vérification)
                      </div>
                    </TableHead>
                    <TableHead className="min-w-[160px] px-2 py-1.5 border-r border-slate-200 bg-blue-50/70 text-blue-950 text-xs">
                      <div className="font-semibold">Périmètre géom. (m)</div>
                      <div className="text-[10px] font-normal text-blue-700">
                        Calculé (vérification)
                      </div>
                    </TableHead>
                  </>
                )}

                <TableHead className="w-12 text-center px-2 text-xs">Suppr.</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {visibleRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={activeColumns.length + (hasAnyGeometryMetrics ? 5 : 3)}
                    className="py-10 text-center text-sm text-slate-500"
                  >
                    Aucune ligne correspondante.
                  </TableCell>
                </TableRow>
              ) : (
                <>
                {rowsWindow.topSpacerHeight > 0 && (
                  <tr aria-hidden="true" className="border-0">
                    <td
                      colSpan={activeColumns.length + (hasAnyGeometryMetrics ? 5 : 3)}
                      style={{ height: rowsWindow.topSpacerHeight, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {rowsWindow.visibleItems.map((row, idx) => {
                  const rIdx = Number(row.__rowIndex ?? rowsWindow.startIndex + idx);
                  const isRowSelected = selectedRowIds.has(rIdx);
                  const calcSurf =
                    typeof row.__computedSurfaceHa === "number" ? row.__computedSurfaceHa : null;
                  const calcPerim =
                    typeof row.__computedPerimeterM === "number" ? row.__computedPerimeterM : null;
                  const currSurf = getCurrentSurfaceValue(row, rIdx);
                  const currPerim = getCurrentPerimeterValue(row, rIdx);

                  const surfDiffPct =
                    calcSurf !== null && currSurf !== null && calcSurf > 0
                      ? ((currSurf - calcSurf) / calcSurf) * 100
                      : null;
                  const hasSurfGap = surfDiffPct !== null && Math.abs(surfDiffPct) > 5;

                  return (
                    <TableRow
                      key={rIdx}
                      className={`h-[42px] ${isRowSelected ? "bg-red-50/50 hover:bg-red-50/70" : "hover:bg-slate-50/80"}`}
                    >
                      <TableCell className="text-center px-2 py-1 border-r border-slate-100">
                        <Checkbox
                          checked={isRowSelected}
                          onCheckedChange={() => toggleRowSelection(rIdx)}
                          aria-label={`Sélectionner ligne ${rIdx + 1}`}
                        />
                      </TableCell>
                      <TableCell className="text-center px-2 py-1 text-xs font-mono text-slate-500 border-r border-slate-100">
                        {rIdx + 1}
                      </TableCell>

                      {activeColumns.map((col) => {
                        const cellVal = getCellValue(row, rIdx, col.originalKey);
                        const isColSelected = selectedColKeys.has(col.originalKey);
                        return (
                          <TableCell
                            key={col.originalKey}
                            className={`p-1 border-r border-slate-100 ${
                              isColSelected ? "bg-red-50/30" : ""
                            }`}
                          >
                            <Input
                              value={cellVal}
                              onChange={(e) => onEditDbfCell(rIdx, col.originalKey, e.target.value)}
                              className="h-7 text-xs px-2 border-slate-200 focus:border-emerald-500 bg-white"
                            />
                          </TableCell>
                        );
                      })}

                      {hasAnyGeometryMetrics && (
                        <>
                          <TableCell
                            className={`px-2 py-1 border-r border-slate-100 text-xs ${
                              hasSurfGap ? "bg-amber-50/80" : "bg-emerald-50/20"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="min-w-0">
                                <div className="font-mono font-medium text-slate-900">
                                  {formatFrNumber(calcSurf, 3)}
                                </div>
                                {surfDiffPct !== null && (
                                  <div
                                    className={`text-[10px] ${
                                      hasSurfGap ? "text-amber-700 font-semibold" : "text-emerald-700"
                                    }`}
                                  >
                                    {hasSurfGap
                                      ? `Écart ${surfDiffPct > 0 ? "+" : ""}${surfDiffPct.toFixed(1)}%`
                                      : "Cohérent"}
                                  </div>
                                )}
                              </div>
                              {calcSurf !== null && (hasSurfaceTarget || columnMapping.surface_ha) && (
                                <button
                                  type="button"
                                  className="p-1 rounded border border-emerald-200 bg-white hover:bg-emerald-100 text-emerald-700 shrink-0"
                                  title="Appliquer cette superficie calculée à cette ligne"
                                  onClick={() =>
                                    onApplyComputedMetrics({
                                      rowIndices: [rIdx],
                                      applySurface: true,
                                      applyPerimeter: false,
                                    })
                                  }
                                >
                                  <Check className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="px-2 py-1 border-r border-slate-100 text-xs bg-blue-50/20">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="min-w-0">
                                <div className="font-mono font-medium text-slate-900">
                                  {formatFrNumber(calcPerim, 2)}
                                </div>
                                {currPerim !== null && (
                                  <div className="text-[10px] text-slate-500">
                                    Actuel : {formatFrNumber(currPerim, 1)}
                                  </div>
                                )}
                              </div>
                              {calcPerim !== null && (hasPerimeterTarget || columnMapping.perimetre_m) && (
                                <button
                                  type="button"
                                  className="p-1 rounded border border-blue-200 bg-white hover:bg-blue-100 text-blue-700 shrink-0"
                                  title="Appliquer ce périmètre calculé à cette ligne"
                                  onClick={() =>
                                    onApplyComputedMetrics({
                                      rowIndices: [rIdx],
                                      applySurface: false,
                                      applyPerimeter: true,
                                    })
                                  }
                                >
                                  <Check className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </TableCell>
                        </>
                      )}

                      <TableCell className="text-center px-1 py-1">
                        <button
                          type="button"
                          className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600"
                          title="Supprimer cette ligne"
                          onClick={() => {
                            onDeleteRows([rIdx]);
                            setSelectedRowIds((prev) => {
                              const next = new Set(prev);
                              next.delete(rIdx);
                              return next;
                            });
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rowsWindow.bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true" className="border-0">
                    <td
                      colSpan={activeColumns.length + (hasAnyGeometryMetrics ? 5 : 3)}
                      style={{ height: rowsWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                </>
              )}
            </TableBody>
          </table>
        </div>

        {/* Barre d'état inférieure style QGIS */}
        <div className="px-4 py-2.5 border-t bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              <strong>{visibleRows.length}</strong> affichée(s) ·{" "}
              <strong>{activeRows.length}</strong> active(s)
              {deletedRowIndices.size > 0 && (
                <span className="text-red-600"> · {deletedRowIndices.size} supprimée(s)</span>
              )}
            </span>
            {hasAnyGeometryMetrics && metricsSummary.totalSurfaceHa > 0 && (
              <span className="text-emerald-800 font-medium">
                Surface totale (géom.) : {formatFrNumber(metricsSummary.totalSurfaceHa, 2)} Ha
              </span>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            className="h-8 bg-emerald-700 hover:bg-emerald-800 whitespace-nowrap shrink-0"
            onClick={() => onOpenChange(false)}
          >
            <Check className="h-3.5 w-3.5 mr-1.5" />
            Valider et revenir
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
