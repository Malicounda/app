import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { apiRequest } from "@/lib/api";
import {
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TableProperties,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { FaDrawPolygon, FaLeaf, FaMapMarkedAlt, FaPaw } from "react-icons/fa";
import ShapefileAttributeTableDialog, {
  type DbfColumnState,
  type TargetFieldSpec,
} from "./ShapefileAttributeTableDialog";

interface PreviewResponse {
  ok: boolean;
  totalFeatures: number;
  dbfColumns: string[];
  sampleRows: Array<Record<string, any>>;
  sourceProj: string;
  detectedEncoding?: string;
  targetSchema: TargetFieldSpec[];
  suggestedMapping: Record<string, string>;
  error?: string;
}

interface ZoneTypeOption {
  key: string;
  label: string;
  isActive: boolean;
}

interface ShapefileImportPanelProps {
  zoneTypes: ZoneTypeOption[];
  protectedZoneTypes: ZoneTypeOption[];
}

export default function ShapefileImportPanel({
  zoneTypes,
  protectedZoneTypes,
}: ShapefileImportPanelProps) {
  const { toast } = useToast();

  const [destTable, setDestTable] = useState("");
  const [layerName, setLayerName] = useState("");
  const [protectedZoneType, setProtectedZoneType] = useState("");
  const [files, setFiles] = useState<{
    shp: File | null;
    shx: File | null;
    dbf: File | null;
    prj: File | null;
    cpg: File | null;
  }>({ shp: null, shx: null, dbf: null, prj: null, cpg: null });

  const [previewLoading, setPreviewLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [defaultValues, setDefaultValues] = useState<Record<string, string>>({});
  const [rowOverrides, setRowOverrides] = useState<Record<string, Record<string, string>>>({});
  const [dbfCellEdits, setDbfCellEdits] = useState<Record<number, Record<string, string>>>({});
  const [dbfColumnsState, setDbfColumnsState] = useState<DbfColumnState[]>([]);
  const [deletedRowIndices, setDeletedRowIndices] = useState<Set<number>>(new Set());
  const [selectedInlineRows, setSelectedInlineRows] = useState<Set<number>>(new Set());
  const [isAttributeModalOpen, setIsAttributeModalOpen] = useState(false);
  const [autoGenerateCode, setAutoGenerateCode] = useState(true);

  const hasRequiredFiles = Boolean(files.shp && files.shx && files.dbf);

  const runPreview = async () => {
    if (!hasRequiredFiles || !destTable) return;
    try {
      setPreviewLoading(true);
      const fd = new FormData();
      fd.append("shp", files.shp!);
      fd.append("shx", files.shx!);
      fd.append("dbf", files.dbf!);
      if (files.prj) fd.append("prj", files.prj);
      if (files.cpg) fd.append("cpg", files.cpg);
      fd.append("destTable", destTable);

      const res = await apiRequest<PreviewResponse>("POST", "/api/shapefile/preview", fd);
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Impossible d'analyser le shapefile");
      }
      setPreview(res.data);
      setColumnMapping(res.data.suggestedMapping || {});
      setDefaultValues({});
      setRowOverrides({});
      setDbfCellEdits({});
      setDbfColumnsState(
        (res.data.dbfColumns || []).map((col) => ({
          originalKey: col,
          label: col,
          deleted: false,
        }))
      );
      setDeletedRowIndices(new Set());
      setSelectedInlineRows(new Set());
    } catch (err: any) {
      setPreview(null);
      toast({
        title: "Analyse impossible",
        description: err?.message || "Vérifiez les fichiers .shp, .shx et .dbf",
        variant: "destructive",
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  // Déclencher automatiquement la prévisualisation dès que table + fichiers requis sont prêts
  useEffect(() => {
    if (destTable && files.shp && files.shx && files.dbf) {
      void runPreview();
    } else {
      setPreview(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destTable, files.shp, files.shx, files.dbf, files.prj, files.cpg]);

  const activeColumns = useMemo(
    () => dbfColumnsState.filter((c) => !c.deleted),
    [dbfColumnsState]
  );

  const activeSampleRows = useMemo(() => {
    if (!preview?.sampleRows) return [];
    return preview.sampleRows.filter(
      (row, idx) => !deletedRowIndices.has(Number(row.__rowIndex ?? idx))
    );
  }, [preview, deletedRowIndices]);

  const sampleRowsWindow = useVirtualTableWindow(activeSampleRows, {
    rowHeight: 42,
    viewportHeight: 420,
    overscan: 10,
    threshold: 50,
    resetKey: `${destTable}|${activeSampleRows.length}`,
  });

  const activeFeatureCount = Math.max(
    0,
    (preview?.totalFeatures ?? 0) - deletedRowIndices.size
  );

  const getDbfCellValue = (row: Record<string, any>, rowIdx: number, colKey: string): string => {
    const edited = dbfCellEdits[rowIdx]?.[colKey];
    if (edited !== undefined) return edited;
    const val = row[colKey];
    if (val === undefined || val === null) return "";
    return String(val).trim();
  };

  const computeCellPreview = (row: Record<string, any>, rowIdx: number, fieldKey: string): string => {
    const ov = rowOverrides[String(rowIdx)]?.[fieldKey];
    if (ov !== undefined) return ov;

    const mappedCol = columnMapping[fieldKey];
    if (mappedCol && mappedCol !== "__none__") {
      const val = getDbfCellValue(row, rowIdx, mappedCol);
      if (val !== "") return val;
    }

    const def = defaultValues[fieldKey];
    if (def !== undefined && String(def).trim() !== "") {
      return String(def).trim();
    }

    if (fieldKey === "code" && autoGenerateCode) {
      return `(Auto #${String(rowIdx + 1).padStart(3, "0")})`;
    }
    if ((fieldKey === "nom" || fieldKey === "name") && layerName.trim()) {
      return layerName.trim();
    }
    return "";
  };

  const handleDeleteRows = (indices: number[]) => {
    if (!indices.length) return;
    setDeletedRowIndices((prev) => {
      const next = new Set(prev);
      indices.forEach((i) => next.add(i));
      return next;
    });
    setSelectedInlineRows((prev) => {
      const next = new Set(prev);
      indices.forEach((i) => next.delete(i));
      return next;
    });
  };

  const handleRestoreAllRows = () => {
    setDeletedRowIndices(new Set());
    setSelectedInlineRows(new Set());
  };

  const handleRenameColumn = (originalColKey: string, newLabel: string) => {
    setDbfColumnsState((prev) =>
      prev.map((c) => (c.originalKey === originalColKey ? { ...c, label: newLabel } : c))
    );
  };

  const handleDeleteColumns = (originalColKeys: string[]) => {
    if (!originalColKeys.length) return;
    const toRemove = new Set(originalColKeys);
    setDbfColumnsState((prev) =>
      prev.map((c) => (toRemove.has(c.originalKey) ? { ...c, deleted: true } : c))
    );
    // Nettoyer tout mapping pointant vers une colonne supprimée
    setColumnMapping((prev) => {
      const next = { ...prev };
      for (const [fieldKey, colKey] of Object.entries(next)) {
        if (toRemove.has(colKey)) {
          next[fieldKey] = "__none__";
        }
      }
      return next;
    });
  };

  const handleRestoreAllColumns = () => {
    setDbfColumnsState((prev) => prev.map((c) => ({ ...c, deleted: false })));
  };

  const handleEditDbfCell = (rowIndex: number, originalColKey: string, value: string) => {
    setDbfCellEdits((prev) => ({
      ...prev,
      [rowIndex]: {
        ...(prev[rowIndex] || {}),
        [originalColKey]: value,
      },
    }));
    // Si cette colonne est mappée à un champ cible déjà surchargé, garder la cohérence
    const mappedFieldKeys = Object.entries(columnMapping)
      .filter(([, colKey]) => colKey === originalColKey)
      .map(([fieldKey]) => fieldKey);
    if (mappedFieldKeys.length > 0) {
      setRowOverrides((prev) => {
        const existing = prev[String(rowIndex)];
        if (!existing) return prev;
        let changed = false;
        const nextRow = { ...existing };
        for (const fk of mappedFieldKeys) {
          if (nextRow[fk] !== undefined) {
            nextRow[fk] = value;
            changed = true;
          }
        }
        return changed ? { ...prev, [String(rowIndex)]: nextRow } : prev;
      });
    }
  };

  const handleApplyComputedMetrics = ({
    rowIndices,
    applySurface,
    applyPerimeter,
  }: {
    rowIndices: number[];
    applySurface: boolean;
    applyPerimeter: boolean;
  }) => {
    if (!preview?.sampleRows?.length || !rowIndices.length) return;
    const rowByIdx = new Map<number, Record<string, any>>();
    preview.sampleRows.forEach((r, i) => rowByIdx.set(Number(r.__rowIndex ?? i), r));

    const surfaceCol =
      columnMapping.surface_ha && columnMapping.surface_ha !== "__none__"
        ? columnMapping.surface_ha
        : null;
    const perimCol =
      columnMapping.perimetre_m && columnMapping.perimetre_m !== "__none__"
        ? columnMapping.perimetre_m
        : null;

    let updatedCount = 0;

    setRowOverrides((prev) => {
      const next = { ...prev };
      for (const idx of rowIndices) {
        const row = rowByIdx.get(idx);
        if (!row) continue;
        const current = { ...(next[String(idx)] || {}) };
        let touched = false;
        if (applySurface && typeof row.__computedSurfaceHa === "number") {
          current.surface_ha = String(row.__computedSurfaceHa);
          touched = true;
        }
        if (applyPerimeter && typeof row.__computedPerimeterM === "number") {
          current.perimetre_m = String(row.__computedPerimeterM);
          touched = true;
        }
        if (touched) {
          next[String(idx)] = current;
          updatedCount++;
        }
      }
      return next;
    });

    if ((applySurface && surfaceCol) || (applyPerimeter && perimCol)) {
      setDbfCellEdits((prev) => {
        const next = { ...prev };
        for (const idx of rowIndices) {
          const row = rowByIdx.get(idx);
          if (!row) continue;
          const current = { ...(next[idx] || {}) };
          if (applySurface && surfaceCol && typeof row.__computedSurfaceHa === "number") {
            current[surfaceCol] = String(row.__computedSurfaceHa);
          }
          if (applyPerimeter && perimCol && typeof row.__computedPerimeterM === "number") {
            current[perimCol] = String(row.__computedPerimeterM);
          }
          next[idx] = current;
        }
        return next;
      });
    }

    toast({
      title: "Métriques géométriques appliquées",
      description: `${updatedCount} entité(s) mise(s) à jour (${
        applySurface && applyPerimeter
          ? "superficie Ha et périmètre m"
          : applySurface
            ? "superficie Ha"
            : "périmètre m"
      }).`,
    });
  };

  const handleReset = () => {
    setFiles({ shp: null, shx: null, dbf: null, prj: null, cpg: null });
    setLayerName("");
    setDestTable("");
    setProtectedZoneType("");
    setPreview(null);
    setColumnMapping({});
    setDefaultValues({});
    setRowOverrides({});
    setDbfCellEdits({});
    setDbfColumnsState([]);
    setDeletedRowIndices(new Set());
    setSelectedInlineRows(new Set());
    setIsAttributeModalOpen(false);
  };

  const handleUpload = async () => {
    if (!hasRequiredFiles || !destTable) {
      toast({
        title: "Informations manquantes",
        description: "Sélectionnez une table de destination et les fichiers .shp, .shx, .dbf",
        variant: "destructive",
      });
      return;
    }
    if (activeFeatureCount === 0) {
      toast({
        title: "Aucune entité à importer",
        description: "Toutes les lignes ont été supprimées. Restaurez au moins une ligne avant d'importer.",
        variant: "destructive",
      });
      return;
    }
    if ((destTable === "protected_zones" || destTable === "zones") && !protectedZoneType) {
      toast({
        title: "Type requis",
        description: "Veuillez préciser le type de zone.",
        variant: "destructive",
      });
      return;
    }

    try {
      setUploading(true);

      // Fusionner les éditions de la table attributaire QGIS dans rowOverrides pour chaque champ mappé
      const mergedRowOverrides: Record<string, Record<string, string>> = {};
      for (const [idxStr, fields] of Object.entries(rowOverrides)) {
        mergedRowOverrides[idxStr] = { ...fields };
      }
      for (const [idxStr, editedCols] of Object.entries(dbfCellEdits)) {
        for (const [fieldKey, mappedCol] of Object.entries(columnMapping)) {
          if (!mappedCol || mappedCol === "__none__") continue;
          if (editedCols[mappedCol] !== undefined) {
            if (!mergedRowOverrides[idxStr]) mergedRowOverrides[idxStr] = {};
            if (mergedRowOverrides[idxStr][fieldKey] === undefined) {
              mergedRowOverrides[idxStr][fieldKey] = editedCols[mappedCol];
            }
          }
        }
      }

      const fd = new FormData();
      fd.append("shp", files.shp!);
      fd.append("shx", files.shx!);
      fd.append("dbf", files.dbf!);
      if (files.prj) fd.append("prj", files.prj);
      if (files.cpg) fd.append("cpg", files.cpg);
      fd.append("destTable", destTable);
      fd.append("layerName", layerName.trim());
      if ((destTable === "protected_zones" || destTable === "zones") && protectedZoneType) {
        fd.append("protectedZoneType", protectedZoneType);
      }
      fd.append("columnMapping", JSON.stringify(columnMapping));
      fd.append("defaultValues", JSON.stringify(defaultValues));
      fd.append("rowOverrides", JSON.stringify(mergedRowOverrides));
      fd.append("excludedRowIndices", JSON.stringify(Array.from(deletedRowIndices)));
      fd.append("autoGenerateCode", String(autoGenerateCode));

      const res = await apiRequest<{ count?: number; message?: string; error?: string }>(
        "POST",
        "/api/shapefile/upload",
        fd
      );
      if (!res.ok) {
        throw new Error(res.error || res.data?.error || "Erreur lors du téléversement");
      }

      toast({
        title: "Import Shapefile réussi",
        description: `${res.data?.count ?? 0} entité(s) importée(s) dans ${destTable} avec la correspondance configurée.`,
      });
      handleReset();
    } catch (err: any) {
      toast({
        title: "Erreur d'import",
        description: err?.message || "Impossible de téléverser les fichiers shapefile",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const hasCodeField = Boolean(preview?.targetSchema?.some((f) => f.key === "code"));
  const hasSurfaceOrPerimField = Boolean(
    preview?.targetSchema?.some((f) => f.key === "surface_ha" || f.key === "perimetre_m")
  );
  const primaryNameField = preview?.targetSchema?.find((f) => f.key === "nom" || f.key === "name");
  const isNameMapped = Boolean(
    primaryNameField &&
      ((columnMapping[primaryNameField.key] && columnMapping[primaryNameField.key] !== "__none__") ||
        (defaultValues[primaryNameField.key] && defaultValues[primaryNameField.key].trim() !== "") ||
        layerName.trim() !== "")
  );

  const activeRowIds = useMemo(
    () => activeSampleRows.map((r, i) => Number(r.__rowIndex ?? i)),
    [activeSampleRows]
  );
  const allInlineSelected =
    activeRowIds.length > 0 && activeRowIds.every((id) => selectedInlineRows.has(id));

  const toggleSelectAllInline = () => {
    if (allInlineSelected) {
      setSelectedInlineRows(new Set());
    } else {
      setSelectedInlineRows(new Set(activeRowIds));
    }
  };

  const toggleInlineRow = (rowIdx: number) => {
    setSelectedInlineRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIdx)) next.delete(rowIdx);
      else next.add(rowIdx);
      return next;
    });
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Étape 1 : Table, nom de couche, type et fichiers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label className="text-sm font-semibold">1. Table de destination *</Label>
          <Select value={destTable} onValueChange={setDestTable}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Sélectionner la table de destination" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="regions">
                <div className="flex items-center gap-2">
                  <img src="/icone_Senegal.ico" alt="Régions" style={{ width: 18, height: 18, mixBlendMode: "multiply" }} />
                  <span>Régions</span>
                </div>
              </SelectItem>
              <SelectItem value="departements">
                <div className="flex items-center gap-2">
                  <FaMapMarkedAlt className="w-4 h-4 text-green-600" />
                  <span>Départements</span>
                </div>
              </SelectItem>
              <SelectItem value="communes">
                <div className="flex items-center gap-2">
                  <FaMapMarkedAlt className="w-4 h-4 text-yellow-600" />
                  <span>Communes</span>
                </div>
              </SelectItem>
              <SelectItem value="arrondissements">
                <div className="flex items-center gap-2">
                  <FaMapMarkedAlt className="w-4 h-4 text-purple-600" />
                  <span>Arrondissements</span>
                </div>
              </SelectItem>
              <SelectItem value="protected_zones">
                <div className="flex items-center gap-2">
                  <FaDrawPolygon className="w-4 h-4 text-green-700" />
                  <span>Zones Protégées</span>
                </div>
              </SelectItem>
              <SelectItem value="eco_geographie_zones">
                <div className="flex items-center gap-2">
                  <FaLeaf className="w-4 h-4 text-teal-600" />
                  <span>Zones Éco-Géographiques</span>
                </div>
              </SelectItem>
              <SelectItem value="zones">
                <div className="flex items-center gap-2">
                  <FaPaw className="w-4 h-4 text-orange-600" />
                  <span>Zones d&apos;Exploitation (Chasse)</span>
                </div>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-semibold">Nom de la couche (secours si colonne absente)</Label>
          <Input
            value={layerName}
            onChange={(e) => setLayerName(e.target.value)}
            placeholder="Ex: Découpage administratif 2025"
            className="w-full"
          />
        </div>
      </div>

      {(destTable === "protected_zones" || destTable === "zones") && (
        <div className="space-y-2">
          <Label className="text-sm font-semibold">Type de Zone *</Label>
          <Select value={protectedZoneType} onValueChange={setProtectedZoneType}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Sélectionner un type normalisé" />
            </SelectTrigger>
            <SelectContent>
              {(destTable === "zones" ? zoneTypes : protectedZoneTypes)
                .filter((t) => t.isActive)
                .map((type) => (
                  <SelectItem key={type.key} value={type.key}>
                    {type.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Zone de dépôt des fichiers */}
      <div className="space-y-2">
        <Label className="text-sm font-semibold">2. Fichiers Shapefile (.shp, .shx, .dbf, .prj, .cpg)</Label>
        <div className="border-2 border-dashed border-gray-300 rounded-lg p-5 hover:border-emerald-500 transition-colors">
          <div className="flex flex-col items-center gap-2.5">
            <div className="p-2.5 bg-emerald-50 rounded-full">
              <Upload className="h-5 w-5 text-emerald-700" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-gray-700">
                Sélectionnez ensemble vos fichiers (.shp, .shx, .dbf et .prj / .cpg optionnels)
              </p>
            </div>
            <Input
              type="file"
              accept=".shp,.shx,.dbf,.prj,.cpg"
              multiple
              className="hidden"
              id="shapefile-upload"
              onChange={(e) => {
                const picked = e.target.files;
                if (picked) {
                  const next = { ...files };
                  Array.from(picked).forEach((file) => {
                    const ext = file.name.split(".").pop()?.toLowerCase();
                    if (ext === "shp") next.shp = file;
                    else if (ext === "shx") next.shx = file;
                    else if (ext === "dbf") next.dbf = file;
                    else if (ext === "prj") next.prj = file;
                    else if (ext === "cpg") next.cpg = file;
                  });
                  setFiles(next);
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => document.getElementById("shapefile-upload")?.click()}
            >
              Parcourir les fichiers
            </Button>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          {(["shp", "shx", "dbf", "prj", "cpg"] as const).map((ext) => {
            const f = files[ext];
            const optional = ext === "prj" || ext === "cpg";
            return (
              <div key={ext} className="flex items-center gap-1.5 truncate">
                <span className={f ? "text-emerald-600 font-bold" : optional ? "text-amber-600" : "text-red-600"}>
                  {f ? "✓" : optional ? "○" : "✗"}
                </span>
                <span className="font-semibold">.{ext}</span>
                {f && <span className="text-slate-500 truncate">({f.name})</span>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Chargement prévisualisation */}
      {previewLoading && (
        <div className="flex items-center justify-center gap-2 py-6 border rounded-lg bg-slate-50 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
          Lecture des colonnes du fichier .dbf, détection de l&apos;encodage et calcul des géométries...
        </div>
      )}

      {/* Étape 2 : Tableau de correspondance + Aperçu éditable */}
      {preview && !previewLoading && (
        <div className="space-y-4 border border-emerald-200 rounded-xl bg-emerald-50/30 p-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="font-semibold text-slate-900 flex items-center gap-2">
                <TableProperties className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>3. Correspondance des colonnes ({destTable})</span>
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Associez chaque colonne attendue par la base à une colonne du <code>.dbf</code>, ou saisissez une valeur fixe (ex: <strong>Pays</strong>) si elle manque.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <Badge variant="outline" className="bg-white">
                {activeFeatureCount} / {preview.totalFeatures} entité(s)
              </Badge>
              <Badge variant="outline" className="bg-white text-emerald-800 border-emerald-300">
                CRS : {preview.sourceProj}
              </Badge>
              {preview.detectedEncoding && (
                <Badge variant="outline" className="bg-white text-blue-800 border-blue-200 uppercase">
                  {preview.detectedEncoding}
                </Badge>
              )}
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-8 w-8 bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50 shrink-0"
                onClick={() => setIsAttributeModalOpen(true)}
                title="Ouvrir la table attributaire en plein écran (style QGIS)"
                aria-label="Ouvrir la table attributaire en plein écran"
              >
                <Maximize2 className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 shrink-0"
                onClick={runPreview}
                title="Relire le fichier"
                aria-label="Relire le fichier"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Tableau de mapping */}
          <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-slate-50">
                  <TableHead>Champ attendu (Table {destTable})</TableHead>
                  <TableHead>Colonne source (.dbf)</TableHead>
                  <TableHead>Valeur fixe / par défaut (si absent)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.targetSchema.map((field) => (
                  <TableRow key={field.key}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-sm text-slate-900">{field.label}</span>
                        <code className="text-[11px] px-1.5 py-0.5 bg-slate-100 rounded text-slate-700">{field.key}</code>
                        {field.required && (
                          <Badge className="bg-red-50 text-red-700 border-red-200 text-[10px]">Requis</Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{field.hint}</p>
                    </TableCell>
                    <TableCell>
                      <Select
                        value={columnMapping[field.key] || "__none__"}
                        onValueChange={(val) =>
                          setColumnMapping((prev) => ({
                            ...prev,
                            [field.key]: val,
                          }))
                        }
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Choisir colonne .dbf" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">- Aucune (utiliser valeur fixe) -</SelectItem>
                          {activeColumns.map((col) => (
                            <SelectItem key={col.originalKey} value={col.originalKey}>
                              {col.label}
                              {col.label !== col.originalKey ? ` (${col.originalKey})` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Input
                        value={defaultValues[field.key] || ""}
                        onChange={(e) =>
                          setDefaultValues((prev) => ({
                            ...prev,
                            [field.key]: e.target.value,
                          }))
                        }
                        placeholder={
                          field.key === "pays"
                            ? "Ex: Sénégal, Côte d'Ivoire..."
                            : field.key === "code"
                            ? "Laisser vide pour auto-générer"
                            : "Valeur par défaut optionnelle"
                        }
                        className="h-8 text-xs"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {hasCodeField && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoGenerateCode}
                onChange={(e) => setAutoGenerateCode(e.target.checked)}
              />
              <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>Générer automatiquement un <code>code</code> unique lorsque la colonne est absente du fichier</span>
            </label>
          )}

          {/* Aperçu des données finales (éditable + suppression de lignes + bouton QGIS plein écran) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span>
                  Aperçu et édition des {activeSampleRows.length} ligne(s)
                  {preview.totalFeatures > preview.sampleRows.length ? ` sur ${activeFeatureCount}` : ""} à importer
                </span>
              </Label>

              <div className="flex flex-wrap items-center gap-1.5">
                {selectedInlineRows.size > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-7 text-xs whitespace-nowrap shrink-0"
                    onClick={() => handleDeleteRows(Array.from(selectedInlineRows))}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Supprimer ({selectedInlineRows.size})
                  </Button>
                )}

                {deletedRowIndices.size > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs bg-white whitespace-nowrap shrink-0"
                    onClick={handleRestoreAllRows}
                  >
                    <RotateCcw className="h-3 w-3 mr-1" />
                    Restaurer ({deletedRowIndices.size})
                  </Button>
                )}

                {hasSurfaceOrPerimField && activeSampleRows.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                    onClick={() =>
                      handleApplyComputedMetrics({
                        rowIndices: activeRowIds,
                        applySurface: preview.targetSchema.some((f) => f.key === "surface_ha"),
                        applyPerimeter: preview.targetSchema.some((f) => f.key === "perimetre_m"),
                      })
                    }
                    title="Calculer et remplir automatiquement la superficie (Ha) et le périmètre (m) depuis les polygones"
                  >
                    <Calculator className="h-3.5 w-3.5 mr-1" />
                    Calculer Ha / m
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-white whitespace-nowrap shrink-0"
                  onClick={() => setIsAttributeModalOpen(true)}
                >
                  <Maximize2 className="h-3.5 w-3.5 mr-1" />
                  Table QGIS
                </Button>
              </div>
            </div>

            <div
              ref={sampleRowsWindow.scrollRef}
              onScroll={sampleRowsWindow.onScroll}
              className="bg-white rounded-lg border border-slate-200 max-h-[420px] overflow-y-auto overflow-x-auto subtle-scrollbar overscroll-contain"
            >
              <table className="w-max min-w-full table-fixed text-sm border-collapse">
                <colgroup>
                  <col className="w-[40px]" />
                  <col className="w-[48px]" />
                  {preview.targetSchema.map((field) => (
                    <col key={field.key} className="w-[175px]" />
                  ))}
                  <col className="w-[52px]" />
                </colgroup>
                <TableHeader className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                  <TableRow className="bg-slate-50">
                    <TableHead className="w-10 text-center px-2">
                      <Checkbox
                        checked={allInlineSelected}
                        onCheckedChange={toggleSelectAllInline}
                        aria-label="Sélectionner toutes les lignes"
                      />
                    </TableHead>
                    <TableHead className="w-12 text-center">#</TableHead>
                    {preview.targetSchema.map((field) => (
                      <TableHead key={field.key} className="truncate">{field.label}</TableHead>
                    ))}
                    <TableHead className="w-12 text-center">Suppr.</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeSampleRows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={preview.targetSchema.length + 3}
                        className="py-6 text-center text-xs text-slate-500"
                      >
                        Toutes les lignes ont été exclues. Cliquez sur « Restaurer » pour les rétablir.
                      </TableCell>
                    </TableRow>
                  ) : (
                    <>
                    {sampleRowsWindow.topSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td
                          colSpan={preview.targetSchema.length + 3}
                          style={{ height: sampleRowsWindow.topSpacerHeight, padding: 0, border: 0 }}
                        />
                      </tr>
                    )}
                    {sampleRowsWindow.visibleItems.map((row, idx) => {
                      const rIdx = Number(row.__rowIndex ?? sampleRowsWindow.startIndex + idx);
                      const isChecked = selectedInlineRows.has(rIdx);
                      return (
                        <TableRow key={rIdx} className={`h-[42px] ${isChecked ? "bg-red-50/40" : ""}`}>
                          <TableCell className="text-center px-2">
                            <Checkbox
                              checked={isChecked}
                              onCheckedChange={() => toggleInlineRow(rIdx)}
                              aria-label={`Sélectionner ligne ${rIdx + 1}`}
                            />
                          </TableCell>
                          <TableCell className="text-center text-xs text-slate-500 font-mono">
                            {rIdx + 1}
                          </TableCell>
                          {preview.targetSchema.map((field) => {
                            const val = computeCellPreview(row, rIdx, field.key);
                            return (
                              <TableCell key={field.key} className="p-1.5">
                                <Input
                                  value={val}
                                  onChange={(e) =>
                                    setRowOverrides((prev) => ({
                                      ...prev,
                                      [String(rIdx)]: {
                                        ...(prev[String(rIdx)] || {}),
                                        [field.key]: e.target.value,
                                      },
                                    }))
                                  }
                                  className={`h-7 text-xs ${
                                    field.required && !val ? "border-red-300 bg-red-50/40" : ""
                                  }`}
                                />
                              </TableCell>
                            );
                          })}
                          <TableCell className="text-center p-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-400 hover:text-red-600 hover:bg-red-50"
                              onClick={() => handleDeleteRows([rIdx])}
                              title="Supprimer cette ligne de l'import"
                              aria-label={`Supprimer ligne ${rIdx + 1}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {sampleRowsWindow.bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true" className="border-0">
                        <td
                          colSpan={preview.targetSchema.length + 3}
                          style={{ height: sampleRowsWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                        />
                      </tr>
                    )}
                    </>
                  )}
                </TableBody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modale plein écran style QGIS pour manipuler la table attributaire complète */}
      {preview && (
        <ShapefileAttributeTableDialog
          open={isAttributeModalOpen}
          onOpenChange={setIsAttributeModalOpen}
          destTable={destTable}
          sourceProj={preview.sourceProj}
          detectedEncoding={preview.detectedEncoding}
          rows={preview.sampleRows}
          columns={dbfColumnsState}
          columnMapping={columnMapping}
          targetSchema={preview.targetSchema}
          dbfCellEdits={dbfCellEdits}
          rowOverrides={rowOverrides}
          deletedRowIndices={deletedRowIndices}
          onEditDbfCell={handleEditDbfCell}
          onRenameColumn={handleRenameColumn}
          onDeleteColumns={handleDeleteColumns}
          onRestoreAllColumns={handleRestoreAllColumns}
          onDeleteRows={handleDeleteRows}
          onRestoreAllRows={handleRestoreAllRows}
          onApplyComputedMetrics={handleApplyComputedMetrics}
        />
      )}

      {/* Actions finales */}
      <div className="flex flex-wrap gap-3 pt-2">
        <Button
          type="button"
          className="flex-1 bg-emerald-700 hover:bg-emerald-800 whitespace-nowrap"
          disabled={
            uploading ||
            previewLoading ||
            !hasRequiredFiles ||
            !destTable ||
            !preview ||
            activeFeatureCount === 0 ||
            !isNameMapped ||
            ((destTable === "protected_zones" || destTable === "zones") && !protectedZoneType)
          }
          onClick={handleUpload}
        >
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Importation en cours...
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 mr-2" />
              Confirmer et Importer ({activeFeatureCount} entités)
            </>
          )}
        </Button>
        <Button type="button" variant="outline" className="whitespace-nowrap shrink-0" onClick={handleReset} disabled={uploading}>
          Annuler
        </Button>
      </div>
    </div>
  );
}
