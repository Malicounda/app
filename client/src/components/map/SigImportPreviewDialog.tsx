import L from 'leaflet';
import { sanitizeFeatureCollectionForLeaflet } from '@/lib/leafletGeoJsonSanitizer';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  FileUp,
  Focus,
  Layers,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Table2,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import { resolveApiUrl } from '@/utils/environment';
import { repairMojibakeText } from '../../../../shared/textEncoding';
import type { SigWorkLayer } from './SigWorkbenchBar';

type SigCrsChoiceUi = 'auto' | 'EPSG:4326' | 'EPSG:32628' | 'EPSG:32629' | 'EPSG:3857';

interface SigPreviewLayerSummary {
  layerId: string;
  name: string;
  format: string;
  appliedCrs: string;
  missingPrj: boolean;
  cadColor?: string;
  featureCount: number;
  geometryTypes: string[];
  warnings: string[];
  areaHa: number;
  perimKm: number;
  regions: string[];
}

interface SigPreviewFeatureSummary {
  idx: number;
  layerId: string;
  layerName: string;
  name: string;
  geomType: string;
  areaHa: number;
  perimKm: number;
  centroidLon?: number | null;
  centroidLat?: number | null;
  utmX?: number | null;
  utmY?: number | null;
  regions: string[];
  departements: string[];
  outOfBounds: boolean;
}

interface SigPreviewResponse {
  meta: {
    format: string;
    baseName: string;
    detectedCrs: string;
    appliedCrs: string;
    crsSource: string;
    swappedAxes: boolean;
    manualSwapAxes?: boolean;
    axisSwapSuggested?: boolean;
    axisSwapReason?: string | null;
    detectedCoordFormat?: 'DD' | 'DMS' | 'UTM28N' | 'UTM29N' | null;
    ignoredArchiveFiles?: string[];
    outsideSenegal: boolean;
    outOfBoundsCount: number;
    featureCount: number;
    layerCount?: number;
    missingPrj?: boolean;
    geometryTypes: string[];
    warnings: string[];
    csvColumns?: string[];
    csvXColumn?: string | null;
    csvYColumn?: string | null;
    csvWktColumn?: string | null;
    csvGroupByColumn?: string | null;
    csvGeometryMode?: 'points' | 'line' | 'polygon';
    needsColumnMapping?: boolean;
    isLocalCad?: boolean;
    cadGeorefApplied?: boolean;
    cadLocalBounds?: {
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      width: number;
      height: number;
      insUnitsCode?: number | null;
    } | null;
  };
  layers: SigPreviewLayerSummary[];
  previewGeoJson: GeoJSON.FeatureCollection;
  featuresSummary: SigPreviewFeatureSummary[];
  attributeColumns: string[];
  detectedRegions: string[];
  detectedDepartements: string[];
  totalSurfaceHa: number;
  totalPerimeterKm: number;
}

interface SigImportPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (layers: SigWorkLayer[], meta?: any) => void;
}

const MULTI_LAYER_PALETTE = [
  '#dc2626',
  '#0b5d3f',
  '#2563eb',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#e11d48',
  '#16a34a',
];

function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const ACCEPTED_EXTENSIONS =
  '.zip,.shp,.dbf,.prj,.cpg,.gpkg,.fgb,.sqlite,.db,.tab,.mif,.mid,.geojson,.json,.topojson,.geojsonl,.ndjson,.jsonl,.kml,.kmz,.csv,.tsv,.txt,.xlsx,.gpx,.gml,.dxf,.dwg';

function getAuthHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem('scodi_token') || localStorage.getItem('token') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export const SigImportPreviewDialog: React.FC<SigImportPreviewDialogProps> = ({
  open,
  onOpenChange,
  onImported,
}) => {
  const { toast } = useToast();

  const [fullscreen, setFullscreen] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);

  // Fichiers et réglages d'import
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [importCrs, setImportCrs] = useState<SigCrsChoiceUi>('auto');
  const [importCustomName, setImportCustomName] = useState('');
  const [importColor, setImportColor] = useState('#0b5d3f');
  const [importNoFill, setImportNoFill] = useState(false);
  const [splitPerFeature, setSplitPerFeature] = useState(true);
  const [layerColors, setLayerColors] = useState<Record<string, string>>({});
  const [layerNoFill, setLayerNoFill] = useState<Record<string, boolean>>({});
  const [featureColors, setFeatureColors] = useState<Record<number, string>>({});
  const [featureNoFill, setFeatureNoFill] = useState<Record<number, boolean>>({});
  const [deletedIndices, setDeletedIndices] = useState<Set<number>>(new Set());
  const [importXCol, setImportXCol] = useState('');
  const [importYCol, setImportYCol] = useState('');
  const [importSwapAxes, setImportSwapAxes] = useState(false);
  const [importGeomMode, setImportGeomMode] = useState<'points' | 'line' | 'polygon'>('points');
  const [importGroupByCol, setImportGroupByCol] = useState('');

  // Calage géographique optionnel pour les plans AutoCAD DWG/DXF en coordonnées locales
  const [cadGeoref, setCadGeoref] = useState<{
    anchorLat: number;
    anchorLon: number;
    unitMeters: number;
    rotationDeg: number;
  } | null>(null);
  const [cadGeorefOpen, setCadGeorefOpen] = useState(false);
  const [cadPickOnMap, setCadPickOnMap] = useState(false);
  const [cadLatDraft, setCadLatDraft] = useState('14.7167');
  const [cadLonDraft, setCadLonDraft] = useState('-17.4677');
  const [cadUnitDraft, setCadUnitDraft] = useState<number>(1);
  const [cadRotDraft, setCadRotDraft] = useState('0');

  // Résultat d'aperçu serveur + sélection interactive
  const [previewData, setPreviewData] = useState<SigPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const deferredSearch = useDeferredValue(tableSearch);
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [basemap, setBasemap] = useState<'none' | 'hybrid' | 'osm'>('none');
  const [mapScale, setMapScale] = useState<{ denominator: number; barPx: number; label: string }>({
    denominator: 4500000,
    barPx: 54,
    label: '100 km',
  });

  // Édition type Table attributaire directement dans la prévisualisation
  const [tableEditMode, setTableEditMode] = useState(false);
  const [renamedFeatures, setRenamedFeatures] = useState<Record<number, string>>({});
  const [inlineNameIdx, setInlineNameIdx] = useState<number | null>(null);
  const [inlineNameDraft, setInlineNameDraft] = useState('');
  const [editedCells, setEditedCells] = useState<Record<number, Record<string, string>>>({});
  const [excludedColumns, setExcludedColumns] = useState<Set<string>>(new Set());
  const [addedColumns, setAddedColumns] = useState<string[]>([]);
  const [renamedColumns, setRenamedColumns] = useState<Record<string, string>>({});
  const [addingColDraft, setAddingColDraft] = useState<string | null>(null);
  const [renamingColState, setRenamingColState] = useState<{ origKey: string; currentLabel: string; draft: string } | null>(null);
  const [includeMetrics, setIncludeMetrics] = useState(false);
  const [includeCoords, setIncludeCoords] = useState(false);
  const [frozenColCount, setFrozenColCount] = useState<0 | 1 | 2>(1);
  const [fileSectionOpen, setFileSectionOpen] = useState(true);
  const [summarySectionOpen, setSummarySectionOpen] = useState(true);

  // Références Leaflet pour la carte d'aperçu 2D
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const featureLayerByIdxRef = useRef<Map<number, L.Layer>>(new Map());
  const selectedIndicesRef = useRef<Set<number>>(selectedIndices);
  selectedIndicesRef.current = selectedIndices;
  const focusedIdxRef = useRef<number | null>(focusedIdx);
  focusedIdxRef.current = focusedIdx;
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const headerCheckboxRef = useRef<HTMLInputElement | null>(null);

  // Sur Desktop Electron, masquer les boutons Windows (-, [], X) en plein écran
  useEffect(() => {
    const shouldHide = open && fullscreen;
    const bridge =
      typeof window !== 'undefined'
        ? ((window as any)?.chasseDesktop || (window as any)?.electronAPI)
        : null;
    if (typeof bridge?.setWindowControlsHidden === 'function') {
      void bridge.setWindowControlsHidden(shouldHide);
    }
    return () => {
      if (shouldHide && typeof bridge?.setWindowControlsHidden === 'function') {
        void bridge.setWindowControlsHidden(false);
      }
    };
  }, [open, fullscreen]);

  const resetEdits = useCallback(() => {
    setTableEditMode(false);
    setRenamedFeatures({});
    setInlineNameIdx(null);
    setInlineNameDraft('');
    setEditedCells({});
    setExcludedColumns(new Set());
    setAddedColumns([]);
    setRenamedColumns({});
    setAddingColDraft(null);
    setRenamingColState(null);
    setIncludeMetrics(false);
    setIncludeCoords(false);
    setFeatureColors({});
    setFeatureNoFill({});
    setDeletedIndices(new Set());
  }, []);

  const resetAll = useCallback(() => {
    setPendingFiles([]);
    setImportCrs('auto');
    setImportCustomName('');
    setImportNoFill(false);
    setLayerColors({});
    setLayerNoFill({});
    setImportXCol('');
    setImportYCol('');
    setImportSwapAxes(false);
    setImportGeomMode('points');
    setImportGroupByCol('');
    setPreviewData(null);
    setPreviewError(null);
    setSelectedIndices(new Set());
    setFocusedIdx(null);
    setTableSearch('');
    setRegionFilter('ALL');
    resetEdits();
  }, [resetEdits]);

  const buildFormData = useCallback(
    (
      files: File[],
      opts: {
        crs: SigCrsChoiceUi;
        customName?: string;
        color?: string;
        fillOpacity?: number;
        layerColors?: Record<string, string>;
        layerFillOpacities?: Record<string, number>;
        featureColors?: Record<string, string>;
        featureFillOpacities?: Record<string, number>;
        xColumn?: string;
        yColumn?: string;
        swapAxes?: boolean;
        geometryMode?: 'points' | 'line' | 'polygon';
        groupByColumn?: string;
        selectedLayerIds?: string[];
        selectedFeatureIndices?: number[];
        excludedColumns?: string[];
        addedColumns?: string[];
        renamedColumns?: Record<string, string>;
        featureNameOverrides?: Record<string, string>;
        editedPropertiesByIdx?: Record<string, Record<string, string>>;
        includeMetrics?: boolean;
        includeCoords?: boolean;
        splitPerFeature?: boolean;
        cadGeoref?: {
          anchorLat: number;
          anchorLon: number;
          unitMeters: number;
          rotationDeg?: number;
        } | null;
      }
    ) => {
      const fd = new FormData();
      if (files.length === 1) {
        const ext = (files[0].name.split('.').pop() || '').toLowerCase();
        if (ext === 'shp') fd.append('shp', files[0]);
        else fd.append('file', files[0]);
      } else {
        for (const f of files) {
          const ext = (f.name.split('.').pop() || '').toLowerCase();
          if (['shp', 'dbf', 'prj', 'cpg'].includes(ext)) fd.append(ext, f);
          else fd.append('file', f);
        }
      }
      fd.append('crs', opts.crs);
      if (opts.customName?.trim()) fd.append('name', opts.customName.trim());
      if (opts.color) fd.append('color', opts.color);
      if (opts.fillOpacity !== undefined && Number.isFinite(opts.fillOpacity)) {
        fd.append('fillOpacity', String(opts.fillOpacity));
      }
      if (opts.layerColors && Object.keys(opts.layerColors).length > 0) {
        fd.append('layerColors', JSON.stringify(opts.layerColors));
      }
      if (opts.layerFillOpacities && Object.keys(opts.layerFillOpacities).length > 0) {
        fd.append('layerFillOpacities', JSON.stringify(opts.layerFillOpacities));
      }
      if (opts.featureColors && Object.keys(opts.featureColors).length > 0) {
        fd.append('featureColors', JSON.stringify(opts.featureColors));
      }
      if (opts.featureFillOpacities && Object.keys(opts.featureFillOpacities).length > 0) {
        fd.append('featureFillOpacities', JSON.stringify(opts.featureFillOpacities));
      }
      if (opts.xColumn) fd.append('xColumn', opts.xColumn);
      if (opts.yColumn) fd.append('yColumn', opts.yColumn);
      if (opts.swapAxes) fd.append('swapAxes', 'true');
      if (opts.geometryMode) fd.append('geometryMode', opts.geometryMode);
      if (opts.groupByColumn) fd.append('groupByColumn', opts.groupByColumn);
      if (opts.selectedLayerIds) fd.append('selectedLayerIds', JSON.stringify(opts.selectedLayerIds));
      if (opts.selectedFeatureIndices) fd.append('selectedFeatureIndices', JSON.stringify(opts.selectedFeatureIndices));
      if (opts.excludedColumns && opts.excludedColumns.length > 0) {
        fd.append('excludedColumns', JSON.stringify(opts.excludedColumns));
      }
      if (opts.addedColumns && opts.addedColumns.length > 0) {
        fd.append('addedColumns', JSON.stringify(opts.addedColumns));
      }
      if (opts.renamedColumns && Object.keys(opts.renamedColumns).length > 0) {
        fd.append('renamedColumns', JSON.stringify(opts.renamedColumns));
      }
      if (opts.featureNameOverrides && Object.keys(opts.featureNameOverrides).length > 0) {
        fd.append('featureNameOverrides', JSON.stringify(opts.featureNameOverrides));
      }
      if (opts.editedPropertiesByIdx && Object.keys(opts.editedPropertiesByIdx).length > 0) {
        fd.append('editedPropertiesByIdx', JSON.stringify(opts.editedPropertiesByIdx));
      }
      if (opts.includeMetrics) fd.append('includeMetrics', 'true');
      if (opts.includeCoords) fd.append('includeCoords', 'true');
      if (opts.splitPerFeature) fd.append('splitPerFeature', 'true');
      if (opts.cadGeoref) fd.append('cadGeoref', JSON.stringify(opts.cadGeoref));
      return fd;
    },
    []
  );

  const runPreview = useCallback(
    async (
      files: File[],
      opts: {
        crs: SigCrsChoiceUi;
        xColumn?: string;
        yColumn?: string;
        swapAxes?: boolean;
        geometryMode?: 'points' | 'line' | 'polygon';
        groupByColumn?: string;
        preserveName?: boolean;
        cadGeoref?: {
          anchorLat: number;
          anchorLon: number;
          unitMeters: number;
          rotationDeg?: number;
        } | null;
      }
    ) => {
      if (files.length === 0) return;
      previewAbortRef.current?.abort();
      const abortController = new AbortController();
      previewAbortRef.current = abortController;
      const timeoutId = window.setTimeout(() => abortController.abort(), 90_000);
      const reqSeq = ++previewSeqRef.current;
      setPreviewing(true);
      setPreviewError(null);
      try {
        const res = await fetch(resolveApiUrl('/api/sig-workbench/preview'), {
          method: 'POST',
          headers: getAuthHeaders(),
          credentials: 'include',
          body: buildFormData(files, opts),
          signal: abortController.signal,
        });
        const json = (await res.json().catch(() => null)) as (SigPreviewResponse & { message?: string }) | null;
        if (reqSeq !== previewSeqRef.current) return;
        if (!res.ok || !json) {
          setPreviewData(null);
          setSelectedIndices(new Set());
          setPreviewError(json?.message || 'Fichier SIG non reconnu.');
          return;
        }
        const localMainFile = files.find((f) => /\.shp$/i.test(f.name)) || files[0];
        const localBaseName = localMainFile ? localMainFile.name.replace(/\.[^.]+$/, '').normalize('NFC') : '';
        const cleanBaseName = localBaseName || (json.meta?.baseName ? repairMojibakeText(json.meta.baseName) : '');
        const safeMeta = {
          ...(json.meta || ({} as SigPreviewResponse['meta'])),
          baseName: cleanBaseName,
          geometryTypes: Array.isArray(json.meta?.geometryTypes) ? json.meta.geometryTypes : [],
          warnings: Array.isArray(json.meta?.warnings) ? json.meta.warnings : [],
        };
        const safeFeaturesSummary = Array.isArray(json.featuresSummary) ? json.featuresSummary : [];
        const safeLayers = Array.isArray(json.layers) ? json.layers : [];
        const safeRegions = Array.isArray(json.detectedRegions) ? json.detectedRegions : [];
        const safeDepartements = Array.isArray(json.detectedDepartements) ? json.detectedDepartements : [];
        const safeAttrCols = Array.isArray(json.attributeColumns) ? json.attributeColumns : [];
        const safePreviewGeoJson =
          json.previewGeoJson && Array.isArray(json.previewGeoJson.features)
            ? json.previewGeoJson
            : { type: 'FeatureCollection' as const, features: [] };

        const normalizedData: SigPreviewResponse = {
          meta: safeMeta,
          layers: safeLayers,
          previewGeoJson: safePreviewGeoJson,
          featuresSummary: safeFeaturesSummary,
          attributeColumns: safeAttrCols,
          detectedRegions: safeRegions,
          detectedDepartements: safeDepartements,
          totalSurfaceHa: Number(json.totalSurfaceHa || 0),
          totalPerimeterKm: Number(json.totalPerimeterKm || 0),
        };
        setPreviewData(normalizedData);
        const isCadFormat =
          safeMeta.format === 'DXF' ||
          safeMeta.format === 'DWG' ||
          safeLayers.some((l) => l.format === 'DXF' || l.format === 'DWG');
        if (!opts.preserveName) {
          setImportCustomName(cleanBaseName);
          resetEdits();
          if (isCadFormat) {
            // Rendu filaire AutoCAD fidèle par défaut (contour seul + couleurs d'origine)
            setImportNoFill(true);
            const cadLayerColors: Record<string, string> = {};
            const cadLayerNoFill: Record<string, boolean> = {};
            safeLayers.forEach((l) => {
              if (l.cadColor) cadLayerColors[l.layerId] = l.cadColor;
              cadLayerNoFill[l.layerId] = true;
            });
            setLayerColors(cadLayerColors);
            setLayerNoFill(cadLayerNoFill);
            // Si plan AutoCAD local (non géoréférencé), rester en vue 2D propre (fond blanc) sans dériver en mer
            if (safeMeta.isLocalCad && !opts.cadGeoref) {
              setBasemap('none');
              const uCode = safeMeta.cadLocalBounds?.insUnitsCode;
              if (uCode === 4) setCadUnitDraft(0.001);
              else if (uCode === 5) setCadUnitDraft(0.01);
              else if (uCode === 6) setCadUnitDraft(1);
              else if ((safeMeta.cadLocalBounds?.width || 0) > 10_000) setCadUnitDraft(0.001);
              else setCadUnitDraft(1);
            }
          }
        }
        if (safeMeta.csvColumns && safeMeta.csvColumns.length > 0) {
          if (!opts.xColumn && safeMeta.csvXColumn) setImportXCol(safeMeta.csvXColumn);
          if (!opts.yColumn && safeMeta.csvYColumn) setImportYCol(safeMeta.csvYColumn);
        }
        const allIds = new Set<number>(safeFeaturesSummary.map((f) => f.idx));
        setSelectedIndices(allIds);
        setFocusedIdx(null);
        setRegionFilter('ALL');
      } catch (err: any) {
        if (reqSeq !== previewSeqRef.current) return;
        setPreviewData(null);
        setSelectedIndices(new Set());
        if (err?.name === 'AbortError') {
          setPreviewError(
            "L'analyse de ce fichier SIG a dépassé le délai autorisé. Essayez avec une couche plus légère ou réessayez."
          );
        } else {
          setPreviewError(
            "Impossible de joindre le serveur SIG pour analyser ce fichier. Vérifiez la connexion ou redémarrez le serveur local."
          );
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (reqSeq === previewSeqRef.current) {
          setPreviewing(false);
        }
      }
    },
    [buildFormData, resetEdits]
  );

  const handleSelectFiles = useCallback(
    (filesList: File[]) => {
      if (filesList.length === 0) return;
      setPendingFiles(filesList);
      setImportCrs('auto');
      setImportCustomName('');
      setImportNoFill(false);
      setLayerColors({});
      setLayerNoFill({});
      setImportXCol('');
      setImportYCol('');
      setImportSwapAxes(false);
      setImportGeomMode('points');
      setImportGroupByCol('');
      setCadGeoref(null);
      setCadGeorefOpen(false);
      setCadPickOnMap(false);
      resetEdits();
      void runPreview(filesList, { crs: 'auto', geometryMode: 'points', swapAxes: false });
    },
    [runPreview, resetEdits]
  );

  // Couleur et mode sans remplissage associés à chaque couche (dynamiques)
  const layerColorMap = useMemo(() => {
    const map = new Map<string, string>();
    const layers = previewData?.layers || [];
    if (layers.length <= 1) {
      if (layers[0]) map.set(layers[0].layerId, layerColors[layers[0].layerId] || importColor);
      return map;
    }
    layers.forEach((l, i) => {
      map.set(
        l.layerId,
        layerColors[l.layerId] || l.cadColor || MULTI_LAYER_PALETTE[i % MULTI_LAYER_PALETTE.length]
      );
    });
    return map;
  }, [previewData?.layers, importColor, layerColors]);

  const layerNoFillMap = useMemo(() => {
    const map = new Map<string, boolean>();
    const layers = previewData?.layers || [];
    if (layers.length <= 1) {
      if (layers[0]) map.set(layers[0].layerId, layerNoFill[layers[0].layerId] ?? importNoFill);
      return map;
    }
    layers.forEach((l) => {
      map.set(l.layerId, layerNoFill[l.layerId] ?? importNoFill);
    });
    return map;
  }, [previewData?.layers, importNoFill, layerNoFill]);

  const updateDynamicScale = useCallback((map: L.Map | null) => {
    if (!map) return;
    try {
      const center = map.getCenter();
      const zoom = map.getZoom();
      const latRad = (center.lat * Math.PI) / 180;
      const metersPerPx = (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom);
      if (!Number.isFinite(metersPerPx) || metersPerPx <= 0) return;

      // Dénominateur d'échelle cartographique standard (96 DPI = 0,000264583 m/px)
      const rawDenom = Math.max(100, Math.round(metersPerPx / 0.000264583));
      const denomStep = rawDenom >= 1_000_000 ? 50_000 : rawDenom >= 100_000 ? 5_000 : rawDenom >= 10_000 ? 500 : 100;
      const denominator = Math.max(100, Math.round(rawDenom / denomStep) * denomStep);

      // Barre graphique lisible (cible ~56 px)
      const targetMeters = metersPerPx * 56;
      const niceSteps = [
        10, 20, 50, 100, 200, 500,
        1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000,
      ];
      let chosen = niceSteps[niceSteps.length - 1];
      for (const s of niceSteps) {
        if (s >= targetMeters * 0.65) {
          chosen = s;
          break;
        }
      }
      const barPx = Math.max(26, Math.min(78, Math.round(chosen / metersPerPx)));
      const label = chosen >= 1_000 ? `${(chosen / 1_000).toLocaleString('fr-FR')} km` : `${chosen} m`;
      setMapScale({ denominator, barPx, label });
    } catch {
      // ignorer si carte non prête
    }
  }, []);

  // Initialisation et cycle de vie de la carte Leaflet d'aperçu
  useEffect(() => {
    if (!open) {
      previewAbortRef.current?.abort();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        tileLayerRef.current = null;
        geoLayerRef.current = null;
        featureLayerByIdxRef.current.clear();
      }
      return;
    }

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    const timer = window.setTimeout(() => {
      if (cancelled || !mapContainerRef.current || mapRef.current) return;
      const map = L.map(mapContainerRef.current, {
        center: [14.5, -14.45],
        zoom: 7,
        zoomControl: true,
        attributionControl: false,
        preferCanvas: true,
      });
      mapRef.current = map;

      if (basemap !== 'none') {
        const tileUrl =
          basemap === 'hybrid'
            ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
            : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
        tileLayerRef.current = L.tileLayer(tileUrl, { maxZoom: 20 }).addTo(map);
      }

      const handleScaleChange = () => updateDynamicScale(map);
      map.on('zoomend moveend resize', handleScaleChange);
      updateDynamicScale(map);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize({ animate: false });
          updateDynamicScale(map);
        });
        resizeObserver.observe(mapContainerRef.current);
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      resizeObserver?.disconnect();
    };
  }, [open, updateDynamicScale]);

  // Bascule du fond de carte (Aucun fond blanc / Google Hybride / OSM)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (basemap === 'none') return;
    const tileUrl =
      basemap === 'hybrid'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    tileLayerRef.current = L.tileLayer(tileUrl, { maxZoom: 20 }).addTo(map);
  }, [basemap]);

  // Redimensionner la carte lors du passage plein écran
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize({ animate: false });
      updateDynamicScale(mapRef.current);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [fullscreen, updateDynamicScale]);

  const applyCadGeoref = useCallback(
    (latVal: number, lonVal: number, unitVal: number, rotVal: number) => {
      if (!Number.isFinite(latVal) || !Number.isFinite(lonVal) || !Number.isFinite(unitVal) || unitVal <= 0) {
        return;
      }
      const nextGeoref = {
        anchorLat: Number(latVal.toFixed(6)),
        anchorLon: Number(lonVal.toFixed(6)),
        unitMeters: unitVal,
        rotationDeg: Number.isFinite(rotVal) ? rotVal : 0,
      };
      setCadGeoref(nextGeoref);
      setCadLatDraft(String(nextGeoref.anchorLat));
      setCadLonDraft(String(nextGeoref.anchorLon));
      setCadPickOnMap(false);
      setBasemap('hybrid');
      void runPreview(pendingFiles, {
        crs: importCrs,
        xColumn: importXCol || undefined,
        yColumn: importYCol || undefined,
        swapAxes: importSwapAxes,
        geometryMode: importGeomMode,
        groupByColumn: importGroupByCol || undefined,
        preserveName: true,
        cadGeoref: nextGeoref,
      });
    },
    [pendingFiles, importCrs, importXCol, importYCol, importSwapAxes, importGeomMode, importGroupByCol, runPreview]
  );

  // Mode clic direct sur la carte du Sénégal pour poser l'ancre du plan AutoCAD local
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cadPickOnMap) return;
    const container = map.getContainer();
    const prevCursor = container.style.cursor;
    container.style.cursor = 'crosshair';
    const onMapClick = (e: L.LeafletMouseEvent) => {
      const rot = Number(cadRotDraft.replace(',', '.')) || 0;
      applyCadGeoref(e.latlng.lat, e.latlng.lng, cadUnitDraft, rot);
    };
    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
      container.style.cursor = prevCursor;
    };
  }, [cadPickOnMap, cadUnitDraft, cadRotDraft, applyCadGeoref]);

  const isCadPreview =
    previewData?.meta?.format === 'DXF' ||
    previewData?.meta?.format === 'DWG' ||
    (previewData?.layers || []).some((l) => l.format === 'DXF' || l.format === 'DWG');

  const computeStyleForIdx = useCallback(
    (idx: number, layerId: string, isPoint: boolean, cadEntityColor?: string) => {
      const isChecked = selectedIndicesRef.current.has(idx);
      const isFocused = focusedIdxRef.current === idx;
      const baseColor =
        featureColors[idx] ||
        layerColors[layerId] ||
        cadEntityColor ||
        layerColorMap.get(layerId) ||
        importColor;
      const isNoFill =
        idx in featureNoFill
          ? Boolean(featureNoFill[idx])
          : (layerNoFillMap.get(layerId) ?? importNoFill);
      const baseWeight = isPoint ? 1.8 : isCadPreview ? 1.25 : 2.2;
      if (isFocused) {
        return {
          color: baseColor,
          fillColor: baseColor,
          weight: isPoint ? 2.8 : isCadPreview ? 2.4 : 3.4,
          opacity: 1,
          fill: !isNoFill,
          fillOpacity: isNoFill ? 0 : isPoint ? 0.95 : 0.42,
          dashArray: isChecked ? (undefined as string | undefined) : '5 4',
          radius: 8,
        };
      }
      if (!isChecked) {
        return {
          color: baseColor,
          fillColor: baseColor,
          weight: isCadPreview ? 0.8 : 1.5,
          opacity: 0.42,
          fill: !isNoFill,
          fillOpacity: isNoFill ? 0 : 0.08,
          dashArray: '4 4',
          radius: 4.5,
        };
      }
      return {
        color: baseColor,
        fillColor: baseColor,
        weight: baseWeight,
        opacity: 0.95,
        fill: !isNoFill,
        fillOpacity: isNoFill ? 0 : isPoint ? 0.85 : 0.34,
        dashArray: undefined as string | undefined,
        radius: 6,
      };
    },
    [importColor, importNoFill, layerColors, layerColorMap, layerNoFillMap, featureColors, featureNoFill, isCadPreview]
  );

  // Recadrer la carte sur les entités visibles (uniquement si coordonnées géographiques valides)
  const fitMapToPreview = useCallback(() => {
    const map = mapRef.current;
    const gl = geoLayerRef.current;
    if (!map || !gl) return;
    try {
      const bounds = gl.getBounds();
      if (
        bounds.isValid() &&
        bounds.getSouth() >= -85 &&
        bounds.getNorth() <= 85 &&
        bounds.getWest() >= -180 &&
        bounds.getEast() <= 180
      ) {
        map.fitBounds(bounds, { padding: [26, 26], maxZoom: 16 });
      } else {
        map.setView([14.5, -14.45], 7);
      }
    } catch {
      // ignorer géométries vides
    }
  }, []);

  // Reconstruire la couche GeoJSON d'aperçu quand les données changent
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (geoLayerRef.current) {
      map.removeLayer(geoLayerRef.current);
      geoLayerRef.current = null;
    }
    featureLayerByIdxRef.current.clear();

    const rawFc = previewData?.previewGeoJson;
    if (!rawFc || !Array.isArray(rawFc.features) || rawFc.features.length === 0) return;

    const visibleGeoFeatures =
      deletedIndices.size === 0
        ? rawFc.features
        : rawFc.features.filter((f: any) => !deletedIndices.has(Number(f?.properties?.__previewIdx ?? -1)));
    const fc = sanitizeFeatureCollectionForLeaflet({
      type: 'FeatureCollection',
      features: visibleGeoFeatures,
    });
    if (fc.features.length === 0) return;

    const summaryByIdx = new Map<number, SigPreviewFeatureSummary>();
    (previewData?.featuresSummary || []).forEach((s) => summaryByIdx.set(s.idx, s));

    const enableStickyTooltips = fc.features.length <= 250;
    const gl = L.geoJSON(fc as any, {
      style: (feature) => {
        const idx = Number(feature?.properties?.__previewIdx ?? -1);
        const layerId = String(feature?.properties?.__layerId ?? '');
        const cadColor = typeof feature?.properties?.__cadColor === 'string' ? feature.properties.__cadColor : undefined;
        const s = computeStyleForIdx(idx, layerId, false, cadColor);
        return {
          color: s.color,
          fillColor: s.fillColor,
          weight: s.weight,
          opacity: s.opacity,
          fill: s.fill,
          fillOpacity: s.fillOpacity,
          dashArray: s.dashArray,
        };
      },
      pointToLayer: (feature, latlng) => {
        const idx = Number(feature?.properties?.__previewIdx ?? -1);
        const layerId = String(feature?.properties?.__layerId ?? '');
        const cadColor = typeof feature?.properties?.__cadColor === 'string' ? feature.properties.__cadColor : undefined;
        const s = computeStyleForIdx(idx, layerId, true, cadColor);
        const isDense = fc.features.length > 1000;
        return L.circleMarker(latlng, {
          radius: isDense ? Math.min(s.radius, 3.5) : s.radius,
          color: s.fill ? '#ffffff' : s.color,
          fillColor: s.fillColor,
          weight: isDense ? 1 : s.weight,
          opacity: s.opacity,
          fill: s.fill,
          fillOpacity: s.fillOpacity,
        });
      },
      onEachFeature: (feature, layer) => {
        const idx = Number(feature?.properties?.__previewIdx ?? -1);
        if (idx >= 0) {
          featureLayerByIdxRef.current.set(idx, layer);
        }
        // Éviter 1 000+ tooltips sticky Leaflet qui ralentissent fortement l'aperçu 2D
        if (enableStickyTooltips) {
          const info = summaryByIdx.get(idx);
          const label = info?.name || `Entité ${idx + 1}`;
          const regText = info?.regions?.length ? ` - ${info.regions.join(', ')}` : '';
          const metricText =
            info && info.areaHa > 0
              ? ` (${info.areaHa.toLocaleString('fr-FR')} ha)`
              : info && info.perimKm > 0
                ? ` (${info.perimKm.toLocaleString('fr-FR')} km)`
                : '';
          layer.bindTooltip(`${label}${regText}${metricText}`, {
            sticky: true,
            direction: 'top',
            opacity: 0.92,
          });
        }
        layer.on('click', () => {
          if (idx < 0) return;
          setSelectedIndices((prev) => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
          });
          setFocusedIdx(idx);
        });
      },
    }).addTo(map);

    geoLayerRef.current = gl;
    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
      try {
        const bounds = gl.getBounds();
        if (
          bounds.isValid() &&
          bounds.getSouth() >= -85 &&
          bounds.getNorth() <= 85 &&
          bounds.getWest() >= -180 &&
          bounds.getEast() <= 180
        ) {
          map.fitBounds(bounds, { padding: [26, 26], maxZoom: 16 });
        } else {
          map.setView([14.5, -14.45], 7);
        }
      } catch {
        // ignore
      }
    }, 80);

    return () => window.clearTimeout(timer);
  }, [previewData, deletedIndices]);

  // Mettre à jour uniquement les styles Leaflet lorsque la sélection, le focus ou la couleur changent
  useEffect(() => {
    const gl = geoLayerRef.current;
    if (!gl) return;
    const isDense = (previewData?.previewGeoJson?.features?.length || 0) > 1000;
    gl.eachLayer((layer: any) => {
      const feat = layer.feature;
      const idx = Number(feat?.properties?.__previewIdx ?? -1);
      const layerId = String(feat?.properties?.__layerId ?? '');
      const cadColor = typeof feat?.properties?.__cadColor === 'string' ? feat.properties.__cadColor : undefined;
      const isPoint = layer instanceof L.CircleMarker;
      const s = computeStyleForIdx(idx, layerId, isPoint, cadColor);
      if (isPoint) {
        layer.setRadius(isDense && focusedIdx !== idx ? Math.min(s.radius, 4) : s.radius);
        layer.setStyle({
          color: s.fill ? (focusedIdx === idx ? s.color : '#ffffff') : s.color,
          fillColor: s.fillColor,
          weight: isDense && focusedIdx !== idx ? 1 : s.weight,
          opacity: s.opacity,
          fill: s.fill,
          fillOpacity: s.fillOpacity,
        });
      } else if (typeof layer.setStyle === 'function') {
        layer.setStyle({
          color: s.color,
          fillColor: s.fillColor,
          weight: s.weight,
          opacity: s.opacity,
          fill: s.fill,
          fillOpacity: s.fillOpacity,
          dashArray: s.dashArray,
        });
      }
      if (focusedIdx === idx && typeof layer.bringToFront === 'function') {
        layer.bringToFront();
      }
    });
  }, [selectedIndices, focusedIdx, importColor, importNoFill, layerColorMap, layerNoFillMap, featureColors, featureNoFill, computeStyleForIdx]);

  const zoomToFeatureIdx = useCallback((idx: number) => {
    setFocusedIdx(idx);
    const map = mapRef.current;
    const layer = featureLayerByIdxRef.current.get(idx) as any;
    if (!map || !layer) return;
    try {
      if (typeof layer.getBounds === 'function') {
        const b = layer.getBounds();
        if (b.isValid()) map.fitBounds(b, { padding: [36, 36], maxZoom: 16 });
      } else if (typeof layer.getLatLng === 'function') {
        map.setView(layer.getLatLng(), Math.max(map.getZoom(), 14), { animate: true });
      }
    } catch {
      // ignore
    }
  }, []);

  const rawAllFeatures = previewData?.featuresSummary || [];
  const allFeatures = useMemo(
    () => (deletedIndices.size === 0 ? rawAllFeatures : rawAllFeatures.filter((f) => !deletedIndices.has(f.idx))),
    [rawAllFeatures, deletedIndices]
  );
  const previewLayers = previewData?.layers || [];
  const detectedRegions = previewData?.detectedRegions || [];
  const detectedDepartements = previewData?.detectedDepartements || [];
  const isLegacyPreviewResponse =
    Boolean(previewData) &&
    !previewData?.meta?.needsColumnMapping &&
    (previewData?.meta?.featureCount || 0) > 0 &&
    rawAllFeatures.length === 0;

  // Propriétés brutes par idx (pour la vue Table attributaire complète)
  const rawPropsByIdx = useMemo(() => {
    const map = new Map<number, Record<string, any>>();
    const feats = previewData?.previewGeoJson?.features || [];
    for (const f of feats) {
      const idx = Number((f?.properties as any)?.__previewIdx ?? -1);
      if (idx >= 0) map.set(idx, (f?.properties || {}) as Record<string, any>);
    }
    return map;
  }, [previewData?.previewGeoJson]);

  // Liste dynamique des colonnes actives en mode Table attributaire
  const editableColumns = useMemo(() => {
    const baseCols =
      (previewData?.attributeColumns || []).length > 0
        ? previewData!.attributeColumns
        : (() => {
            const s = new Set<string>();
            rawPropsByIdx.forEach((p) => {
              Object.keys(p).forEach((k) => {
                if (k && !k.startsWith('__')) s.add(k);
              });
            });
            return Array.from(s);
          })();

    const cols: Array<{ origKey: string; label: string; kind: 'source' | 'added' | 'calc' }> = [];
    const usedLabels = new Set<string>();

    for (const orig of baseCols) {
      const finalLabel = renamedColumns[orig] || orig;
      if (excludedColumns.has(orig) || excludedColumns.has(finalLabel)) continue;
      if (usedLabels.has(finalLabel)) continue;
      usedLabels.add(finalLabel);
      cols.push({ origKey: orig, label: finalLabel, kind: 'source' });
    }
    for (const added of addedColumns) {
      if (excludedColumns.has(added) || usedLabels.has(added)) continue;
      usedLabels.add(added);
      cols.push({ origKey: added, label: added, kind: 'added' });
    }
    if (includeMetrics) {
      for (const mk of ['surface_ha', 'perimetre_km']) {
        if (!excludedColumns.has(mk) && !usedLabels.has(mk)) {
          usedLabels.add(mk);
          cols.push({ origKey: mk, label: mk, kind: 'calc' });
        }
      }
    }
    if (includeCoords) {
      for (const ck of ['utm_x', 'utm_y', 'longitude', 'latitude']) {
        if (!excludedColumns.has(ck) && !usedLabels.has(ck)) {
          usedLabels.add(ck);
          cols.push({ origKey: ck, label: ck, kind: 'calc' });
        }
      }
    }
    return cols;
  }, [previewData?.attributeColumns, rawPropsByIdx, renamedColumns, excludedColumns, addedColumns, includeMetrics, includeCoords]);

  const getCellDisplayValue = useCallback(
    (item: SigPreviewFeatureSummary, col: { origKey: string; label: string; kind: 'source' | 'added' | 'calc' }): string => {
      const overrides = editedCells[item.idx];
      if (overrides && col.label in overrides) return overrides[col.label];
      if (col.label === 'nom' && renamedFeatures[item.idx] !== undefined) {
        return renamedFeatures[item.idx];
      }
      if (col.kind === 'calc') {
        if (col.origKey === 'surface_ha') return String(item.areaHa);
        if (col.origKey === 'perimetre_km') return String(item.perimKm);
        if (col.origKey === 'utm_x') return item.utmX !== null && item.utmX !== undefined ? String(item.utmX) : '';
        if (col.origKey === 'utm_y') return item.utmY !== null && item.utmY !== undefined ? String(item.utmY) : '';
        if (col.origKey === 'longitude') return item.centroidLon !== null && item.centroidLon !== undefined ? String(item.centroidLon) : '';
        if (col.origKey === 'latitude') return item.centroidLat !== null && item.centroidLat !== undefined ? String(item.centroidLat) : '';
      }
      const raw = rawPropsByIdx.get(item.idx);
      const val = raw ? raw[col.origKey] : '';
      return val === null || val === undefined ? '' : String(val);
    },
    [editedCells, renamedFeatures, rawPropsByIdx]
  );

  // Filtrage recherche intuitive (sans accent, multi-mots, classement par pertinence) + région
  const filteredFeatures = useMemo(() => {
    const qNorm = normalizeSearchText(deferredSearch);
    const tokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
    const scored: Array<{ item: SigPreviewFeatureSummary; score: number }> = [];

    for (const f of allFeatures) {
      if (regionFilter !== 'ALL') {
        if (regionFilter === '__NONE__' && f.regions.length > 0) continue;
        if (regionFilter !== '__NONE__' && !f.regions.includes(regionFilter)) continue;
      }
      if (tokens.length === 0) {
        scored.push({ item: f, score: 0 });
        continue;
      }

      const nameNorm = normalizeSearchText(renamedFeatures[f.idx] ?? f.name);
      const raw = rawPropsByIdx.get(f.idx) || {};
      const edited = editedCells[f.idx] || {};
      const attrValuesNorm: string[] = [];
      for (const [k, v] of Object.entries(raw)) {
        if (!k.startsWith('__') && v !== null && v !== undefined && String(v).trim() !== '') {
          attrValuesNorm.push(normalizeSearchText(String(v)));
        }
      }
      for (const v of Object.values(edited)) {
        if (v && v.trim() !== '') attrValuesNorm.push(normalizeSearchText(v));
      }
      const depsNorm = f.departements.map(normalizeSearchText);
      const regsNorm = f.regions.map(normalizeSearchText);
      const layerNorm = normalizeSearchText(f.layerName);
      const geomNorm = normalizeSearchText(f.geomType);

      const fullHaystack = [nameNorm, ...attrValuesNorm, ...depsNorm, ...regsNorm, layerNorm, geomNorm].join(' ');
      if (!tokens.every((t) => fullHaystack.includes(t))) continue;

      let score = 1;
      if (nameNorm.startsWith(qNorm)) {
        score = 5;
      } else if (nameNorm.split(/[\s\-_/]+/).some((w) => w.startsWith(qNorm))) {
        score = 4;
      } else if (tokens.every((t) => nameNorm.includes(t))) {
        score = 3;
      } else if (tokens.every((t) => attrValuesNorm.some((a) => a.includes(t)) || depsNorm.some((d) => d.includes(t)))) {
        score = 2;
      }
      scored.push({ item: f, score });
    }

    if (tokens.length > 0) {
      scored.sort((a, b) => b.score - a.score || a.item.idx - b.item.idx);
    }
    return scored.map((s) => s.item);
  }, [allFeatures, deferredSearch, regionFilter, renamedFeatures, rawPropsByIdx, editedCells]);

  // Virtualisation légère native (Rule #11)
  const virtualTable = useVirtualTableWindow(filteredFeatures, {
    rowHeight: 38,
    viewportHeight: 260,
    overscan: 8,
    threshold: 50,
    resetKey: `${deferredSearch}|${regionFilter}|${allFeatures.length}|${tableEditMode ? 'edit' : 'view'}`,
  });

  // Métriques et localités cumulées dynamiques calculées uniquement sur les entités cochées
  const checkedMetrics = useMemo(() => {
    let count = 0;
    let areaHa = 0;
    let perimKm = 0;
    const activeLayerIds = new Set<string>();
    const activeRegions = new Set<string>();
    const activeDepartements = new Set<string>();
    for (const f of allFeatures) {
      if (!selectedIndices.has(f.idx)) continue;
      count += 1;
      areaHa += f.areaHa;
      perimKm += f.perimKm;
      activeLayerIds.add(f.layerId);
      f.regions.forEach((r) => activeRegions.add(r));
      f.departements.forEach((d) => activeDepartements.add(d));
    }
    return {
      count,
      layerCount: activeLayerIds.size,
      activeLayerIds: Array.from(activeLayerIds),
      areaHa: Number(areaHa.toFixed(2)),
      areaKm2: Number((areaHa / 100).toFixed(2)),
      perimKm: Number(perimKm.toFixed(2)),
      regions: Array.from(activeRegions).sort(),
      departements: Array.from(activeDepartements).sort(),
    };
  }, [allFeatures, selectedIndices]);

  const allFilteredChecked =
    filteredFeatures.length > 0 && filteredFeatures.every((f) => selectedIndices.has(f.idx));
  const someFilteredChecked =
    filteredFeatures.some((f) => selectedIndices.has(f.idx)) && !allFilteredChecked;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someFilteredChecked;
    }
  }, [someFilteredChecked]);

  const toggleLayerSelection = (layerId: string) => {
    const layerFeatIds = allFeatures.filter((f) => f.layerId === layerId).map((f) => f.idx);
    const allChecked = layerFeatIds.length > 0 && layerFeatIds.every((id) => selectedIndices.has(id));
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (allChecked) layerFeatIds.forEach((id) => next.delete(id));
      else layerFeatIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const toggleFeatureSelection = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  // Tout sélectionner / Tout désélectionner d'un coup
  const selectAllFiltered = () => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      filteredFeatures.forEach((f) => next.add(f.idx));
      return next;
    });
  };

  const deselectAllNow = () => {
    if (deferredSearch.trim() === '' && regionFilter === 'ALL') {
      setSelectedIndices(new Set());
      return;
    }
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      filteredFeatures.forEach((f) => next.delete(f.idx));
      return next;
    });
  };

  // Supprimer les lignes cochées de l'aperçu et de l'importation (réversible)
  const handleDeleteSelectedRows = () => {
    const toRemove = Array.from(selectedIndices).filter((idx) => !deletedIndices.has(idx));
    if (toRemove.length === 0) return;
    setDeletedIndices((prev) => {
      const next = new Set(prev);
      toRemove.forEach((idx) => next.add(idx));
      return next;
    });
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      toRemove.forEach((idx) => next.delete(idx));
      return next;
    });
    if (focusedIdx !== null && toRemove.includes(focusedIdx)) {
      setFocusedIdx(null);
    }
  };

  const handleRestoreDeletedRows = () => {
    if (deletedIndices.size === 0) return;
    const restored = Array.from(deletedIndices);
    setDeletedIndices(new Set());
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      restored.forEach((idx) => next.add(idx));
      return next;
    });
  };

  const commitInlineName = () => {
    if (inlineNameIdx === null) return;
    const cleaned = inlineNameDraft.trim();
    if (cleaned) {
      setRenamedFeatures((prev) => ({ ...prev, [inlineNameIdx]: cleaned }));
      setEditedCells((prev) => ({
        ...prev,
        [inlineNameIdx]: { ...(prev[inlineNameIdx] || {}), nom: cleaned },
      }));
    }
    setInlineNameIdx(null);
    setInlineNameDraft('');
  };

  const updateCellValue = (idx: number, colLabel: string, value: string) => {
    setEditedCells((prev) => ({
      ...prev,
      [idx]: { ...(prev[idx] || {}), [colLabel]: value },
    }));
    if (colLabel === 'nom') {
      setRenamedFeatures((prev) => ({ ...prev, [idx]: value }));
    }
  };

  const handleDeleteColumn = (origKey: string, currentLabel: string) => {
    setExcludedColumns((prev) => {
      const next = new Set(prev);
      next.add(origKey);
      next.add(currentLabel);
      return next;
    });
  };

  const handleConfirmAddColumn = () => {
    const colName = (addingColDraft || '').trim();
    if (!colName) {
      setAddingColDraft(null);
      return;
    }
    setExcludedColumns((prev) => {
      const next = new Set(prev);
      next.delete(colName);
      return next;
    });
    setAddedColumns((prev) => (prev.includes(colName) ? prev : [...prev, colName]));
    setAddingColDraft(null);
  };

  const handleConfirmRenameColumn = () => {
    if (!renamingColState) return;
    const nextName = renamingColState.draft.trim();
    if (!nextName || nextName === renamingColState.currentLabel) {
      setRenamingColState(null);
      return;
    }
    const { origKey, currentLabel } = renamingColState;
    setRenamedColumns((prev) => ({ ...prev, [origKey]: nextName }));
    if (addedColumns.includes(currentLabel)) {
      setAddedColumns((prev) => prev.map((c) => (c === currentLabel ? nextName : c)));
    }
    // Migrer d'éventuelles cellules déjà éditées sous l'ancien nom de colonne
    setEditedCells((prev) => {
      const next: Record<number, Record<string, string>> = {};
      for (const [k, rowObj] of Object.entries(prev)) {
        const cloned = { ...rowObj };
        if (currentLabel in cloned) {
          cloned[nextName] = cloned[currentLabel];
          delete cloned[currentLabel];
        }
        next[Number(k)] = cloned;
      }
      return next;
    });
    setRenamingColState(null);
  };

  const handleConfirmImport = async () => {
    if (pendingFiles.length === 0) return;
    if (!isLegacyPreviewResponse && checkedMetrics.count === 0) return;
    setUploading(true);
    try {
      const isFiltered =
        !isLegacyPreviewResponse && (checkedMetrics.count < rawAllFeatures.length || deletedIndices.size > 0);
      const overridesRecord: Record<string, string> = {};
      for (const [k, v] of Object.entries(renamedFeatures)) {
        if (v && v.trim()) overridesRecord[k] = v.trim();
      }
      const editedByIdxPayload: Record<string, Record<string, string>> = {};
      for (const [k, rowObj] of Object.entries(editedCells)) {
        if (Object.keys(rowObj).length > 0) editedByIdxPayload[k] = rowObj;
      }

      const layerColorsPayload: Record<string, string> = {};
      const layerFillOpacitiesPayload: Record<string, number> = {};
      for (const l of previewLayers) {
        const c = layerColorMap.get(l.layerId) || importColor;
        const noFill = layerNoFillMap.get(l.layerId) ?? importNoFill;
        layerColorsPayload[l.layerId] = c;
        layerFillOpacitiesPayload[l.layerId] = noFill ? 0 : 0.32;
      }

      const featureColorsPayload: Record<string, string> = {};
      for (const [k, c] of Object.entries(featureColors)) {
        if (/^#[0-9a-fA-F]{6}$/.test(c)) featureColorsPayload[k] = c;
      }
      const featureFillOpacitiesPayload: Record<string, number> = {};
      for (const [k, nf] of Object.entries(featureNoFill)) {
        featureFillOpacitiesPayload[k] = nf ? 0 : 0.32;
      }

      const fd = buildFormData(pendingFiles, {
        crs: importCrs,
        customName: !splitPerFeature && previewLayers.length <= 1 ? importCustomName : undefined,
        color: importColor,
        fillOpacity: importNoFill ? 0 : 0.32,
        layerColors: layerColorsPayload,
        layerFillOpacities: layerFillOpacitiesPayload,
        featureColors: featureColorsPayload,
        featureFillOpacities: featureFillOpacitiesPayload,
        xColumn: importXCol || undefined,
        yColumn: importYCol || undefined,
        swapAxes: importSwapAxes,
        geometryMode: importGeomMode,
        groupByColumn: importGroupByCol || undefined,
        selectedLayerIds: previewLayers.length > 1 ? checkedMetrics.activeLayerIds : undefined,
        selectedFeatureIndices: isFiltered ? Array.from(selectedIndices).sort((a, b) => a - b) : undefined,
        excludedColumns: Array.from(excludedColumns),
        addedColumns,
        renamedColumns,
        featureNameOverrides: overridesRecord,
        editedPropertiesByIdx: editedByIdxPayload,
        includeMetrics,
        includeCoords,
        splitPerFeature,
        cadGeoref,
      });

      const res = await fetch(resolveApiUrl('/api/sig-workbench/import'), {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = json?.message || 'Import SIG échoué.';
        setPreviewError(msg);
        toast({ title: 'Import SIG échoué', description: msg, variant: 'destructive' });
        return;
      }

      const rawLayers: SigWorkLayer[] = Array.isArray(json?.layers)
        ? json.layers
        : json?.layer
          ? [json.layer]
          : [];
      const createdLayers = rawLayers.map((l) => ({
        ...l,
        name: repairMojibakeText(l.name),
      }));

      onImported(createdLayers, json?.meta);
      resetAll();
      onOpenChange(false);

      if (createdLayers.length === 1) {
        const c = createdLayers[0];
        toast({
          title: json?.meta?.outsideSenegal ? 'Couche importée (hors emprise Sénégal)' : 'Couche importée',
          description: `${c.name} (${c.surfaceHa.toLocaleString('fr-FR')} ha - ${c.perimeterKm.toLocaleString('fr-FR')} km)`,
        });
      } else {
        toast({
          title: `${createdLayers.length} couches importées`,
          description: `${checkedMetrics.count} entité(s) ajoutée(s) à votre espace de travail SIG.`,
        });
      }
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? "Délai dépassé lors de l'importation SIG. Réessayez avec moins de couches simultanées."
          : err?.message || "Connexion interrompue lors de l'importation SIG. Réessayez.";
      setPreviewError(msg);
      toast({ title: 'Import SIG interrompu', description: msg, variant: 'destructive' });
    } finally {
      setUploading(false);
    }
  };

  const hasTabularColumns =
    Array.isArray(previewData?.meta?.csvColumns) &&
    previewData!.meta.csvColumns!.length > 0 &&
    !previewData?.meta?.csvWktColumn;

  const isMultiLayer = previewLayers.length > 1;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && uploading) return;
        if (!nextOpen) {
          setFullscreen(false);
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        onInteractOutside={(e) => e.preventDefault()}
        className={`p-0 gap-0 overflow-hidden flex flex-col border border-slate-300 bg-white shadow-2xl [&>button]:hidden ${
          fullscreen
            ? 'w-screen max-w-none h-[100dvh] max-h-[100dvh] rounded-none border-0'
            : 'w-[calc(100vw-1rem)] max-w-[1360px] h-[calc(100dvh-1.5rem)] max-h-[860px] rounded-2xl'
        }`}
      >
        <DialogDescription className="sr-only">
          Prévisualisation cartographique 2D, table attributaire éditable, détection administrative PostGIS et filtrage avant importation.
        </DialogDescription>

        {/* En-tête blanc épuré fidèle au modèle */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-2.5 bg-white border-b border-slate-200 select-none">
          <div className="flex items-center gap-2.5 min-w-0">
            <MapIcon className="w-4 h-4 text-[#0b5d3f] shrink-0" />
            <DialogTitle className="text-[14px] font-bold text-slate-900 truncate">
              Importer et prévisualiser une couche SIG (2D)
            </DialogTitle>
            {previewData?.meta?.format && (
              <Badge
                variant="outline"
                className="bg-emerald-50 border-emerald-200 text-[#0b5d3f] text-[10.5px] font-bold px-2 py-0.5 rounded-md shrink-0"
              >
                {previewData.meta.format}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}
              className="h-7 w-7 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center transition-colors shadow-2xs"
            >
              {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => onOpenChange(false)}
              title="Fermer"
              aria-label="Fermer"
              className="h-7 w-7 rounded-md border border-red-700 bg-red-600 hover:bg-red-700 text-white flex items-center justify-center disabled:opacity-40 shadow-xs transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Corps principal 2 colonnes (Carte plein bord à gauche + panneaux repliables style Composeur à droite) */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 overflow-hidden bg-white">
          {/* COLONNE GAUCHE : Barre fond + Carte Leaflet plein cadre sans marge grise */}
          <div className="relative flex flex-col min-w-0 min-h-[250px] lg:min-h-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white">
            {/* Barre d'outils carte blanche (Fonds de carte + Échelle dynamique + Centrer tout) */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="font-medium text-slate-500 whitespace-nowrap">Fond :</span>
                <button
                  type="button"
                  onClick={() => setBasemap('none')}
                  title="Fond blanc sans carte de base"
                  className={`h-7 px-2 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    basemap === 'none'
                      ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Aucun
                </button>
                <button
                  type="button"
                  onClick={() => setBasemap('hybrid')}
                  className={`h-7 px-2 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    basemap === 'hybrid'
                      ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Satellite Hybride
                </button>
                <button
                  type="button"
                  onClick={() => setBasemap('osm')}
                  className={`h-7 px-2 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    basemap === 'osm'
                      ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  OpenStreetMap
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Échelle dynamique (barre graphique + ratio 1 : X) */}
                <div
                  className="h-7 px-2 rounded-lg border border-slate-200 bg-slate-50/90 inline-flex items-center gap-2 text-[10.5px] text-slate-700 shrink-0"
                  title="Échelle cartographique dynamique (se met à jour au zoom)"
                >
                  <span className="inline-flex flex-col items-center justify-center leading-none">
                    <span className="text-[9.5px] font-bold text-slate-700 tabular-nums mb-0.5">{mapScale.label}</span>
                    <span
                      className="block h-[4px] border-x-[1.5px] border-b-[1.5px] border-slate-700"
                      style={{ width: `${mapScale.barPx}px` }}
                    />
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-slate-600 tabular-nums whitespace-nowrap border-l border-slate-200 pl-2">
                    1 : {mapScale.denominator.toLocaleString('fr-FR')}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!previewData || allFeatures.length === 0}
                  onClick={fitMapToPreview}
                  className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 transition-colors"
                >
                  <Focus className="w-3.5 h-3.5 text-slate-500" />
                  Centrer tout
                </button>
              </div>
            </div>

            {/* Conteneur Leaflet plein bord (fond blanc net si basemap === 'none') */}
            <div className={`relative flex-1 min-h-[220px] ${basemap === 'none' ? 'bg-white' : 'bg-slate-100'}`}>
              <div
                ref={mapContainerRef}
                className="w-full h-full z-0"
                style={{ backgroundColor: basemap === 'none' ? '#ffffff' : undefined }}
              />

              {!previewData && !previewing && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                  <div className="rounded-xl bg-white/94 backdrop-blur-xs border border-slate-200 shadow-lg px-4 py-3 text-center max-w-xs">
                    <MapPin className="w-6 h-6 text-[#0b5d3f] mx-auto mb-1" />
                    <div className="text-xs font-bold text-slate-900">Aperçu cartographique 2D</div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Sélectionnez ou déposez un fichier SIG à droite pour visualiser, éditer et filtrer ses entités avant importation.
                    </p>
                  </div>
                </div>
              )}

              {previewing && (
                <div className="absolute inset-0 z-20 bg-slate-900/20 backdrop-blur-[1px] flex items-center justify-center">
                  <div className="rounded-xl bg-white border border-slate-200 shadow-lg px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0b5d3f]" />
                    Analyse PostGIS et projection en cours...
                  </div>
                </div>
              )}

              {/* Bandeau d'aide discret en bas de carte */}
              {cadPickOnMap ? (
                <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-10 flex items-center justify-between gap-2">
                  <div className="rounded-lg bg-[#0b5d3f] text-white px-3 py-1.5 text-[11px] font-semibold shadow-md">
                    Cliquez sur le Sénégal à l&apos;emplacement cible pour ancrer le plan DWG/DXF
                  </div>
                </div>
              ) : previewData && allFeatures.length > 0 && (
                <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-end justify-between gap-2">
                  <div className="rounded-lg bg-slate-900/82 text-white px-3 py-1.5 text-[11px] shadow-md">
                    Cliquez sur une entité sur la carte pour la cocher ou la décocher
                  </div>
                  {(previewData.meta.outsideSenegal || previewData.meta.missingPrj) && (
                    <div className="rounded-lg bg-amber-100/95 border border-amber-400 text-amber-950 px-2.5 py-1 text-[10.5px] font-semibold shadow flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>
                        {previewData.meta.outsideSenegal
                          ? `${previewData.meta.outOfBoundsCount} entité(s) hors Sénégal`
                          : 'Fichier .prj absent (SCR estimé)'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* COLONNE DROITE : sections repliables façon Composeur de carte + Tableau éditable avec volets figés */}
          <div className="flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#f0f0f0] p-3 gap-2.5">
            {/* Section 1 (repliable) : Fichier, SCR et Nom/Couleur */}
            <div className="shrink-0 rounded-lg border border-slate-300/90 bg-white shadow-2xs overflow-hidden">
              <button
                type="button"
                onClick={() => setFileSectionOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-3 py-1.5 bg-[#f4f6f8] hover:bg-slate-100 border-b border-slate-200/80 text-left transition-colors"
              >
                <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-800 min-w-0 truncate">
                  {fileSectionOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  )}
                  <span className="truncate">
                    Fichier et projection{pendingFiles.length > 0 ? ` - ${pendingFiles[0].name}` : ''}
                  </span>
                </span>
                {previewData?.meta?.appliedCrs && (
                  <div className="flex items-center gap-1 shrink-0">
                    {previewData.meta.detectedCoordFormat && (
                      <span className="text-[10px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 whitespace-nowrap">
                        {previewData.meta.detectedCoordFormat === 'UTM28N'
                          ? 'UTM 28N'
                          : previewData.meta.detectedCoordFormat === 'UTM29N'
                            ? 'UTM 29N'
                            : previewData.meta.detectedCoordFormat}
                      </span>
                    )}
                    <span className="text-[10px] font-semibold text-[#0b5d3f] bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 whitespace-nowrap">
                      {previewData.meta.appliedCrs}
                    </span>
                  </div>
                )}
              </button>

              {fileSectionOpen && (
                <div className="p-3 space-y-2.5">
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDraggingOver(true);
                    }}
                    onDragLeave={() => setDraggingOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDraggingOver(false);
                      const dropped = Array.from(e.dataTransfer.files || []);
                      if (dropped.length > 0) handleSelectFiles(dropped);
                    }}
                    className={`flex items-center justify-between gap-2.5 rounded-lg border border-dashed px-3 py-2 cursor-pointer transition-colors ${
                      draggingOver
                        ? 'border-[#0b5d3f] bg-emerald-50'
                        : 'border-slate-300 bg-slate-50/70 hover:bg-emerald-50/40 hover:border-emerald-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-emerald-100/80 text-[#0b5d3f] flex items-center justify-center shrink-0">
                        {pendingFiles.length > 0 ? <FileText className="w-4 h-4" /> : <FileUp className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {pendingFiles.length > 0
                            ? pendingFiles.map((f) => f.name).join(', ')
                            : 'Déposer ou choisir un fichier SIG'}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          .zip (SHP/GDB/MapInfo), .gpkg, .fgb, .geojson, .topojson, .kml, .csv, .xlsx, .dxf, .dwg
                        </div>
                      </div>
                    </div>
                    <span className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center whitespace-nowrap shrink-0">
                      {pendingFiles.length > 0 ? 'Changer' : 'Parcourir'}
                    </span>
                    <input
                      type="file"
                      multiple
                      accept={ACCEPTED_EXTENSIONS}
                      className="hidden"
                      onChange={(e) => {
                        const arr = Array.from(e.target.files || []);
                        e.target.value = '';
                        if (arr.length > 0) handleSelectFiles(arr);
                      }}
                    />
                  </label>

                  {previewError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-900 font-medium">
                      {previewError}
                    </div>
                  )}

                  {pendingFiles.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1 min-w-0">
                        <Label className="text-[11px] font-medium text-slate-600">Système de coordonnées (SCR)</Label>
                        <select
                          value={importCrs}
                          onChange={(e) => {
                            const next = e.target.value as SigCrsChoiceUi;
                            setImportCrs(next);
                            void runPreview(pendingFiles, {
                              crs: next,
                              xColumn: importXCol || undefined,
                              yColumn: importYCol || undefined,
                              swapAxes: importSwapAxes,
                              geometryMode: importGeomMode,
                              groupByColumn: importGroupByCol || undefined,
                              preserveName: true,
                            });
                          }}
                          className="w-full h-8 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-[#0b5d3f]"
                        >
                          <option value="auto">
                            {previewData?.meta?.appliedCrs
                              ? `Détection automatique (${previewData.meta.appliedCrs})`
                              : 'Détection automatique'}
                          </option>
                          <option value="EPSG:4326">WGS 84 / DD (EPSG:4326)</option>
                          <option value="EPSG:32628">WGS 84 / UTM Zone 28N (EPSG:32628)</option>
                          <option value="EPSG:32629">WGS 84 / UTM Zone 29N (EPSG:32629)</option>
                          <option value="EPSG:3857">Web Mercator (EPSG:3857)</option>
                        </select>
                      </div>

                      <div className="space-y-1 min-w-0">
                        <Label className="text-[11px] font-medium text-slate-600">
                          {isMultiLayer ? 'Couches multiples' : "Nom et couleur d'affichage"}
                        </Label>
                        {isMultiLayer ? (
                          <div className="h-8 rounded-md border border-slate-200 bg-slate-50 px-2.5 flex items-center text-[11px] text-slate-600">
                            Chaque couche garde son nom propre
                          </div>
                        ) : (() => {
                          const isSubsetSelected =
                            allFeatures.length > 1 && selectedIndices.size > 0 && selectedIndices.size < allFeatures.length;
                          const firstSelectedIdx = isSubsetSelected ? Array.from(selectedIndices)[0] : null;
                          const activeSwatchColor =
                            isSubsetSelected && firstSelectedIdx !== null && featureColors[firstSelectedIdx]
                              ? featureColors[firstSelectedIdx]
                              : importColor;
                          const activeSwatchNoFill =
                            isSubsetSelected && firstSelectedIdx !== null && firstSelectedIdx in featureNoFill
                              ? Boolean(featureNoFill[firstSelectedIdx])
                              : importNoFill;

                          return (
                            <div className="flex items-center h-8 rounded-md border border-slate-300 bg-white px-2 gap-1.5 focus-within:border-[#0b5d3f]">
                              <label
                                className="relative flex items-center justify-center cursor-pointer shrink-0"
                                title={
                                  isSubsetSelected
                                    ? `Changer la couleur des ${selectedIndices.size} entité(s) cochée(s)`
                                    : 'Choisir la couleur de la couche'
                                }
                              >
                                <span
                                  className="w-4 h-4 rounded block"
                                  style={{
                                    backgroundColor: activeSwatchNoFill ? 'transparent' : activeSwatchColor,
                                    border: activeSwatchNoFill ? `2px solid ${activeSwatchColor}` : '1px solid rgba(0,0,0,0.18)',
                                  }}
                                />
                                <input
                                  type="color"
                                  value={activeSwatchColor}
                                  onChange={(e) => {
                                    const nextColor = e.target.value;
                                    if (isSubsetSelected) {
                                      setFeatureColors((prev) => {
                                        const next = { ...prev };
                                        selectedIndices.forEach((idx) => {
                                          next[idx] = nextColor;
                                        });
                                        return next;
                                      });
                                    } else {
                                      setImportColor(nextColor);
                                      setFeatureColors({});
                                      if (previewLayers[0]) {
                                        setLayerColors((prev) => ({ ...prev, [previewLayers[0].layerId]: nextColor }));
                                      }
                                    }
                                  }}
                                  className="sr-only"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextNoFill = !activeSwatchNoFill;
                                  if (isSubsetSelected) {
                                    setFeatureNoFill((prev) => {
                                      const next = { ...prev };
                                      selectedIndices.forEach((idx) => {
                                        next[idx] = nextNoFill;
                                      });
                                      return next;
                                    });
                                  } else {
                                    setImportNoFill(nextNoFill);
                                    setFeatureNoFill({});
                                    if (previewLayers[0]) {
                                      setLayerNoFill((prev) => ({ ...prev, [previewLayers[0].layerId]: nextNoFill }));
                                    }
                                  }
                                }}
                                title={
                                  isSubsetSelected
                                    ? `Basculer sans remplissage sur les ${selectedIndices.size} entité(s) cochée(s)`
                                    : activeSwatchNoFill
                                      ? 'Sans remplissage actif (contour seul) - cliquer pour remplir'
                                      : 'Aucune couleur de remplissage (contour seul)'
                                }
                                className={`h-5 px-1.5 rounded border text-[10px] font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors ${
                                  activeSwatchNoFill
                                    ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                <span className="relative w-2.5 h-2.5 rounded-[2px] border border-slate-400 bg-white overflow-hidden block shrink-0">
                                  <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-red-500 to-transparent opacity-80" style={{ transform: 'rotate(-45deg) scaleY(0.18)' }} />
                                </span>
                                <span>{activeSwatchNoFill ? 'Contour seul' : 'Vide'}</span>
                              </button>
                              {isSubsetSelected && (
                                <span
                                  className="rounded bg-amber-100 border border-amber-300 px-1 text-[9.5px] font-bold text-amber-900 whitespace-nowrap shrink-0"
                                  title="La couleur et le bouton Vide s'appliquent uniquement aux entités cochées"
                                >
                                  {selectedIndices.size} sél.
                                </span>
                              )}
                              <input
                                type="text"
                                value={importCustomName}
                                onChange={(e) => setImportCustomName(e.target.value)}
                                placeholder="Nom de la couche"
                                className="w-full h-full bg-transparent text-xs font-medium text-slate-900 focus:outline-none min-w-0"
                              />
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}

                  {/* Réglages spécifiques CSV / Excel / JSON tabulaire */}
                  {pendingFiles.length > 0 && hasTabularColumns && (
                    <div className="rounded-md border border-slate-200 bg-slate-50/80 p-2 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-700">
                          Réglages tabulaires (CSV / Excel / JSON)
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const nextSwap = !importSwapAxes;
                            setImportSwapAxes(nextSwap);
                            void runPreview(pendingFiles, {
                              crs: importCrs,
                              xColumn: importXCol || undefined,
                              yColumn: importYCol || undefined,
                              swapAxes: nextSwap,
                              geometryMode: importGeomMode,
                              groupByColumn: importGroupByCol || undefined,
                              preserveName: true,
                            });
                          }}
                          className={`h-6 px-2 text-[10.5px] gap-1 whitespace-nowrap ${
                            importSwapAxes
                              ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f] font-semibold'
                              : 'bg-white text-slate-700'
                          }`}
                        >
                          <ArrowLeftRight className="w-3 h-3 shrink-0" />
                          Inverser X / Y
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-slate-500">Champ X (Est / Lon)</Label>
                          <select
                            value={importXCol}
                            onChange={(e) => {
                              const nextX = e.target.value;
                              setImportXCol(nextX);
                              void runPreview(pendingFiles, {
                                crs: importCrs,
                                xColumn: nextX || undefined,
                                yColumn: importYCol || undefined,
                                swapAxes: importSwapAxes,
                                geometryMode: importGeomMode,
                                groupByColumn: importGroupByCol || undefined,
                                preserveName: true,
                              });
                            }}
                            className="w-full h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px]"
                          >
                            <option value="">Auto...</option>
                            {(previewData?.meta.csvColumns || []).map((col) => (
                              <option key={col} value={col}>
                                {col}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-slate-500">Champ Y (Nord / Lat)</Label>
                          <select
                            value={importYCol}
                            onChange={(e) => {
                              const nextY = e.target.value;
                              setImportYCol(nextY);
                              void runPreview(pendingFiles, {
                                crs: importCrs,
                                xColumn: importXCol || undefined,
                                yColumn: nextY || undefined,
                                swapAxes: importSwapAxes,
                                geometryMode: importGeomMode,
                                groupByColumn: importGroupByCol || undefined,
                                preserveName: true,
                              });
                            }}
                            className="w-full h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px]"
                          >
                            <option value="">Auto...</option>
                            {(previewData?.meta.csvColumns || []).map((col) => (
                              <option key={col} value={col}>
                                {col}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-0.5 col-span-2 sm:col-span-1">
                          <Label className="text-[10px] text-slate-500">Mode géométrique</Label>
                          <select
                            value={importGeomMode}
                            onChange={(e) => {
                              const nextMode = e.target.value as 'points' | 'line' | 'polygon';
                              setImportGeomMode(nextMode);
                              void runPreview(pendingFiles, {
                                crs: importCrs,
                                xColumn: importXCol || undefined,
                                yColumn: importYCol || undefined,
                                swapAxes: importSwapAxes,
                                geometryMode: nextMode,
                                groupByColumn: nextMode === 'points' ? undefined : importGroupByCol || undefined,
                                preserveName: true,
                              });
                            }}
                            className="w-full h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px]"
                          >
                            <option value="points">Points isolés</option>
                            <option value="line">Ligne ordonnée</option>
                            <option value="polygon">Polygone fermé</option>
                          </select>
                        </div>
                      </div>
                      {importGeomMode !== 'points' && (
                        <div className="flex items-center gap-2">
                          <Label className="text-[10px] text-slate-500 whitespace-nowrap">Regrouper par :</Label>
                          <select
                            value={importGroupByCol}
                            onChange={(e) => {
                              const nextGrp = e.target.value;
                              setImportGroupByCol(nextGrp);
                              void runPreview(pendingFiles, {
                                crs: importCrs,
                                xColumn: importXCol || undefined,
                                yColumn: importYCol || undefined,
                                swapAxes: importSwapAxes,
                                geometryMode: importGeomMode,
                                groupByColumn: nextGrp || undefined,
                                preserveName: true,
                              });
                            }}
                            className="flex-1 h-7 rounded border border-slate-300 bg-white px-1.5 text-[11px]"
                          >
                            <option value="">Aucun (une seule forme)</option>
                            {(previewData?.meta.csvColumns || []).map((col) => (
                              <option key={col} value={col}>
                                {col}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 2 (repliable) : Synthèse KPI centrée + Localités dynamiques selon la sélection */}
            {previewData && (
              <div className="shrink-0 rounded-lg border border-slate-300/90 bg-white shadow-2xs overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSummarySectionOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 bg-[#f4f6f8] hover:bg-slate-100 border-b border-slate-200/80 text-left transition-colors"
                >
                  <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-800">
                    {summarySectionOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    Synthèse spatiale
                  </span>
                  <span className="text-[10.5px] font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                    {isLegacyPreviewResponse
                      ? `${previewData.meta.featureCount} ent.`
                      : `${checkedMetrics.count}/${allFeatures.length} ent.`}
                    {checkedMetrics.areaHa > 0 ? ` - ${checkedMetrics.areaHa.toLocaleString('fr-FR')} ha` : ''}
                  </span>
                </button>

                {summarySectionOpen && (
                  <div className="p-3 space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 flex flex-col items-center justify-center text-center">
                        <div className="text-[10.5px] font-medium text-slate-500">Entités</div>
                        <div className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                          {isLegacyPreviewResponse
                            ? previewData.meta.featureCount
                            : `${checkedMetrics.count} / ${allFeatures.length}`}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 flex flex-col items-center justify-center text-center min-w-0">
                        <div className="text-[10.5px] font-medium text-slate-500">Surface</div>
                        <div
                          className="text-sm font-bold text-slate-900 tabular-nums mt-0.5 truncate max-w-full"
                          title={`${checkedMetrics.areaHa.toLocaleString('fr-FR')} ha (${checkedMetrics.areaKm2.toLocaleString('fr-FR')} km²)`}
                        >
                          {checkedMetrics.areaHa > 0 ? `${checkedMetrics.areaHa.toLocaleString('fr-FR')} ha` : '-'}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 flex flex-col items-center justify-center text-center min-w-0">
                        <div className="text-[10.5px] font-medium text-slate-500">Périmètre</div>
                        <div className="text-sm font-bold text-slate-900 tabular-nums mt-0.5 truncate max-w-full">
                          {checkedMetrics.perimKm > 0 ? `${checkedMetrics.perimKm.toLocaleString('fr-FR')} km` : '-'}
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const activeRegs = isLegacyPreviewResponse ? detectedRegions : checkedMetrics.regions;
                      const activeDeps = isLegacyPreviewResponse ? detectedDepartements : checkedMetrics.departements;
                      if (activeRegs.length === 0 && activeDeps.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {activeRegs.length > 0 && (
                            <span className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-700">
                              <span className="text-slate-500 mr-1">
                                {activeRegs.length === 1 ? 'Région :' : 'Régions :'}
                              </span>
                              <strong className="text-slate-900">{activeRegs.join(', ')}</strong>
                            </span>
                          )}
                          {activeDeps.length > 0 && (
                            <span className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-700">
                              <span className="text-slate-500 mr-1">Dépt. :</span>
                              <strong className="text-slate-900">
                                {activeDeps.slice(0, 5).join(', ')}
                                {activeDeps.length > 5 ? ` (+${activeDeps.length - 5})` : ''}
                              </strong>
                            </span>
                          )}
                        </div>
                      );
                    })()}

                    {previewData.meta.axisSwapSuggested && !importSwapAxes && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 space-y-2 text-[11px] text-amber-950">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-bold text-amber-950">Inversion des colonnes X et Y détectée</div>
                        <p className="text-[10.5px] text-amber-900 mt-0.5">
                          {previewData.meta.axisSwapReason ||
                            'Les colonnes X et Y semblent inversées pour le Sénégal. Appliquez la correction pour afficher la prévisualisation exacte et importer la version corrigée.'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setImportSwapAxes(true);
                          void runPreview(pendingFiles, {
                            crs: importCrs,
                            xColumn: importXCol || undefined,
                            yColumn: importYCol || undefined,
                            swapAxes: true,
                            geometryMode: importGeomMode,
                            groupByColumn: importGroupByCol || undefined,
                            preserveName: true,
                          });
                        }}
                        className="h-7 px-3 rounded-md bg-[#0b5d3f] hover:bg-[#094c33] text-white text-[11px] font-semibold gap-1.5 whitespace-nowrap"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                        Appliquer la correction (Inverser X / Y)
                      </Button>
                    </div>
                  </div>
                )}

                {importSwapAxes && !previewData.meta.axisSwapSuggested && (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10.5px] text-emerald-950">
                    <span className="font-medium">
                      Correction X / Y appliquée - La version corrigée sera enregistrée à l&apos;importation.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setImportSwapAxes(false);
                        void runPreview(pendingFiles, {
                          crs: importCrs,
                          xColumn: importXCol || undefined,
                          yColumn: importYCol || undefined,
                          swapAxes: false,
                          geometryMode: importGeomMode,
                          groupByColumn: importGroupByCol || undefined,
                          preserveName: true,
                        });
                      }}
                      className="text-[10.5px] font-semibold text-emerald-800 hover:underline whitespace-nowrap shrink-0"
                    >
                      Annuler
                    </button>
                  </div>
                )}

                {isLegacyPreviewResponse && (
                      <div className="rounded-md px-2.5 py-1.5 text-[10.5px] bg-amber-50 text-amber-950 border border-amber-200 font-medium">
                        Serveur backend local non redémarré : redémarrez le serveur backend pour afficher l&apos;aperçu 2D complet (l&apos;import direct reste fonctionnel).
                      </div>
                    )}

                    {Array.from(new Set(previewData.meta.warnings || [])).map((w, i) => (
                      <div
                        key={i}
                        className={`rounded-md px-2.5 py-1.5 text-[10.5px] ${
                          w.toLowerCase().includes('hors emprise') || w.toLowerCase().includes('.prj absent')
                            ? 'bg-amber-50 text-amber-950 border border-amber-200 font-medium'
                            : 'bg-sky-50 text-sky-900 border border-sky-200'
                        }`}
                      >
                        {w}
                      </div>
                    ))}

                    {isCadPreview && (previewData.meta.isLocalCad || previewData.meta.cadGeorefApplied) && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[11px] font-semibold text-emerald-950 flex items-center gap-1.5 min-w-0">
                            <MapPin className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
                            <span className="truncate">
                              {previewData.meta.cadGeorefApplied && cadGeoref
                                ? `Calage actif (${cadGeoref.anchorLat.toFixed(4)}, ${cadGeoref.anchorLon.toFixed(4)})`
                                : 'Plan CAD local (non géoréférencé)'}
                            </span>
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setCadGeorefOpen((v) => !v)}
                              className="h-6 px-2 rounded bg-[#0b5d3f] hover:bg-[#094a32] text-white text-[10.5px] font-semibold whitespace-nowrap shrink-0 transition-colors"
                            >
                              {cadGeorefOpen
                                ? 'Fermer'
                                : previewData.meta.cadGeorefApplied
                                  ? 'Ajuster'
                                  : 'Caler sur le Sénégal'}
                            </button>
                            {previewData.meta.cadGeorefApplied && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCadGeoref(null);
                                  setCadPickOnMap(false);
                                  setBasemap('none');
                                  void runPreview(pendingFiles, {
                                    crs: importCrs,
                                    xColumn: importXCol || undefined,
                                    yColumn: importYCol || undefined,
                                    swapAxes: importSwapAxes,
                                    geometryMode: importGeomMode,
                                    groupByColumn: importGroupByCol || undefined,
                                    preserveName: true,
                                    cadGeoref: null,
                                  });
                                }}
                                className="h-6 px-2 rounded border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 text-[10.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                              >
                                Réinitialiser
                              </button>
                            )}
                          </div>
                        </div>

                        {cadGeorefOpen && (
                          <div className="space-y-2 pt-1.5 border-t border-emerald-200/80">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextPick = !cadPickOnMap;
                                  setCadPickOnMap(nextPick);
                                  if (nextPick) {
                                    setBasemap('hybrid');
                                    mapRef.current?.setView([14.4974, -14.4524], 7, { animate: true });
                                  }
                                }}
                                className={`h-7 px-2.5 rounded border text-[10.5px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                  cadPickOnMap
                                    ? 'bg-amber-600 text-white border-amber-700'
                                    : 'bg-white text-[#0b5d3f] border-emerald-300 hover:bg-emerald-100/70'
                                }`}
                              >
                                {cadPickOnMap ? 'Annuler le clic carte' : 'Cliquer sur la carte'}
                              </button>
                              <div className="flex items-center gap-1 min-w-0 flex-1">
                                <input
                                  type="text"
                                  value={cadLatDraft}
                                  onChange={(e) => setCadLatDraft(e.target.value)}
                                  placeholder="Lat (ex. 14.7167)"
                                  aria-label="Latitude cible"
                                  className="h-7 w-full min-w-[78px] rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-800"
                                />
                                <input
                                  type="text"
                                  value={cadLonDraft}
                                  onChange={(e) => setCadLonDraft(e.target.value)}
                                  placeholder="Lon (ex. -17.4677)"
                                  aria-label="Longitude cible"
                                  className="h-7 w-full min-w-[78px] rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-800"
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <select
                                value={String(cadUnitDraft)}
                                onChange={(e) => setCadUnitDraft(Number(e.target.value) || 1)}
                                aria-label="Unité du plan CAD"
                                className="h-7 flex-1 min-w-[120px] rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-800"
                              >
                                <option value="1">Unité : Mètres (1:1)</option>
                                <option value="0.1">Unité : Décimètres (0,1 m)</option>
                                <option value="0.01">Unité : Centimètres (0,01 m)</option>
                                <option value="0.001">Unité : Millimètres (0,001 m)</option>
                              </select>
                              <input
                                type="number"
                                min={-180}
                                max={180}
                                step={1}
                                value={cadRotDraft}
                                onChange={(e) => setCadRotDraft(e.target.value)}
                                title="Rotation en degrés"
                                placeholder="Rot. °"
                                aria-label="Rotation en degrés"
                                className="h-7 w-[68px] shrink-0 rounded border border-slate-300 bg-white px-2 text-[11px] text-slate-800"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const lat = Number(cadLatDraft.replace(',', '.'));
                                  const lon = Number(cadLonDraft.replace(',', '.'));
                                  const rot = Number(cadRotDraft.replace(',', '.')) || 0;
                                  applyCadGeoref(lat, lon, cadUnitDraft, rot);
                                }}
                                className="h-7 px-2.5 rounded bg-[#0b5d3f] hover:bg-[#094a32] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors"
                              >
                                Appliquer
                              </button>
                            </div>

                            {previewData.meta.cadLocalBounds && (
                              <div className="text-[10px] text-emerald-900/90">
                                Dimensions estimées avec cette unité :{' '}
                                <strong>
                                  {(previewData.meta.cadLocalBounds.width * cadUnitDraft).toLocaleString('fr-FR', {
                                    maximumFractionDigits: 1,
                                  })}{' '}
                                  m x{' '}
                                  {(previewData.meta.cadLocalBounds.height * cadUnitDraft).toLocaleString('fr-FR', {
                                    maximumFractionDigits: 1,
                                  })}{' '}
                                  m
                                </strong>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {isMultiLayer && (
                      <div className="rounded-md border border-slate-200 bg-slate-50/60 overflow-hidden">
                        <div className="px-2.5 py-1 bg-slate-100/80 border-b border-slate-200 flex items-center justify-between text-[11px] font-bold text-slate-700">
                          <span className="flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-[#0b5d3f]" />
                            Couches détectées ({previewLayers.length})
                          </span>
                          <span className="text-[10px] font-medium text-slate-500">
                            {checkedMetrics.layerCount} active(s)
                          </span>
                        </div>
                        <div className="max-h-[104px] overflow-y-auto divide-y divide-slate-200/70">
                          {previewLayers.map((layer) => {
                            const layerFeatIds = allFeatures.filter((f) => f.layerId === layer.layerId).map((f) => f.idx);
                            const checkedInLayer = layerFeatIds.filter((id) => selectedIndices.has(id)).length;
                            const isChecked = checkedInLayer > 0;
                            const dotColor = layerColorMap.get(layer.layerId) || '#0b5d3f';
                            const isLayerNoFill = layerNoFillMap.get(layer.layerId) ?? false;
                            return (
                              <div
                                key={layer.layerId}
                                className="flex items-center justify-between gap-2 px-2.5 py-1 text-[11px] hover:bg-white"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleLayerSelection(layer.layerId)}
                                    className="h-3.5 w-3.5 rounded accent-[#0b5d3f] shrink-0 cursor-pointer"
                                  />
                                  <label
                                    className="relative flex items-center justify-center cursor-pointer shrink-0"
                                    title={`Couleur de la couche « ${layer.name} »`}
                                  >
                                    <span
                                      className="h-3.5 w-3.5 rounded block"
                                      style={{
                                        backgroundColor: isLayerNoFill ? 'transparent' : dotColor,
                                        border: isLayerNoFill ? `2px solid ${dotColor}` : '1px solid rgba(0,0,0,0.2)',
                                      }}
                                    />
                                    <input
                                      type="color"
                                      value={dotColor}
                                      onChange={(e) => {
                                        const c = e.target.value;
                                        setLayerColors((prev) => ({ ...prev, [layer.layerId]: c }));
                                      }}
                                      className="sr-only"
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLayerNoFill((prev) => ({ ...prev, [layer.layerId]: !isLayerNoFill }))
                                    }
                                    title={
                                      isLayerNoFill
                                        ? 'Sans remplissage actif - cliquer pour remplir'
                                        : 'Aucune couleur de remplissage (contour seul)'
                                    }
                                    className={`h-4 px-1 rounded border text-[9px] font-semibold shrink-0 whitespace-nowrap transition-colors ${
                                      isLayerNoFill
                                        ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                                        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100'
                                    }`}
                                  >
                                    Vide
                                  </button>
                                  <span
                                    onClick={() => toggleLayerSelection(layer.layerId)}
                                    className="font-semibold text-slate-800 truncate cursor-pointer"
                                    title={layer.name}
                                  >
                                    {layer.name}
                                  </span>
                                  {layer.missingPrj && (
                                    <span className="rounded bg-amber-100 border border-amber-300 px-1 text-[9.5px] font-semibold text-amber-900 whitespace-nowrap shrink-0">
                                      PRJ absent
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                                  {checkedInLayer}/{layer.featureCount}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Section 3 : Tableau interactif (Vue Synthèse + Mode Table attributaire éditable avec volets figés) */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col rounded-lg border border-slate-300/90 bg-white shadow-2xs overflow-hidden">
              {/* Barre supérieure : Recherche, filtre région, bascule Éditer table, Tout / Aucun */}
              <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-2 bg-white border-b border-slate-100">
                <div className="relative flex-1 min-w-[130px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Rechercher (nom, attribut, localité...)"
                    className={`w-full h-8 rounded-lg border border-slate-200 bg-slate-50/60 pl-8 text-xs text-slate-800 focus:bg-white focus:outline-none focus:border-[#0b5d3f] ${
                      tableSearch ? 'pr-14' : 'pr-2'
                    }`}
                  />
                  {tableSearch && (
                    <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      <span className="text-[10px] font-semibold text-slate-400 tabular-nums">
                        {filteredFeatures.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTableSearch('')}
                        title="Effacer la recherche"
                        className="h-5 w-5 rounded hover:bg-slate-200/70 text-slate-400 hover:text-slate-700 inline-flex items-center justify-center"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
                {detectedRegions.length > 1 && (
                  <select
                    value={regionFilter}
                    onChange={(e) => setRegionFilter(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] max-w-[125px]"
                  >
                    <option value="ALL">Toutes régions</option>
                    {detectedRegions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                    <option value="__NONE__">Hors région</option>
                  </select>
                )}
                {allFeatures.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTableEditMode((v) => !v)}
                    title={
                      tableEditMode
                        ? 'Revenir à la vue synthèse'
                        : 'Éditer le tableau complet comme une table attributaire (cellules, colonnes, ha/km, X/Y)'
                    }
                    className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      tableEditMode
                        ? 'border-[#0b5d3f] bg-[#0b5d3f] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {tableEditMode ? <Table2 className="w-3.5 h-3.5" /> : <Pencil className="w-3 h-3" />}
                    <span>{tableEditMode ? 'Synthèse' : 'Éditer'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={filteredFeatures.length === 0}
                  onClick={selectAllFiltered}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:text-[#0b5d3f] text-[11px] font-semibold text-slate-700 whitespace-nowrap disabled:opacity-40"
                >
                  Tout
                </button>
                <button
                  type="button"
                  disabled={selectedIndices.size === 0}
                  onClick={deselectAllNow}
                  title="Tout désélectionner d'un coup"
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-[11px] font-semibold text-slate-700 whitespace-nowrap disabled:opacity-40"
                >
                  Aucun
                </button>
              </div>

              {/* Barre d'outils Table attributaire complète (visible en mode Éditer) */}
              {tableEditMode && allFeatures.length > 0 && (
                <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAddingColDraft('')}
                    className="h-7 px-2 rounded-md border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-[#0b5d3f] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Colonne
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncludeMetrics((v) => !v)}
                    className={`h-7 px-2 rounded-md border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      includeMetrics
                        ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                    title="Calculer et ajouter les colonnes surface_ha et perimetre_km"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    ha / km
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncludeCoords((v) => !v)}
                    className={`h-7 px-2 rounded-md border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      includeCoords
                        ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                    title="Calculer et ajouter les coordonnées X, Y (utm_x, utm_y, longitude, latitude)"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    X / Y
                  </button>
                  <button
                    type="button"
                    onClick={() => setFrozenColCount((prev) => (prev === 0 ? 1 : prev === 1 ? 2 : 0))}
                    className={`h-7 px-2 rounded-md border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      frozenColCount > 0
                        ? 'border-[#0b5d3f] bg-emerald-50 text-[#0b5d3f]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                    title="Figer les premières colonnes pendant le défilement horizontal (cliquer pour basculer 1 col. / 2 col. / Aucun)"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>{frozenColCount === 0 ? 'Figer volets' : `Figé (${frozenColCount} col.)`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedIndices.size === 0}
                    onClick={handleDeleteSelectedRows}
                    title={
                      selectedIndices.size > 0
                        ? `Supprimer les ${selectedIndices.size} ligne(s) cochée(s)`
                        : 'Cochez une ou plusieurs lignes à supprimer'
                    }
                    className="h-7 px-2 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{selectedIndices.size > 0 ? `Supprimer (${selectedIndices.size})` : 'Supprimer'}</span>
                  </button>
                  {deletedIndices.size > 0 && (
                    <button
                      type="button"
                      onClick={handleRestoreDeletedRows}
                      title="Restaurer les lignes supprimées"
                      className="h-7 px-2 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restaurer ({deletedIndices.size})</span>
                    </button>
                  )}
                  {excludedColumns.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setExcludedColumns(new Set())}
                      className="h-7 px-2 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 font-medium inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rétablir ({excludedColumns.size})
                    </button>
                  )}
                </div>
              )}

              {/* Bandeau ajout de colonne */}
              {addingColDraft !== null && (
                <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5 bg-emerald-50/80 border-b border-emerald-200 text-xs">
                  <span className="font-semibold text-emerald-950">Nouvelle colonne :</span>
                  <Input
                    autoFocus
                    value={addingColDraft}
                    onChange={(e) => setAddingColDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleConfirmAddColumn();
                      if (e.key === 'Escape') setAddingColDraft(null);
                    }}
                    placeholder="ex: observation"
                    className="h-7 w-40 bg-white text-xs"
                  />
                  <Button type="button" size="sm" onClick={handleConfirmAddColumn} className="h-7 px-2.5 text-xs bg-[#0b5d3f] text-white">
                    Ajouter
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setAddingColDraft(null)} className="h-7 px-2 text-xs">
                    Annuler
                  </Button>
                </div>
              )}

              {/* Bandeau renommage de colonne */}
              {renamingColState && (
                <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5 bg-emerald-50/80 border-b border-emerald-200 text-xs">
                  <span className="text-emerald-950">
                    Renommer <strong>{renamingColState.currentLabel}</strong> :
                  </span>
                  <Input
                    autoFocus
                    value={renamingColState.draft}
                    onChange={(e) => setRenamingColState((p) => (p ? { ...p, draft: e.target.value } : null))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleConfirmRenameColumn();
                      if (e.key === 'Escape') setRenamingColState(null);
                    }}
                    className="h-7 w-40 bg-white text-xs"
                  />
                  <Button type="button" size="sm" onClick={handleConfirmRenameColumn} className="h-7 px-2.5 text-xs bg-[#0b5d3f] text-white">
                    Appliquer
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setRenamingColState(null)} className="h-7 px-2 text-xs">
                    Annuler
                  </Button>
                </div>
              )}

              {/* Tableau (Mode Synthèse fidèle au modèle OU Mode Table attributaire éditable cellule par cellule) */}
              <div
                ref={virtualTable.scrollRef}
                onScroll={virtualTable.onScroll}
                className="flex-1 min-h-0 overflow-auto"
              >
                {allFeatures.length === 0 ? (
                  <div className="h-full flex items-center justify-center p-6 text-center text-xs text-slate-400">
                    {previewing
                      ? 'Chargement des entités...'
                      : 'Aucune entité à afficher pour le moment.'}
                  </div>
                ) : filteredFeatures.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Aucune entité ne correspond au filtre actuel.
                  </div>
                ) : tableEditMode ? (
                  /* MODE TABLE ATTRIBUTAIRE COMPLÈTE (édition directe cellule par cellule + volets figés) */
                  <table className="w-max min-w-full border-collapse text-xs">
                    <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-700">
                      <tr className="h-8">
                        <th
                          className={`w-[36px] min-w-[36px] max-w-[36px] px-2 text-center border-r border-slate-200 bg-slate-100 ${
                            frozenColCount > 0 ? 'sticky left-0 z-30' : ''
                          }`}
                        >
                          <input
                            ref={headerCheckboxRef}
                            type="checkbox"
                            checked={allFilteredChecked}
                            onChange={(e) => (e.target.checked ? selectAllFiltered() : deselectAllNow())}
                            title="Tout sélectionner / tout désélectionner"
                            className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer align-middle"
                          />
                        </th>
                        <th
                          className={`w-[46px] min-w-[46px] max-w-[46px] px-1 text-center border-r border-slate-200 font-semibold text-slate-500 bg-slate-100 ${
                            frozenColCount > 0 ? 'sticky left-[36px] z-30' : ''
                          }`}
                        >
                          #
                        </th>
                        {editableColumns.map((col, colIdx) => {
                          const isFrozen = colIdx < frozenColCount;
                          const isLastFrozen = isFrozen && colIdx === Math.min(frozenColCount, editableColumns.length) - 1;
                          const leftPx = colIdx === 0 ? 82 : 222;
                          return (
                            <th
                              key={col.origKey}
                              style={isFrozen ? { left: `${leftPx}px` } : undefined}
                              className={`${
                                isFrozen
                                  ? `w-[140px] min-w-[140px] max-w-[140px] sticky z-30 bg-slate-100 ${
                                      isLastFrozen ? 'shadow-[3px_0_6px_-2px_rgba(15,23,42,0.16)] border-r-slate-300' : ''
                                    }`
                                  : 'min-w-[125px] max-w-[220px] bg-slate-100'
                              } px-2 text-left border-r border-slate-200 font-semibold whitespace-nowrap`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate" title={col.label}>
                                  {col.label}
                                </span>
                                <div className="inline-flex items-center gap-0.5 shrink-0">
                                  {col.kind !== 'calc' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRenamingColState({
                                          origKey: col.origKey,
                                          currentLabel: col.label,
                                          draft: col.label,
                                        })
                                      }
                                      title={`Renommer la colonne ${col.label}`}
                                      className="p-0.5 text-slate-400 hover:text-[#0b5d3f]"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteColumn(col.origKey, col.label)}
                                    title={`Supprimer la colonne ${col.label}`}
                                    className="p-0.5 text-slate-400 hover:text-red-600"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            </th>
                          );
                        })}
                        <th className="w-9 px-1 text-center bg-slate-100" />
                      </tr>
                    </thead>
                    <tbody>
                      {virtualTable.topSpacerHeight > 0 && (
                        <tr style={{ height: virtualTable.topSpacerHeight }}>
                          <td colSpan={editableColumns.length + 3} />
                        </tr>
                      )}
                      {virtualTable.visibleItems.map((item) => {
                        const checked = selectedIndices.has(item.idx);
                        const focused = focusedIdx === item.idx;
                        const rowStickyBg = focused ? 'bg-amber-50' : checked ? 'bg-white' : 'bg-slate-50';
                        return (
                          <tr
                            key={item.idx}
                            className={`h-[38px] border-b border-slate-200/80 transition-colors ${
                              focused
                                ? 'bg-amber-50/90'
                                : checked
                                  ? 'bg-white hover:bg-slate-50/70'
                                  : 'bg-slate-50/80 text-slate-400'
                            }`}
                          >
                            <td
                              className={`w-[36px] min-w-[36px] max-w-[36px] px-2 text-center border-r border-slate-200/70 ${
                                frozenColCount > 0 ? `sticky left-0 z-10 ${rowStickyBg}` : ''
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleFeatureSelection(item.idx)}
                                className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer align-middle"
                              />
                            </td>
                            <td
                              onClick={() => zoomToFeatureIdx(item.idx)}
                              className={`w-[46px] min-w-[46px] max-w-[46px] px-1 text-center border-r border-slate-200/70 text-[11px] tabular-nums text-slate-500 cursor-pointer hover:text-[#0b5d3f] ${
                                frozenColCount > 0 ? `sticky left-[36px] z-10 ${rowStickyBg}` : ''
                              }`}
                              title="Centrer sur cette entité"
                            >
                              <div className="flex items-center justify-center gap-1">
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  className="relative flex items-center justify-center cursor-pointer shrink-0"
                                  title="Couleur spécifique de cette entité"
                                >
                                  {(() => {
                                    const entColor = featureColors[item.idx] || layerColorMap.get(item.layerId) || importColor;
                                    const entNoFill =
                                      item.idx in featureNoFill
                                        ? Boolean(featureNoFill[item.idx])
                                        : (layerNoFillMap.get(item.layerId) ?? importNoFill);
                                    return (
                                      <>
                                        <span
                                          className="w-2.5 h-2.5 rounded-[2px] block"
                                          style={{
                                            backgroundColor: entNoFill ? 'transparent' : entColor,
                                            border: entNoFill ? `1.5px solid ${entColor}` : '1px solid rgba(0,0,0,0.2)',
                                          }}
                                        />
                                        <input
                                          type="color"
                                          value={entColor}
                                          onChange={(e) => {
                                            const c = e.target.value;
                                            setFeatureColors((prev) => ({ ...prev, [item.idx]: c }));
                                          }}
                                          className="sr-only"
                                        />
                                      </>
                                    );
                                  })()}
                                </label>
                                <span>{item.idx + 1}</span>
                              </div>
                            </td>
                            {editableColumns.map((col, colIdx) => {
                              const val = getCellDisplayValue(item, col);
                              const isFrozen = colIdx < frozenColCount;
                              const isLastFrozen = isFrozen && colIdx === Math.min(frozenColCount, editableColumns.length) - 1;
                              const leftPx = colIdx === 0 ? 82 : 222;
                              return (
                                <td
                                  key={col.origKey}
                                  style={isFrozen ? { left: `${leftPx}px` } : undefined}
                                  className={`px-1.5 py-0.5 border-r border-slate-200/70 ${
                                    isFrozen
                                      ? `w-[140px] min-w-[140px] max-w-[140px] sticky z-10 ${rowStickyBg} ${
                                          isLastFrozen ? 'shadow-[3px_0_6px_-2px_rgba(15,23,42,0.12)] border-r-slate-300' : ''
                                        }`
                                      : ''
                                  }`}
                                >
                                  <input
                                    type="text"
                                    value={val}
                                    onFocus={() => setFocusedIdx(item.idx)}
                                    onChange={(e) => updateCellValue(item.idx, col.label, e.target.value)}
                                    className="w-full min-w-[100px] h-7 rounded px-1.5 text-xs bg-transparent hover:bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#0b5d3f] text-slate-900"
                                  />
                                </td>
                              );
                            })}
                            <td className="px-1 text-center">
                              <button
                                type="button"
                                onClick={() => zoomToFeatureIdx(item.idx)}
                                title="Zoomer sur cette entité"
                                className="h-6 w-6 rounded hover:bg-slate-100 text-slate-500 hover:text-[#0b5d3f] inline-flex items-center justify-center"
                              >
                                <ZoomIn className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {virtualTable.bottomSpacerHeight > 0 && (
                        <tr style={{ height: virtualTable.bottomSpacerHeight }}>
                          <td colSpan={editableColumns.length + 3} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                ) : (
                  /* MODE SYNTHÈSE ÉPURÉ FIDÈLE AU MODÈLE */
                  <table className="w-full table-fixed border-collapse text-xs">
                    <colgroup>
                      <col className="w-9" />
                      <col />
                      <col className="w-[86px]" />
                      <col className="w-[92px]" />
                      <col className="w-[74px]" />
                      <col className="w-9" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-slate-50/90 border-b border-slate-200 text-[11px] text-slate-500">
                      <tr className="h-9">
                        <th className="px-2.5 text-center">
                          <input
                            ref={headerCheckboxRef}
                            type="checkbox"
                            checked={allFilteredChecked}
                            onChange={(e) => (e.target.checked ? selectAllFiltered() : deselectAllNow())}
                            title="Tout sélectionner / tout désélectionner"
                            className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer align-middle"
                          />
                        </th>
                        <th className="px-2 text-left font-semibold truncate">Nom / Entité</th>
                        <th className="px-1.5 text-left font-semibold truncate">Région</th>
                        <th className="px-1.5 text-right font-semibold truncate">Surface</th>
                        <th className="px-1.5 text-right font-semibold truncate">Périm.</th>
                        <th className="px-1 text-center" />
                      </tr>
                    </thead>
                    <tbody>
                      {virtualTable.topSpacerHeight > 0 && (
                        <tr style={{ height: virtualTable.topSpacerHeight }}>
                          <td colSpan={6} />
                        </tr>
                      )}
                      {virtualTable.visibleItems.map((item) => {
                        const checked = selectedIndices.has(item.idx);
                        const focused = focusedIdx === item.idx;
                        const displayName = renamedFeatures[item.idx] ?? item.name;
                        const isInlineRenaming = inlineNameIdx === item.idx;
                        return (
                          <tr
                            key={item.idx}
                            onClick={() => zoomToFeatureIdx(item.idx)}
                            className={`h-[38px] border-b border-slate-100 cursor-pointer transition-colors ${
                              focused
                                ? 'bg-amber-50/90 text-slate-950'
                                : checked
                                  ? 'bg-white hover:bg-slate-50 text-slate-800'
                                  : 'bg-slate-50/70 text-slate-400 hover:bg-slate-100/70'
                            }`}
                          >
                            <td className="px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleFeatureSelection(item.idx)}
                                className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer align-middle"
                              />
                            </td>
                            <td
                              className="px-2 truncate"
                              title={`${displayName} (double-clic pour renommer)`}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setInlineNameIdx(item.idx);
                                setInlineNameDraft(displayName);
                              }}
                            >
                              {isInlineRenaming ? (
                                <input
                                  autoFocus
                                  type="text"
                                  value={inlineNameDraft}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setInlineNameDraft(e.target.value)}
                                  onBlur={commitInlineName}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitInlineName();
                                    if (e.key === 'Escape') {
                                      setInlineNameIdx(null);
                                      setInlineNameDraft('');
                                    }
                                  }}
                                  className="w-full h-6 rounded border border-[#0b5d3f] bg-white px-1.5 text-xs font-medium text-slate-900 focus:outline-none"
                                />
                              ) : (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <label
                                    onClick={(e) => e.stopPropagation()}
                                    className="relative flex items-center justify-center cursor-pointer shrink-0"
                                    title="Couleur spécifique de cette entité"
                                  >
                                    {(() => {
                                      const entColor = featureColors[item.idx] || layerColorMap.get(item.layerId) || importColor;
                                      const entNoFill =
                                        item.idx in featureNoFill
                                          ? Boolean(featureNoFill[item.idx])
                                          : (layerNoFillMap.get(item.layerId) ?? importNoFill);
                                      return (
                                        <>
                                          <span
                                            className="w-3 h-3 rounded-[3px] block"
                                            style={{
                                              backgroundColor: entNoFill ? 'transparent' : entColor,
                                              border: entNoFill ? `1.8px solid ${entColor}` : '1px solid rgba(0,0,0,0.2)',
                                            }}
                                          />
                                          <input
                                            type="color"
                                            value={entColor}
                                            onChange={(e) => {
                                              const c = e.target.value;
                                              setFeatureColors((prev) => ({ ...prev, [item.idx]: c }));
                                            }}
                                            className="sr-only"
                                          />
                                        </>
                                      );
                                    })()}
                                  </label>
                                  <span className={`truncate block ${checked ? 'font-medium text-slate-900' : ''}`}>
                                    {displayName}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="px-1.5 truncate text-[11.5px] text-slate-600" title={item.regions.join(', ') || '-'}>
                              {item.regions.length > 0 ? item.regions.join(', ') : '-'}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[11.5px] truncate">
                              {item.areaHa > 0 ? `${item.areaHa.toLocaleString('fr-FR')} ha` : '-'}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[11.5px] truncate">
                              {item.perimKm > 0 ? `${item.perimKm.toLocaleString('fr-FR')} km` : '-'}
                            </td>
                            <td className="px-1 text-center" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => zoomToFeatureIdx(item.idx)}
                                title="Zoomer sur cette entité"
                                className="h-6 w-6 rounded hover:bg-slate-100 text-slate-400 hover:text-[#0b5d3f] inline-flex items-center justify-center"
                              >
                                <ZoomIn className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {virtualTable.bottomSpacerHeight > 0 && (
                        <tr style={{ height: virtualTable.bottomSpacerHeight }}>
                          <td colSpan={6} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Barre de pied de fenêtre blanche épurée (option séparation + boutons à droite) */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white border-t border-slate-200">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none min-w-0">
            <input
              type="checkbox"
              checked={splitPerFeature}
              onChange={(e) => setSplitPerFeature(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#0b5d3f] cursor-pointer shrink-0"
            />
            <span className="truncate">
              Séparer chaque entité en sa propre couche (nom et couleur conservés)
            </span>
          </label>
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => onOpenChange(false)}
              className="h-9 px-4 rounded-lg bg-white border-slate-200 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                !previewData ||
                previewData.meta.needsColumnMapping ||
                (!isLegacyPreviewResponse && checkedMetrics.count === 0) ||
                uploading ||
                previewing
              }
              onClick={() => void handleConfirmImport()}
              className="h-9 px-4 rounded-lg bg-[#0b5d3f] hover:bg-[#094c33] text-white text-xs font-semibold whitespace-nowrap shadow-xs"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  Importation...
                </>
              ) : isLegacyPreviewResponse ? (
                <>
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {`Importer ${previewData?.meta.featureCount || 0} élément(s)`}
                </>
              ) : isMultiLayer && checkedMetrics.layerCount > 1 ? (
                <>
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {`Importer ${checkedMetrics.layerCount} couches (${checkedMetrics.count})`}
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {`Importer ${checkedMetrics.count} élément(s) sélectionné(s)`}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
