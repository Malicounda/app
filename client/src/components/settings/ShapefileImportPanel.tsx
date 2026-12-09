import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/api";
import { CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Sparkles, TableProperties, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { FaDrawPolygon, FaLeaf, FaMapMarkedAlt, FaPaw } from "react-icons/fa";

interface TargetFieldSpec {
  key: string;
  label: string;
  required: boolean;
  hint: string;
}

interface PreviewResponse {
  ok: boolean;
  totalFeatures: number;
  dbfColumns: string[];
  sampleRows: Array<Record<string, any>>;
  sourceProj: string;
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
  }>({ shp: null, shx: null, dbf: null, prj: null });

  const [previewLoading, setPreviewLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [defaultValues, setDefaultValues] = useState<Record<string, string>>({});
  const [rowOverrides, setRowOverrides] = useState<Record<string, Record<string, string>>>({});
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
      fd.append("destTable", destTable);

      const res = await apiRequest<PreviewResponse>("POST", "/api/shapefile/preview", fd);
      if (!res.ok || !res.data?.ok) {
        throw new Error(res.error || res.data?.error || "Impossible d'analyser le shapefile");
      }
      setPreview(res.data);
      setColumnMapping(res.data.suggestedMapping || {});
      setDefaultValues({});
      setRowOverrides({});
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
  }, [destTable, files.shp, files.shx, files.dbf]);

  const computeCellPreview = (row: Record<string, any>, rowIdx: number, fieldKey: string): string => {
    const ov = rowOverrides[String(rowIdx)]?.[fieldKey];
    if (ov !== undefined) return ov;

    const mappedCol = columnMapping[fieldKey];
    if (mappedCol && mappedCol !== "__none__") {
      const val = row[mappedCol];
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        return String(val).trim();
      }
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

  const handleReset = () => {
    setFiles({ shp: null, shx: null, dbf: null, prj: null });
    setLayerName("");
    setDestTable("");
    setProtectedZoneType("");
    setPreview(null);
    setColumnMapping({});
    setDefaultValues({});
    setRowOverrides({});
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
      const fd = new FormData();
      fd.append("shp", files.shp!);
      fd.append("shx", files.shx!);
      fd.append("dbf", files.dbf!);
      if (files.prj) fd.append("prj", files.prj);
      fd.append("destTable", destTable);
      fd.append("layerName", layerName.trim());
      if ((destTable === "protected_zones" || destTable === "zones") && protectedZoneType) {
        fd.append("protectedZoneType", protectedZoneType);
      }
      fd.append("columnMapping", JSON.stringify(columnMapping));
      fd.append("defaultValues", JSON.stringify(defaultValues));
      fd.append("rowOverrides", JSON.stringify(rowOverrides));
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
  const primaryNameField = preview?.targetSchema?.find((f) => f.key === "nom" || f.key === "name");
  const isNameMapped = Boolean(
    primaryNameField &&
      ((columnMapping[primaryNameField.key] && columnMapping[primaryNameField.key] !== "__none__") ||
        (defaultValues[primaryNameField.key] && defaultValues[primaryNameField.key].trim() !== "") ||
        layerName.trim() !== "")
  );

  return (
    <div className="space-y-5">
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
        <Label className="text-sm font-semibold">2. Fichiers Shapefile (.shp, .shx, .dbf, .prj)</Label>
        <div className="border-2 border-dashed border-gray-300 rounded-lg p-5 hover:border-emerald-500 transition-colors">
          <div className="flex flex-col items-center gap-2.5">
            <div className="p-2.5 bg-emerald-50 rounded-full">
              <Upload className="h-5 w-5 text-emerald-700" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-gray-700">
                Sélectionnez ensemble vos fichiers (.shp, .shx, .dbf et .prj optionnel)
              </p>
            </div>
            <Input
              type="file"
              accept=".shp,.shx,.dbf,.prj"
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
                  });
                  setFiles(next);
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => document.getElementById("shapefile-upload")?.click()}
            >
              Parcourir les fichiers
            </Button>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {(["shp", "shx", "dbf", "prj"] as const).map((ext) => {
            const f = files[ext];
            const optional = ext === "prj";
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
          Lecture des colonnes du fichier .dbf et détection de la projection...
        </div>
      )}

      {/* Étape 2 : Tableau de correspondance + Aperçu éditable */}
      {preview && !previewLoading && (
        <div className="space-y-4 border border-emerald-200 rounded-xl bg-emerald-50/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-semibold text-slate-900 flex items-center gap-2">
                <TableProperties className="h-4 w-4 text-emerald-700" />
                3. Correspondance des colonnes ({destTable})
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Associez chaque colonne attendue par la base à une colonne du <code>.dbf</code>, ou saisissez une valeur fixe (ex: <strong>Pays</strong>) si elle manque.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="bg-white">
                {preview.totalFeatures} entité(s)
              </Badge>
              <Badge variant="outline" className="bg-white text-emerald-800 border-emerald-300">
                CRS : {preview.sourceProj}
              </Badge>
              <Button type="button" size="sm" variant="ghost" onClick={runPreview} title="Relire le fichier">
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Tableau de mapping */}
          <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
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
                      <div className="flex items-center gap-1.5">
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
                          {preview.dbfColumns.map((col) => (
                            <SelectItem key={col} value={col}>
                              {col}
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
              <Sparkles className="h-3.5 w-3.5 text-emerald-700" />
              Générer automatiquement un <code>code</code> unique lorsque la colonne est absente du fichier
            </label>
          )}

          {/* Aperçu des données finales (éditable) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                Aperçu et édition des {preview.sampleRows.length} ligne(s)
                {preview.totalFeatures > preview.sampleRows.length ? ` sur ${preview.totalFeatures}` : ""} à importer
              </Label>
            </div>
            <div className="bg-white rounded-lg border border-slate-200 max-h-[420px] overflow-y-auto overflow-x-auto subtle-scrollbar overscroll-contain">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                  <TableRow className="bg-slate-50">
                    <TableHead className="w-12 text-center">#</TableHead>
                    {preview.targetSchema.map((field) => (
                      <TableHead key={field.key}>{field.label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.sampleRows.map((row, rIdx) => (
                    <TableRow key={rIdx}>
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
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      )}

      {/* Actions finales */}
      <div className="flex gap-3 pt-2">
        <Button
          type="button"
          className="flex-1 bg-emerald-700 hover:bg-emerald-800"
          disabled={
            uploading ||
            previewLoading ||
            !hasRequiredFiles ||
            !destTable ||
            !preview ||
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
              Confirmer et Importer ({preview?.totalFeatures ?? 0} entités)
            </>
          )}
        </Button>
        <Button type="button" variant="outline" onClick={handleReset} disabled={uploading}>
          Annuler
        </Button>
      </div>
    </div>
  );
}
