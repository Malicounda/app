import { jsPDF } from 'jspdf';
import L from 'leaflet';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Compass,
  Download,
  FileImage,
  FileText,
  Focus,
  Loader2,
  Maximize2,
  Minimize2,
  Move,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { resolveApiUrl } from '@/utils/environment';
import type { MapBasemapId } from '../../../../shared/mapMenuConfig';
import type { SigWorkLayer } from './SigWorkbenchBar';

export interface ComposerLegendEntry {
  label: string;
  color: string;
  kind?: 'point' | 'line' | 'polygon';
  fillPattern?: SigWorkLayer['fillPattern'];
  pointSymbol?: SigWorkLayer['pointSymbol'];
}

export type ComposerBasemapId = MapBasemapId;

interface MapComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultAuthor?: string;
  defaultSource?: string;
  legendEntries: ComposerLegendEntry[];
  workLayers?: SigWorkLayer[];
  activeBasemap?: ComposerBasemapId;
  getMapView?: () => { center: [number, number]; zoom: number } | null;
}

const BAND_COLOR_PRESETS = ['#ffffff', '#f8fafc', '#0b3d2e', '#0b5d3f', '#0f3a60', '#0f172a'];
const OVERLAY_BG_PRESETS = ['#ffffff', '#f8fafc', '#fefce8', '#0f172a'];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return `rgba(255,255,255,${alpha})`;
  return `rgba(${r},${g},${b},${alpha})`;
}

const BASEMAP_OPTIONS: Array<{ id: ComposerBasemapId; label: string; url: string; subdomains?: string[]; maxZoom: number }> = [
  { id: 'google_hybrid', label: 'Google Hybride', url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', subdomains: ['0', '1', '2', '3'], maxZoom: 20 },
  { id: 'google_satellite', label: 'Google Satellite', url: 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', subdomains: ['0', '1', '2', '3'], maxZoom: 20 },
  { id: 'google_plan', label: 'Google Plan', url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', subdomains: ['0', '1', '2', '3'], maxZoom: 20 },
  { id: 'satellite', label: 'Esri Satellite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 17 },
  { id: 'topo', label: 'Topographique', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', subdomains: ['a', 'b', 'c'], maxZoom: 17 },
  { id: 'osm', label: 'OpenStreetMap', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', subdomains: ['a', 'b', 'c'], maxZoom: 19 },
];

function getAuthHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem('scodi_token') || localStorage.getItem('token') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165;
}

function getLayerGeomKind(layer: SigWorkLayer): 'point' | 'line' | 'polygon' {
  const firstType = layer.geojson?.features?.find((f) => f?.geometry?.type)?.geometry?.type || '';
  if (firstType === 'Point' || firstType === 'MultiPoint') return 'point';
  if (firstType === 'LineString' || firstType === 'MultiLineString') return 'line';
  return 'polygon';
}

// --- Web Mercator projection helpers (EPSG:3857 pixel space at zoom z) ---
function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.min(0.9999, Math.max(-0.9999, sinLat));
  const y = 0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI);
  return y * 256 * Math.pow(2, zoom);
}

function computeNiceScaleBar(latDeg: number, zoom: number, maxBarPx: number): { label: string; halfLabel: string; widthPx: number } {
  const metersPerPx = (156543.03392 * Math.cos((latDeg * Math.PI) / 180)) / Math.pow(2, zoom);
  const rawMeters = metersPerPx * maxBarPx;
  const niceSteps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];
  let chosen = niceSteps[0];
  for (const step of niceSteps) {
    if (step <= rawMeters) chosen = step;
  }
  const widthPx = Math.max(48, Math.round(chosen / metersPerPx));
  const fmt = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
  return {
    label: fmt(chosen),
    halfLabel: fmt(chosen / 2),
    widthPx,
  };
}

function createCanvasFillPattern(
  ctx: CanvasRenderingContext2D,
  pattern: SigWorkLayer['fillPattern'],
  color: string
): CanvasPattern | null {
  if (!pattern || pattern === 'solid' || pattern === 'outline') return null;
  const tile = document.createElement('canvas');
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  if (pattern === 'hatch') {
    tile.width = 12;
    tile.height = 12;
    tctx.fillStyle = `${color}22`;
    tctx.fillRect(0, 0, 12, 12);
    tctx.strokeStyle = color;
    tctx.lineWidth = 2;
    tctx.beginPath();
    tctx.moveTo(-2, 12);
    tctx.lineTo(12, -2);
    tctx.moveTo(4, 14);
    tctx.lineTo(14, 4);
    tctx.stroke();
  } else if (pattern === 'cross') {
    tile.width = 14;
    tile.height = 14;
    tctx.fillStyle = `${color}1c`;
    tctx.fillRect(0, 0, 14, 14);
    tctx.strokeStyle = color;
    tctx.lineWidth = 1.8;
    tctx.beginPath();
    tctx.moveTo(3.5, 7);
    tctx.lineTo(10.5, 7);
    tctx.moveTo(7, 3.5);
    tctx.lineTo(7, 10.5);
    tctx.stroke();
  } else if (pattern === 'dots') {
    tile.width = 12;
    tile.height = 12;
    tctx.fillStyle = `${color}1c`;
    tctx.fillRect(0, 0, 12, 12);
    tctx.fillStyle = color;
    tctx.beginPath();
    tctx.arc(6, 6, 2.2, 0, Math.PI * 2);
    tctx.fill();
  } else if (pattern === 'vegetation') {
    tile.width = 20;
    tile.height = 20;
    tctx.fillStyle = `${color}2c`;
    tctx.fillRect(0, 0, 20, 20);
    tctx.strokeStyle = color;
    tctx.lineWidth = 1.6;
    tctx.lineCap = 'round';
    tctx.beginPath();
    tctx.moveTo(6, 15);
    tctx.lineTo(8.5, 9);
    tctx.moveTo(10, 15);
    tctx.lineTo(10, 7);
    tctx.moveTo(14, 15);
    tctx.lineTo(11.5, 9);
    tctx.moveTo(5.5, 15.5);
    tctx.lineTo(14.5, 15.5);
    tctx.stroke();
  }
  return ctx.createPattern(tile, 'repeat');
}

function drawCanvasPointSymbol(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  symbol: SigWorkLayer['pointSymbol'],
  color: string,
  size: number
) {
  const sym = symbol || 'dot';
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;

  if (sym === 'dot') {
    const r = Math.max(5, size * 0.52);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  } else if (sym === 'pin') {
    const s = size * 1.15;
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-s * 0.55, -s * 0.55, -s * 0.55, -s * 1.15, 0, -s * 1.25);
    ctx.bezierCurveTo(s * 0.55, -s * 1.15, s * 0.55, -s * 0.55, 0, 0);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.arc(0, -s * 0.78, s * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else if (sym === 'target') {
    const r = size * 0.58;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `${color}35`;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 1.35, y);
    ctx.lineTo(x - r * 0.55, y);
    ctx.moveTo(x + r * 0.55, y);
    ctx.lineTo(x + r * 1.35, y);
    ctx.moveTo(x, y - r * 1.35);
    ctx.lineTo(x, y - r * 0.55);
    ctx.moveTo(x, y + r * 0.55);
    ctx.lineTo(x, y + r * 1.35);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  } else if (sym === 'diamond') {
    const r = size * 0.68;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  } else if (sym === 'triangle') {
    const r = size * 0.72;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.92, y + r * 0.78);
    ctx.lineTo(x - r * 0.92, y + r * 0.78);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  } else {
    const outer = size * 0.75;
    const inner = size * 0.34;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI / 5) * i - Math.PI / 2;
      const rad = i % 2 === 0 ? outer : inner;
      const px = x + Math.cos(ang) * rad;
      const py = y + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  ctx.restore();
}

export const MapComposerDialog: React.FC<MapComposerDialogProps> = ({
  open,
  onOpenChange,
  defaultAuthor = '',
  defaultSource = 'DEFCCS / SYSCoDi - Données vectorielles et fond de carte actif',
  legendEntries,
  workLayers = [],
  activeBasemap = 'google_hybrid',
  getMapView,
}) => {
  const { toast } = useToast();
  const [title, setTitle] = useState('Carte de vérification spatiale');
  const [author, setAuthor] = useState(defaultAuthor);
  const [source, setSource] = useState(defaultSource);
  const [showHeaderBand, setShowHeaderBand] = useState(true);
  const [headerBandColor, setHeaderBandColor] = useState('#ffffff');
  const [headerTitleAlign, setHeaderTitleAlign] = useState<'left' | 'center' | 'right'>('center');
  const [headerTitleFramed, setHeaderTitleFramed] = useState(true);
  const [showFooterBand, setShowFooterBand] = useState(true);
  const [footerBandColor, setFooterBandColor] = useState('#f8fafc');
  const [showLegend, setShowLegend] = useState(true);
  const [legendHasBackground, setLegendHasBackground] = useState(true);
  const [legendBgColor, setLegendBgColor] = useState('#ffffff');
  const [legendCorner, setLegendCorner] = useState<'bl' | 'bc' | 'br' | 'tl' | 'tc'>('bl');
  const [legendCentered, setLegendCentered] = useState(false);
  const [hiddenLegendIds, setHiddenLegendIds] = useState<Record<string, boolean>>({});
  const [showNorth, setShowNorth] = useState(true);
  const [showScale, setShowScale] = useState(true);
  const [scaleHasBackground, setScaleHasBackground] = useState(true);
  const [scaleBgColor, setScaleBgColor] = useState('#ffffff');
  const [showCoordsGrid, setShowCoordsGrid] = useState(true);
  const [composerBasemap, setComposerBasemap] = useState<ComposerBasemapId>(activeBasemap);
  const [fullscreen, setFullscreen] = useState(false);

  const [mapCenter, setMapCenter] = useState<[number, number]>([14.5, -14.45]);
  const [mapZoom, setMapZoom] = useState<number>(8);
  const [exporting, setExporting] = useState(false);

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const vectorGroupRef = useRef<L.LayerGroup | null>(null);
  const svgRendererRef = useRef<L.SVG | null>(null);

  const visibleWorkLayers = useMemo(
    () => workLayers.filter((l) => l.isVisible && (l.geojson?.features?.length || 0) > 0),
    [workLayers]
  );

  // Construire la légende enrichie avec IDs uniques pour activer/désactiver chaque élément individuellement
  const richLegendEntries = useMemo<Array<ComposerLegendEntry & { id: string }>>(() => {
    const items: Array<ComposerLegendEntry & { id: string }> = [];
    const seenWorkNames = new Set<string>();
    const nameCounts = new Map<string, number>();

    for (const wl of visibleWorkLayers) {
      const count = (nameCounts.get(wl.name) || 0) + 1;
      nameCounts.set(wl.name, count);
      seenWorkNames.add(wl.name);
      items.push({
        id: `wl:${wl.id}`,
        label: count > 1 ? `${wl.name} (${count})` : wl.name,
        color: wl.color,
        kind: getLayerGeomKind(wl),
        fillPattern: wl.fillPattern || 'solid',
        pointSymbol: wl.pointSymbol || 'dot',
      });
    }

    legendEntries.forEach((entry, idx) => {
      if (seenWorkNames.has(entry.label)) return;
      items.push({
        ...entry,
        id: `sys:${idx}:${entry.label}`,
      });
    });

    return items;
  }, [legendEntries, visibleWorkLayers]);

  const selectedLegendEntries = useMemo(
    () => richLegendEntries.filter((entry) => !hiddenLegendIds[entry.id]),
    [richLegendEntries, hiddenLegendIds]
  );

  const toggleLegendEntry = (id: string) => {
    setHiddenLegendIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectAllLegendEntries = () => setHiddenLegendIds({});
  const clearAllLegendEntries = () => {
    const next: Record<string, boolean> = {};
    richLegendEntries.forEach((e) => {
      next[e.id] = true;
    });
    setHiddenLegendIds(next);
  };

  // Synchroniser la vue initiale et le fond actif à l'ouverture
  useEffect(() => {
    if (!open) return;
    setAuthor((prev) => prev || defaultAuthor);
    setComposerBasemap(activeBasemap);
    const v = getMapView?.();
    if (v && Number.isFinite(v.center[0]) && Number.isFinite(v.center[1])) {
      setMapCenter(v.center);
      setMapZoom(v.zoom);
    }
  }, [open, activeBasemap, defaultAuthor, getMapView]);

  // Monter la mini-carte Leaflet interactive dans la zone de cadrage du composeur
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const initTimer = window.setTimeout(() => {
      if (cancelled || !mapHostRef.current) return;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
      const initialView = getMapView?.();
      const startCenter: [number, number] = initialView?.center || [14.5, -14.45];
      const startZoom = initialView?.zoom ?? 8;

      const map = L.map(mapHostRef.current, {
        center: startCenter,
        zoom: startZoom,
        zoomControl: false,
        attributionControl: false,
        minZoom: 5,
        maxZoom: 20,
      });
      leafletMapRef.current = map;
      svgRendererRef.current = L.svg();
      svgRendererRef.current.addTo(map);

      const syncView = () => {
        const c = map.getCenter();
        setMapCenter([c.lat, c.lng]);
        setMapZoom(map.getZoom());
      };
      map.on('moveend zoomend', syncView);
      syncView();

      // Recalculer la taille après l'animation d'ouverture du Dialog
      window.setTimeout(() => {
        if (!cancelled && leafletMapRef.current) {
          leafletMapRef.current.invalidateSize();
        }
      }, 150);
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        tileLayerRef.current = null;
        vectorGroupRef.current = null;
        svgRendererRef.current = null;
      }
    };
  }, [open]);

  // Invalider la taille Leaflet lors du basculement plein écran / normal
  useEffect(() => {
    if (!open || !leafletMapRef.current) return;
    const t = window.setTimeout(() => {
      leafletMapRef.current?.invalidateSize();
    }, 120);
    return () => window.clearTimeout(t);
  }, [open, fullscreen, showHeaderBand, showFooterBand]);

  // Mettre à jour le fond de carte dans la carte interactive du composeur
  useEffect(() => {
    if (!open) return;
    const applyTiles = () => {
      const map = leafletMapRef.current;
      if (!map) return;
      if (tileLayerRef.current && map.hasLayer(tileLayerRef.current)) {
        map.removeLayer(tileLayerRef.current);
      }
      const cfg = BASEMAP_OPTIONS.find((b) => b.id === composerBasemap) || BASEMAP_OPTIONS[0];
      const tl = L.tileLayer(cfg.url, {
        subdomains: cfg.subdomains || ['a', 'b', 'c'],
        maxZoom: cfg.maxZoom,
        crossOrigin: true,
      });
      tl.addTo(map);
      tileLayerRef.current = tl;
    };
    applyTiles();
    const retry = window.setTimeout(applyTiles, 160);
    return () => window.clearTimeout(retry);
  }, [open, composerBasemap]);

  // Dessiner les couches de travail SIG dans la carte interactive du composeur
  useEffect(() => {
    if (!open) return;
    const drawVectors = () => {
      const map = leafletMapRef.current;
      const renderer = svgRendererRef.current;
      if (!map || !renderer) return;
      if (vectorGroupRef.current && map.hasLayer(vectorGroupRef.current)) {
        map.removeLayer(vectorGroupRef.current);
      }

      // Injecter les motifs SVG (hachures, croix, points, verdure)
      const svgEl = (renderer as any)?._container as SVGSVGElement | undefined;
      const patternUrlByLayer = new Map<number, string>();
      if (svgEl) {
        const SVG_NS = 'http://www.w3.org/2000/svg';
        let defs = svgEl.querySelector('defs[data-composer-patterns="1"]') as SVGDefsElement | null;
        if (!defs) {
          defs = document.createElementNS(SVG_NS, 'defs');
          defs.setAttribute('data-composer-patterns', '1');
          svgEl.insertBefore(defs, svgEl.firstChild);
        }
        defs.innerHTML = '';
        for (const wl of visibleWorkLayers) {
          const pat = wl.fillPattern || 'solid';
          if (pat === 'solid' || pat === 'outline') continue;
          const color = wl.color || '#dc2626';
          const safeId = `cmp-pat-${String(wl.id).replace(/[^a-zA-Z0-9_-]/g, 'm')}-${pat}`;
          const patternEl = document.createElementNS(SVG_NS, 'pattern');
          patternEl.setAttribute('id', safeId);
          patternEl.setAttribute('patternUnits', 'userSpaceOnUse');
          if (pat === 'hatch') {
            patternEl.setAttribute('width', '8');
            patternEl.setAttribute('height', '8');
            patternEl.setAttribute('patternTransform', 'rotate(45)');
            const bg = document.createElementNS(SVG_NS, 'rect');
            bg.setAttribute('width', '8');
            bg.setAttribute('height', '8');
            bg.setAttribute('fill', color);
            bg.setAttribute('fill-opacity', '0.12');
            const ln = document.createElementNS(SVG_NS, 'line');
            ln.setAttribute('x1', '0');
            ln.setAttribute('y1', '0');
            ln.setAttribute('x2', '0');
            ln.setAttribute('y2', '8');
            ln.setAttribute('stroke', color);
            ln.setAttribute('stroke-width', '2.2');
            patternEl.appendChild(bg);
            patternEl.appendChild(ln);
          } else if (pat === 'cross') {
            patternEl.setAttribute('width', '10');
            patternEl.setAttribute('height', '10');
            const bg = document.createElementNS(SVG_NS, 'rect');
            bg.setAttribute('width', '10');
            bg.setAttribute('height', '10');
            bg.setAttribute('fill', color);
            bg.setAttribute('fill-opacity', '0.10');
            const p = document.createElementNS(SVG_NS, 'path');
            p.setAttribute('d', 'M2.5 5H7.5M5 2.5V7.5');
            p.setAttribute('stroke', color);
            p.setAttribute('stroke-width', '1.5');
            patternEl.appendChild(bg);
            patternEl.appendChild(p);
          } else if (pat === 'dots') {
            patternEl.setAttribute('width', '9');
            patternEl.setAttribute('height', '9');
            const bg = document.createElementNS(SVG_NS, 'rect');
            bg.setAttribute('width', '9');
            bg.setAttribute('height', '9');
            bg.setAttribute('fill', color);
            bg.setAttribute('fill-opacity', '0.10');
            const dot = document.createElementNS(SVG_NS, 'circle');
            dot.setAttribute('cx', '4.5');
            dot.setAttribute('cy', '4.5');
            dot.setAttribute('r', '1.8');
            dot.setAttribute('fill', color);
            patternEl.appendChild(bg);
            patternEl.appendChild(dot);
          } else if (pat === 'vegetation') {
            patternEl.setAttribute('width', '16');
            patternEl.setAttribute('height', '16');
            const bg = document.createElementNS(SVG_NS, 'rect');
            bg.setAttribute('width', '16');
            bg.setAttribute('height', '16');
            bg.setAttribute('fill', color);
            bg.setAttribute('fill-opacity', '0.18');
            const tuft = document.createElementNS(SVG_NS, 'path');
            tuft.setAttribute('d', 'M5 12L7 7.5M8 12V6M11 12L9 7.5M4.5 12.2H11.5');
            tuft.setAttribute('stroke', color);
            tuft.setAttribute('stroke-width', '1.35');
            patternEl.appendChild(bg);
            patternEl.appendChild(tuft);
          }
          defs.appendChild(patternEl);
          patternUrlByLayer.set(wl.id, `url(#${safeId})`);
        }
      }

      const group = L.layerGroup();
      const ordered = [...visibleWorkLayers].reverse();
      for (const wl of ordered) {
        const pat = wl.fillPattern || 'solid';
        const patUrl = patternUrlByLayer.get(wl.id);
        const geoLayer = L.geoJSON(wl.geojson as any, {
          style: () => {
            if (pat === 'outline') {
              return { renderer, color: wl.color, weight: 2.8, fill: true, fillColor: wl.color, fillOpacity: 0.01 };
            }
            if (patUrl) {
              return { renderer, color: wl.color, weight: 2.4, fillColor: patUrl, fillOpacity: 0.92 };
            }
            return {
              renderer,
              color: wl.color,
              weight: 2.4,
              fillColor: wl.color,
              fillOpacity: Number.isFinite(wl.fillOpacity) ? wl.fillOpacity : 0.32,
            };
          },
          pointToLayer: (_f, latlng) => {
            const sym = wl.pointSymbol || 'dot';
            const fill = wl.color || '#dc2626';
            const baseSize = Number.isFinite(wl.pointSize) ? Number(wl.pointSize) : 14;
            const sz = sym === 'pin' ? baseSize + 10 : sym === 'dot' ? baseSize + 2 : baseSize + 4;
            let innerSvg = '';
            if (sym === 'dot') {
              innerSvg = `<circle cx="12" cy="12" r="8.2" fill="${fill}" stroke="#ffffff" stroke-width="2.4"/>`;
            } else if (sym === 'pin') {
              innerSvg = `<path d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.9 12 22.5 12 22.5C12 22.5 19.5 14.9 19.5 9.5C19.5 5.36 16.14 2 12 2Z" fill="${fill}" stroke="#ffffff" stroke-width="1.8"/><circle cx="12" cy="9.5" r="3" fill="#ffffff"/>`;
            } else if (sym === 'target') {
              innerSvg = `<circle cx="12" cy="12" r="7.5" fill="${fill}" fill-opacity="0.22" stroke="${fill}" stroke-width="2"/><path d="M12 2.5V6.5M12 17.5V21.5M2.5 12H6.5M17.5 12H21.5" stroke="${fill}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3.4" fill="${fill}" stroke="#ffffff" stroke-width="1.4"/>`;
            } else if (sym === 'diamond') {
              innerSvg = `<polygon points="12,2.5 21.5,12 12,21.5 2.5,12" fill="${fill}" stroke="#ffffff" stroke-width="1.9"/>`;
            } else if (sym === 'triangle') {
              innerSvg = `<polygon points="12,3 21.5,20 2.5,20" fill="${fill}" stroke="#ffffff" stroke-width="1.9"/>`;
            } else {
              innerSvg = `<polygon points="12,2.2 14.9,8.4 21.6,9.2 16.6,13.9 17.9,20.6 12,17.3 6.1,20.6 7.4,13.9 2.4,9.2 9.1,8.4" fill="${fill}" stroke="#ffffff" stroke-width="1.6"/>`;
            }
            return L.marker(latlng, {
              icon: L.divIcon({
                className: '',
                html: `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));">${innerSvg}</svg>`,
                iconSize: [sz, sz],
                iconAnchor: sym === 'pin' ? [sz / 2, sz] : [sz / 2, sz / 2],
              }),
            });
          },
          onEachFeature: (feature, leafletLayer) => {
            if (!wl.showLabels) return;
            const props = (feature?.properties || {}) as Record<string, any>;
            const key = wl.labelField && props[wl.labelField] !== undefined ? wl.labelField : Object.keys(props)[0];
            const txt = key ? String(props[key] ?? '').trim() : '';
            if (txt) {
              leafletLayer.bindTooltip(txt, { permanent: true, direction: 'center', className: 'text-[10px] font-bold' });
            }
          },
        });
        geoLayer.addTo(group);
      }
      group.addTo(map);
      vectorGroupRef.current = group;
    };
    drawVectors();
    const retry = window.setTimeout(drawVectors, 180);
    return () => window.clearTimeout(retry);
  }, [open, visibleWorkLayers]);

  const handleFrameTarget = useCallback(
    (target: string) => {
      const map = leafletMapRef.current;
      if (!map) return;
      if (target === 'current') {
        const v = getMapView?.();
        if (v) map.setView(v.center, v.zoom, { animate: true });
        return;
      }
      if (target === 'all') {
        const allBounds: L.LatLngBounds[] = [];
        for (const wl of visibleWorkLayers) {
          try {
            const b = L.geoJSON(wl.geojson as any).getBounds();
            if (b.isValid()) allBounds.push(b);
          } catch {}
        }
        if (allBounds.length > 0) {
          const combined = allBounds.reduce(
            (acc, b) => acc.extend(b),
            L.latLngBounds(allBounds[0].getSouthWest(), allBounds[0].getNorthEast())
          );
          map.fitBounds(combined, { padding: [36, 36], maxZoom: 16, animate: true });
        }
        return;
      }
      const wl = visibleWorkLayers.find((l) => String(l.id) === target);
      if (!wl) return;
      try {
        const b = L.geoJSON(wl.geojson as any).getBounds();
        if (b.isValid()) {
          map.fitBounds(b, { padding: [40, 40], maxZoom: 17, animate: true });
        }
      } catch {}
    },
    [getMapView, visibleWorkLayers]
  );

  const headerIsLight = isLightHex(headerBandColor);
  const footerIsLight = isLightHex(footerBandColor);
  const legendIsLight = isLightHex(legendBgColor);
  const scaleIsLight = isLightHex(scaleBgColor);
  const liveScale = useMemo(() => computeNiceScaleBar(mapCenter[0], mapZoom, 110), [mapCenter, mapZoom]);

  // --- MOTEUR DE RENDU HAUTE DÉFINITION CANVAS 2D (TUILES PROXY + VECTEURS EXACTS + HABILLAGE) ---
  const composeHighResCanvas = async (): Promise<HTMLCanvasElement | null> => {
    const map = leafletMapRef.current;
    const centerLat = map ? map.getCenter().lat : mapCenter[0];
    const centerLon = map ? map.getCenter().lng : mapCenter[1];
    const previewSize = map ? map.getSize() : L.point(760, 480);
    const previewZoom = map ? map.getZoom() : mapZoom;

    const W = 1800;
    const H = 1272;
    const pad = 34;
    const headerH = showHeaderBand ? 78 : 0;
    const footerH = showFooterBand ? 84 : 0;
    const gapTop = showHeaderBand ? 14 : 0;
    const gapBottom = showFooterBand ? 14 : 0;
    const gridMargin = showCoordsGrid ? 24 : 0;

    const mapX = pad + gridMargin;
    const mapY = 28 + headerH + gapTop + gridMargin;
    const mapW = W - (pad + gridMargin) * 2;
    const mapH = H - 56 - headerH - gapTop - footerH - gapBottom - gridMargin * 2;

    // Ajuster le zoom de rendu pour conserver exactement la même emprise géographique que l'aperçu à haute résolution
    const scaleFactor = Math.min(mapW / Math.max(200, previewSize.x), mapH / Math.max(200, previewSize.y));
    const renderZoom = previewZoom + Math.log2(Math.max(1, scaleFactor));
    const maxTileZ = BASEMAP_OPTIONS.find((b) => b.id === composerBasemap)?.maxZoom ?? 19;
    const tileZ = Math.min(maxTileZ, Math.max(5, Math.round(renderZoom)));
    const tileScale = Math.pow(2, renderZoom - tileZ);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Fond de page blanc
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // 1. Bandeau supérieur (titre avec alignement gauche / centré / droite et option cadre)
    if (showHeaderBand) {
      const headerTop = 26;
      const headerWidth = W - pad * 2;
      ctx.save();
      ctx.fillStyle = headerBandColor;
      ctx.fillRect(pad, headerTop, headerWidth, headerH);
      if (headerTitleFramed) {
        ctx.strokeStyle = headerIsLight ? '#334155' : 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 2;
        ctx.strokeRect(pad, headerTop, headerWidth, headerH);
      }

      const titleText = title.trim() || 'Carte de vérification spatiale';
      const dateText = new Date().toLocaleDateString('fr-FR');
      ctx.fillStyle = headerIsLight ? '#0f172a' : '#ffffff';
      ctx.font = 'bold 31px system-ui, -apple-system, sans-serif';
      if (headerTitleAlign === 'center') {
        ctx.textAlign = 'center';
        ctx.fillText(titleText, W / 2, headerTop + 49, headerWidth - 260);
        ctx.fillStyle = headerIsLight ? '#475569' : 'rgba(255,255,255,0.88)';
        ctx.font = '16px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(dateText, W - pad - 24, headerTop + 46);
      } else if (headerTitleAlign === 'right') {
        ctx.textAlign = 'right';
        ctx.fillText(titleText, W - pad - 24, headerTop + 49, headerWidth - 200);
        ctx.fillStyle = headerIsLight ? '#475569' : 'rgba(255,255,255,0.88)';
        ctx.font = '16px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(dateText, pad + 24, headerTop + 46);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(titleText, pad + 24, headerTop + 49, headerWidth - 200);
        ctx.fillStyle = headerIsLight ? '#475569' : 'rgba(255,255,255,0.88)';
        ctx.font = '16px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(dateText, W - pad - 24, headerTop + 46);
      }
      ctx.restore();
    }

    // Projection pixel monde <-> canvas map box
    const centerWX = lonToWorldX(centerLon, renderZoom);
    const centerWY = latToWorldY(centerLat, renderZoom);
    const project = (lon: number, lat: number): [number, number] => [
      mapX + mapW / 2 + (lonToWorldX(lon, renderZoom) - centerWX),
      mapY + mapH / 2 + (latToWorldY(lat, renderZoom) - centerWY),
    ];

    // Clip au cadre cartographique
    ctx.save();
    ctx.beginPath();
    ctx.rect(mapX, mapY, mapW, mapH);
    ctx.clip();

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(mapX, mapY, mapW, mapH);

    // 2. Téléchargement & dessin des tuiles du fond de carte actif via le proxy CORS sécurisé
    const topLeftWXTile = (centerWX - mapW / 2) / tileScale;
    const topLeftWYTile = (centerWY - mapH / 2) / tileScale;
    const botRightWXTile = (centerWX + mapW / 2) / tileScale;
    const botRightWYTile = (centerWY + mapH / 2) / tileScale;

    const maxTileIdx = Math.pow(2, tileZ) - 1;
    const minTX = Math.max(0, Math.floor(topLeftWXTile / 256));
    const maxTX = Math.min(maxTileIdx, Math.floor(botRightWXTile / 256));
    const minTY = Math.max(0, Math.floor(topLeftWYTile / 256));
    const maxTY = Math.min(maxTileIdx, Math.floor(botRightWYTile / 256));

    const tileJobs: Array<{ tx: number; ty: number }> = [];
    for (let tx = minTX; tx <= maxTX; tx++) {
      for (let ty = minTY; ty <= maxTY; ty++) {
        tileJobs.push({ tx, ty });
      }
    }

    const authHeaders = getAuthHeaders();
    const loadTileBitmap = async (tx: number, ty: number): Promise<{ tx: number; ty: number; img: HTMLImageElement } | null> => {
      try {
        const proxyUrl = resolveApiUrl(
          `/api/sig-workbench/tile-proxy?basemap=${encodeURIComponent(composerBasemap)}&z=${tileZ}&x=${tx}&y=${ty}`
        );
        const resp = await fetch(proxyUrl, { headers: authHeaders, credentials: 'include' });
        if (!resp.ok) return null;
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
          const img = new Image();
          await new Promise<void>((res, rej) => {
            img.onload = () => res();
            img.onerror = () => rej(new Error('tile-img-error'));
            img.src = objUrl;
          });
          return { tx, ty, img };
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      } catch {
        return null;
      }
    };

    // Charger les tuiles par lots parallèles de 10 pour rapidité et stabilité
    const loadedTiles: Array<{ tx: number; ty: number; img: HTMLImageElement }> = [];
    for (let i = 0; i < tileJobs.length; i += 10) {
      const batch = tileJobs.slice(i, i + 10);
      const settled = await Promise.all(batch.map((t) => loadTileBitmap(t.tx, t.ty)));
      for (const item of settled) {
        if (item) loadedTiles.push(item);
      }
    }
    const drawTileSize = 256 * tileScale;
    for (const t of loadedTiles) {
      const dx = mapX + mapW / 2 + (t.tx * 256 * tileScale - centerWX);
      const dy = mapY + mapH / 2 + (t.ty * 256 * tileScale - centerWY);
      ctx.drawImage(t.img, dx, dy, drawTileSize + 0.6, drawTileSize + 0.6);
    }

    // 3. Dessin vectoriel haute définition de toutes les couches SIG visibles (ordre QGIS)
    const orderedLayers = [...visibleWorkLayers].reverse();
    for (const wl of orderedLayers) {
      const color = wl.color || '#dc2626';
      const pat = wl.fillPattern || 'solid';
      const fillPatternObj = createCanvasFillPattern(ctx, pat, color);
      const opacity = Number.isFinite(wl.fillOpacity) ? wl.fillOpacity : 0.32;
      const ptSize = (Number.isFinite(wl.pointSize) ? Number(wl.pointSize) : 14) * Math.max(1.15, scaleFactor * 0.72);

      const drawPolygonRings = (rings: number[][][]) => {
        if (!rings?.length) return;
        ctx.save();
        ctx.beginPath();
        for (const ring of rings) {
          ring.forEach((coord, i) => {
            const [px, py] = project(coord[0], coord[1]);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
        }
        if (pat !== 'outline') {
          if (fillPatternObj) {
            ctx.globalAlpha = 0.94;
            ctx.fillStyle = fillPatternObj;
            ctx.fill('evenodd');
          } else {
            ctx.globalAlpha = opacity;
            ctx.fillStyle = color;
            ctx.fill('evenodd');
          }
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = pat === 'outline' ? 3.5 : 2.8;
        ctx.stroke();
        ctx.restore();
      };

      const drawLineCoords = (coords: number[][]) => {
        if (!coords?.length) return;
        ctx.save();
        ctx.beginPath();
        coords.forEach((coord, i) => {
          const [px, py] = project(coord[0], coord[1]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.restore();
      };

      const drawGeom = (geom: GeoJSON.Geometry | null | undefined) => {
        if (!geom) return;
        if (geom.type === 'Polygon') drawPolygonRings(geom.coordinates);
        else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(drawPolygonRings);
        else if (geom.type === 'LineString') drawLineCoords(geom.coordinates);
        else if (geom.type === 'MultiLineString') geom.coordinates.forEach(drawLineCoords);
        else if (geom.type === 'Point') {
          const [px, py] = project(geom.coordinates[0], geom.coordinates[1]);
          drawCanvasPointSymbol(ctx, px, py, wl.pointSymbol, color, ptSize);
        } else if (geom.type === 'MultiPoint') {
          geom.coordinates.forEach((c) => {
            const [px, py] = project(c[0], c[1]);
            drawCanvasPointSymbol(ctx, px, py, wl.pointSymbol, color, ptSize);
          });
        } else if (geom.type === 'GeometryCollection') {
          geom.geometries.forEach(drawGeom);
        }
      };

      for (const feat of wl.geojson.features || []) {
        drawGeom(feat.geometry);
        if (wl.showLabels && feat.geometry) {
          const props = (feat.properties || {}) as Record<string, any>;
          const key = wl.labelField && props[wl.labelField] !== undefined ? wl.labelField : Object.keys(props)[0];
          const txt = key ? String(props[key] ?? '').trim() : '';
          if (txt) {
            let anchor: [number, number] | null = null;
            if (feat.geometry.type === 'Point') {
              anchor = project(feat.geometry.coordinates[0], feat.geometry.coordinates[1]);
            } else {
              try {
                const c = L.geoJSON(feat as any).getBounds().getCenter();
                anchor = project(c.lng, c.lat);
              } catch {}
            }
            if (anchor) {
              ctx.save();
              ctx.font = 'bold 14px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.lineWidth = 3.5;
              ctx.strokeStyle = 'rgba(255,255,255,0.92)';
              ctx.strokeText(txt, anchor[0], anchor[1] - 12);
              ctx.fillStyle = '#0f172a';
              ctx.fillText(txt, anchor[0], anchor[1] - 12);
              ctx.restore();
            }
          }
        }
      }
    }

    // 4. Rose des vents (Flèche du Nord)
    if (showNorth) {
      const nx = mapX + mapW - 54;
      const ny = mapY + 58;
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.arc(nx, ny, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = '#0b5d3f';
      ctx.beginPath();
      ctx.moveTo(nx, ny - 23);
      ctx.lineTo(nx + 9, ny + 9);
      ctx.lineTo(nx, ny + 2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0b5d3f';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(nx, ny - 23);
      ctx.lineTo(nx - 9, ny + 9);
      ctx.lineTo(nx, ny + 2);
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('N', nx, ny + 25);
      ctx.restore();
    }

    // 5. Barre d'échelle métrique réelle (Avec fond personnalisable OU Transparent sans fond)
    if (showScale) {
      const sb = computeNiceScaleBar(centerLat, renderZoom, 210);
      const sx = legendCorner === 'br' ? mapX + 26 : mapX + mapW - sb.widthPx - 32;
      const sy = mapY + mapH - 36;
      ctx.save();
      if (scaleHasBackground) {
        ctx.fillStyle = hexToRgba(scaleBgColor, 0.96);
        ctx.fillRect(sx - 12, sy - 24, sb.widthPx + 24, 44);
        ctx.strokeStyle = scaleIsLight ? '#94a3b8' : 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(sx - 12, sy - 24, sb.widthPx + 24, 44);
      }

      const halfW = sb.widthPx / 2;
      if (!scaleHasBackground) {
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = 3.5;
        ctx.strokeRect(sx, sy, sb.widthPx, 9);
      }
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(sx, sy, halfW, 9);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx + halfW, sy, halfW, 9);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(sx, sy, sb.widthPx, 9);

      const scaleTextColor = scaleHasBackground ? (scaleIsLight ? '#0f172a' : '#f8fafc') : '#0f172a';
      ctx.font = 'bold 12.5px system-ui, sans-serif';
      const drawScaleLabel = (txt: string, xPos: number, align: CanvasTextAlign) => {
        ctx.textAlign = align;
        if (!scaleHasBackground) {
          ctx.lineWidth = 3.4;
          ctx.strokeStyle = 'rgba(255,255,255,0.94)';
          ctx.strokeText(txt, xPos, sy - 6);
        }
        ctx.fillStyle = scaleTextColor;
        ctx.fillText(txt, xPos, sy - 6);
      };
      drawScaleLabel('0', sx, 'left');
      drawScaleLabel(sb.halfLabel, sx + halfW, 'center');
      drawScaleLabel(sb.label, sx + sb.widthPx, 'right');
      ctx.restore();
    }

    // 6. Légende dynamique (éléments sélectionnés, fond personnalisable ou transparent, position et centrage)
    if (showLegend && selectedLegendEntries.length > 0) {
      const entries = selectedLegendEntries.slice(0, 12);
      const rowH = 26;
      const legW = 330;
      const legH = 44 + entries.length * rowH;
      const lx =
        legendCorner === 'br'
          ? mapX + mapW - legW - 22
          : legendCorner === 'bc' || legendCorner === 'tc'
            ? mapX + (mapW - legW) / 2
            : mapX + 22;
      const ly = legendCorner === 'tl' || legendCorner === 'tc' ? mapY + 22 : mapY + mapH - legH - 22;

      ctx.save();
      if (legendHasBackground) {
        ctx.fillStyle = hexToRgba(legendBgColor, 0.96);
        ctx.fillRect(lx, ly, legW, legH);
        ctx.strokeStyle = legendIsLight ? '#94a3b8' : 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(lx, ly, legW, legH);
      }

      const legTextColor = legendHasBackground ? (legendIsLight ? '#0f172a' : '#f8fafc') : '#0f172a';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = legendCentered ? 'center' : 'left';
      const titleX = legendCentered ? lx + legW / 2 : lx + 14;
      if (!legendHasBackground) {
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.94)';
        ctx.strokeText('LÉGENDE', titleX, ly + 25);
      }
      ctx.fillStyle = legTextColor;
      ctx.fillText('LÉGENDE', titleX, ly + 25);

      ctx.font = '600 13.5px system-ui, sans-serif';
      ctx.textAlign = 'left';
      entries.forEach((entry, idx) => {
        const cy = ly + 48 + idx * rowH;
        const labelTxt = entry.label.slice(0, 34);
        const textWidth = ctx.measureText(labelTxt).width;
        const rowTotalW = 28 + textWidth;
        const startX = legendCentered ? Math.max(lx + 12, lx + (legW - rowTotalW) / 2) : lx + 14;

        if (entry.kind === 'point') {
          drawCanvasPointSymbol(ctx, startX + 9, cy - 3, entry.pointSymbol || 'dot', entry.color, 13);
        } else if (entry.kind === 'line') {
          ctx.strokeStyle = entry.color;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(startX, cy - 4);
          ctx.lineTo(startX + 18, cy - 4);
          ctx.stroke();
        } else {
          const pObj = createCanvasFillPattern(ctx, entry.fillPattern, entry.color);
          if (entry.fillPattern !== 'outline') {
            ctx.fillStyle = pObj || `${entry.color}55`;
            ctx.fillRect(startX, cy - 12, 18, 14);
          }
          ctx.strokeStyle = entry.color;
          ctx.lineWidth = 1.8;
          ctx.strokeRect(startX, cy - 12, 18, 14);
        }

        if (!legendHasBackground) {
          ctx.lineWidth = 3.4;
          ctx.strokeStyle = 'rgba(255,255,255,0.94)';
          ctx.strokeText(labelTxt, startX + 28, cy);
        }
        ctx.fillStyle = legTextColor;
        ctx.fillText(labelTxt, startX + 28, cy);
      });
      ctx.restore();
    }

    ctx.restore(); // Fin du clip carte

    // Bordure nette autour de la carte
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(mapX, mapY, mapW, mapH);

    // 7. Repères de coordonnées WGS 84 sur le cadre extérieur
    if (showCoordsGrid) {
      const bounds = map?.getBounds();
      if (bounds) {
        const west = bounds.getWest();
        const east = bounds.getEast();
        const north = bounds.getNorth();
        const south = bounds.getSouth();
        ctx.save();
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.2;
        ctx.font = '11px monospace';
        const steps = 4;
        for (let i = 0; i <= steps; i++) {
          const frac = i / steps;
          const x = mapX + frac * mapW;
          const lon = west + frac * (east - west);
          ctx.beginPath();
          ctx.moveTo(x, mapY - 6);
          ctx.lineTo(x, mapY);
          ctx.moveTo(x, mapY + mapH);
          ctx.lineTo(x, mapY + mapH + 6);
          ctx.stroke();
          ctx.textAlign = 'center';
          const lonStr = `${Math.abs(lon).toFixed(3)}°${lon < 0 ? 'W' : 'E'}`;
          ctx.fillText(lonStr, x, mapY - 9);
          ctx.fillText(lonStr, x, mapY + mapH + 17);

          const y = mapY + frac * mapH;
          const lat = north - frac * (north - south);
          ctx.beginPath();
          ctx.moveTo(mapX - 6, y);
          ctx.lineTo(mapX, y);
          ctx.moveTo(mapX + mapW, y);
          ctx.lineTo(mapX + mapW + 6, y);
          ctx.stroke();
          ctx.save();
          ctx.translate(mapX - 10, y);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'center';
          ctx.fillText(`${Math.abs(lat).toFixed(3)}°${lat >= 0 ? 'N' : 'S'}`, 0, 0);
          ctx.restore();
        }
        ctx.restore();
      }
    }

    // 8. Bandeau inférieur (Réalisateur, Source, Système de référence)
    if (showFooterBand) {
      const fy = mapY + mapH + gridMargin + gapBottom;
      ctx.fillStyle = footerBandColor;
      ctx.fillRect(pad, fy, W - pad * 2, footerH);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad, fy, W - pad * 2, footerH);

      ctx.fillStyle = footerIsLight ? '#0f172a' : '#ffffff';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(`Réalisateur : ${author.trim() || 'Non précisé'}`, pad + 20, fy + 32);
      ctx.fillStyle = footerIsLight ? '#475569' : 'rgba(255,255,255,0.86)';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText(`Source : ${source.trim() || 'DEFCCS / SYSCoDi'}`, pad + 20, fy + 60);

      ctx.textAlign = 'right';
      ctx.fillStyle = footerIsLight ? '#334155' : 'rgba(255,255,255,0.9)';
      ctx.font = '13px monospace';
      ctx.fillText(`SCR : WGS 84 (EPSG:4326) - Centre : ${centerLat.toFixed(4)}°N, ${centerLon.toFixed(4)}°W`, W - pad - 20, fy + 34);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText(`Couches affichées : ${visibleWorkLayers.length}`, W - pad - 20, fy + 60);
      ctx.textAlign = 'left';
    }

    return canvas;
  };

  const handleExportPng = async () => {
    setExporting(true);
    try {
      const canvas = await composeHighResCanvas();
      if (!canvas) return;
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `${(title || 'carte_scodi').replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`;
      a.click();
      toast({ title: 'Carte HD exportée', description: 'Image PNG haute définition téléchargée.' });
    } catch {
      toast({ title: 'Export impossible', description: 'Erreur lors de la génération PNG.', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    setExporting(true);
    try {
      const canvas = await composeHighResCanvas();
      if (!canvas) return;
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      pdf.addImage(dataUrl, 'JPEG', 5, 5, 287, 200);
      pdf.save(`${(title || 'carte_scodi').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
      toast({ title: 'Carte PDF A4 exportée', description: 'Document A4 paysage haute définition généré.' });
    } catch {
      toast({ title: 'Export impossible', description: 'Erreur lors de la génération PDF.', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  const legendPosClass =
    legendCorner === 'br'
      ? 'bottom-3 right-3'
      : legendCorner === 'bc'
        ? 'bottom-3 left-1/2 -translate-x-1/2'
        : legendCorner === 'tl'
          ? 'top-3 left-3'
          : legendCorner === 'tc'
            ? 'top-3 left-1/2 -translate-x-1/2'
            : 'bottom-3 left-3';

  const scalePosClass = legendCorner === 'br' ? 'bottom-3 left-3' : 'bottom-3 right-3';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          fullscreen
            ? 'w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] flex flex-col rounded-xl p-4'
            : 'w-[calc(100vw-1.5rem)] max-w-6xl max-h-[94dvh] flex flex-col rounded-2xl p-4 sm:p-5'
        }
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base">
                <Compass className="w-4 h-4 text-[#0b5d3f]" />
                Composeur de carte (Export PNG / PDF A4)
              </DialogTitle>
              <DialogDescription className="text-xs">
                Déplacez et zoomez directement dans le cadre ci-dessous pour cadrer exactement votre zone avant export haute définition.
              </DialogDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFullscreen((v) => !v)}
              className="h-8 w-8 p-0 shrink-0"
              title={fullscreen ? 'Réduire' : 'Plein écran'}
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </Button>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden">
          {/* Colonne gauche : paramètres de mise en page */}
          <div className="lg:col-span-4 space-y-2.5 text-xs overflow-y-auto pr-1">
            {/* Cadrage & Fond de carte */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <Focus className="w-3.5 h-3.5 text-[#0b5d3f]" />
                Cadrage et Fond de carte
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-slate-600">Cadrer rapidement sur une couche</Label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) handleFrameTarget(e.target.value);
                  }}
                  className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs"
                >
                  <option value="">Choisir une zone à cadrer...</option>
                  <option value="current">Vue actuelle de la carte</option>
                  {visibleWorkLayers.length > 0 && <option value="all">Toutes les couches visibles ({visibleWorkLayers.length})</option>}
                  {visibleWorkLayers.map((wl) => (
                    <option key={wl.id} value={String(wl.id)}>
                      {wl.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-slate-600">Fond de carte</Label>
                <select
                  value={composerBasemap}
                  onChange={(e) => setComposerBasemap(e.target.value as ComposerBasemapId)}
                  className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs"
                >
                  {BASEMAP_OPTIONS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Bandeau titre (haut) : fond blanc par défaut, alignement et cadre */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input type="checkbox" checked={showHeaderBand} onChange={(e) => setShowHeaderBand(e.target.checked)} className="accent-[#0b5d3f]" />
                  Titre de la carte (haut)
                </label>
                {showHeaderBand && (
                  <input
                    type="color"
                    value={headerBandColor}
                    onChange={(e) => setHeaderBandColor(e.target.value)}
                    className="w-6 h-6 rounded border cursor-pointer"
                    title="Couleur de fond du titre"
                  />
                )}
              </div>
              {showHeaderBand && (
                <>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre de la carte" className="h-8 text-xs bg-white" />
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      {BAND_COLOR_PRESETS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setHeaderBandColor(c)}
                          className={`w-5 h-5 rounded-full border ${headerBandColor.toLowerCase() === c ? 'ring-2 ring-[#0b5d3f] ring-offset-1' : 'border-slate-300'}`}
                          style={{ backgroundColor: c }}
                          title={c === '#ffffff' ? 'Blanc' : c}
                        />
                      ))}
                    </div>
                    <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5">
                      {(
                        [
                          { id: 'left', icon: AlignLeft, label: 'Aligner à gauche' },
                          { id: 'center', icon: AlignCenter, label: 'Centrer le titre' },
                          { id: 'right', icon: AlignRight, label: 'Aligner à droite' },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = headerTitleAlign === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setHeaderTitleAlign(opt.id)}
                            title={opt.label}
                            className={`h-6 w-6 rounded flex items-center justify-center transition-colors ${
                              active ? 'bg-[#0b5d3f] text-white' : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={headerTitleFramed}
                      onChange={(e) => setHeaderTitleFramed(e.target.checked)}
                      className="accent-[#0b5d3f]"
                    />
                    Encadrer le bandeau titre (bordure)
                  </label>
                </>
              )}
            </div>

            {/* Légende dynamique : sélection des éléments, couleur de fond ou transparent, position & centrage */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input type="checkbox" checked={showLegend} onChange={(e) => setShowLegend(e.target.checked)} className="accent-[#0b5d3f]" />
                  Légende ({selectedLegendEntries.length}/{richLegendEntries.length})
                </label>
                {showLegend && richLegendEntries.length > 0 && (
                  <div className="flex items-center gap-1 text-[10px]">
                    <button type="button" onClick={selectAllLegendEntries} className="text-[#0b5d3f] font-semibold hover:underline">
                      Tout
                    </button>
                    <span className="text-slate-300">|</span>
                    <button type="button" onClick={clearAllLegendEntries} className="text-slate-500 hover:underline">
                      Aucun
                    </button>
                  </div>
                )}
              </div>

              {showLegend && (
                <div className="space-y-2 pt-1 border-t border-slate-200/70">
                  {/* Sélection individuelle des éléments affichés dans la légende */}
                  {richLegendEntries.length > 0 && (
                    <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5 space-y-1">
                      {richLegendEntries.map((item) => {
                        const checked = !hiddenLegendIds[item.id];
                        return (
                          <label
                            key={item.id}
                            className="flex items-center gap-1.5 px-1 py-0.5 rounded hover:bg-slate-50 cursor-pointer text-[11px]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLegendEntry(item.id)}
                              className="accent-[#0b5d3f] shrink-0"
                            />
                            <span
                              className={`w-2.5 h-2.5 shrink-0 border ${item.kind === 'point' ? 'rounded-full' : 'rounded-[2px]'}`}
                              style={{
                                backgroundColor: item.fillPattern === 'outline' ? 'transparent' : item.color,
                                borderColor: item.color,
                              }}
                            />
                            <span className={`truncate ${checked ? 'text-slate-800 font-medium' : 'text-slate-400 line-through'}`}>
                              {item.label}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {/* Fond de la légende : couleur choisie OU transparent */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold text-slate-600">Cadre de la légende</span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setLegendHasBackground(true)}
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                            legendHasBackground
                              ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          Fond
                        </button>
                        <button
                          type="button"
                          onClick={() => setLegendHasBackground(false)}
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                            !legendHasBackground
                              ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          Transparent
                        </button>
                      </div>
                    </div>
                    {legendHasBackground && (
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          {OVERLAY_BG_PRESETS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setLegendBgColor(c)}
                              className={`w-5 h-5 rounded-full border ${legendBgColor.toLowerCase() === c ? 'ring-2 ring-[#0b5d3f] ring-offset-1' : 'border-slate-300'}`}
                              style={{ backgroundColor: c }}
                              title={c}
                            />
                          ))}
                        </div>
                        <input
                          type="color"
                          value={legendBgColor}
                          onChange={(e) => setLegendBgColor(e.target.value)}
                          className="w-6 h-6 rounded border cursor-pointer"
                          title="Couleur personnalisée du cadre légende"
                        />
                      </div>
                    )}
                  </div>

                  {/* Position & Centrage de la légende */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-slate-600">Position</span>
                    <select
                      value={legendCorner}
                      onChange={(e) => setLegendCorner(e.target.value as 'bl' | 'bc' | 'br' | 'tl' | 'tc')}
                      className="h-7 rounded-md border border-slate-300 bg-white px-2 text-[11px]"
                    >
                      <option value="bl">Bas gauche</option>
                      <option value="bc">Bas centré</option>
                      <option value="br">Bas droite</option>
                      <option value="tl">Haut gauche</option>
                      <option value="tc">Haut centré</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={legendCentered}
                      onChange={(e) => setLegendCentered(e.target.checked)}
                      className="accent-[#0b5d3f]"
                    />
                    Centrer le texte dans la légende
                  </label>
                </div>
              )}
            </div>

            {/* Habillage, Échelle (fond / transparent) & Bandeau source */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="font-semibold text-slate-800">Habillage, Échelle et Cartouche bas</div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showNorth} onChange={(e) => setShowNorth(e.target.checked)} className="accent-[#0b5d3f]" />
                  Flèche Nord
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showScale} onChange={(e) => setShowScale(e.target.checked)} className="accent-[#0b5d3f]" />
                  Échelle réelle
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer col-span-2">
                  <input type="checkbox" checked={showCoordsGrid} onChange={(e) => setShowCoordsGrid(e.target.checked)} className="accent-[#0b5d3f]" />
                  Repères de coordonnées WGS 84 sur le cadre
                </label>
              </div>

              {showScale && (
                <div className="pt-1.5 border-t border-slate-200/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-slate-600">Cadre de l'échelle</span>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setScaleHasBackground(true)}
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                          scaleHasBackground
                            ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        Fond
                      </button>
                      <button
                        type="button"
                        onClick={() => setScaleHasBackground(false)}
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                          !scaleHasBackground
                            ? 'bg-[#0b5d3f] text-white border-[#0b5d3f]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        Transparent
                      </button>
                    </div>
                  </div>
                  {scaleHasBackground && (
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        {OVERLAY_BG_PRESETS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setScaleBgColor(c)}
                            className={`w-5 h-5 rounded-full border ${scaleBgColor.toLowerCase() === c ? 'ring-2 ring-[#0b5d3f] ring-offset-1' : 'border-slate-300'}`}
                            style={{ backgroundColor: c }}
                            title={c}
                          />
                        ))}
                      </div>
                      <input
                        type="color"
                        value={scaleBgColor}
                        onChange={(e) => setScaleBgColor(e.target.value)}
                        className="w-6 h-6 rounded border cursor-pointer"
                        title="Couleur personnalisée du cadre échelle"
                      />
                    </div>
                  )}
                </div>
              )}
              <div className="pt-1.5 border-t border-slate-200/70 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                    <input type="checkbox" checked={showFooterBand} onChange={(e) => setShowFooterBand(e.target.checked)} className="accent-[#0b5d3f]" />
                    Bandeau source (bas)
                  </label>
                  {showFooterBand && (
                    <input
                      type="color"
                      value={footerBandColor}
                      onChange={(e) => setFooterBandColor(e.target.value)}
                      className="w-6 h-6 rounded border cursor-pointer"
                      title="Couleur du bandeau bas"
                    />
                  )}
                </div>
                {showFooterBand && (
                  <div className="space-y-1.5">
                    <Input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Réalisateur / Auteur" className="h-8 text-xs bg-white" />
                    <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Source des données" className="h-8 text-xs bg-white" />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Colonne droite : Aperçu interactif A4 avec vrai zoom/déplacement Leaflet */}
          <div className="lg:col-span-8 flex flex-col min-h-0 gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-1.5 text-slate-600 font-medium">
                <Move className="w-3.5 h-3.5 text-[#0b5d3f]" />
                <span>Glissez ou zoomez directement sur la carte pour cadrer votre zone</span>
              </div>
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => leafletMapRef.current?.zoomOut()}
                  className="h-7 w-7 p-0"
                  title="Dézoomer la carte"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </Button>
                <span className="px-2 text-[11px] font-mono font-semibold text-slate-700">Z{Math.round(mapZoom)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => leafletMapRef.current?.zoomIn()}
                  className="h-7 w-7 p-0"
                  title="Zoomer la carte"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {/* Feuille A4 interactive */}
            <div className="flex-1 min-h-[340px] rounded-xl border border-slate-300 bg-slate-200/70 p-2.5 flex items-center justify-center overflow-hidden">
              <div className="w-full h-full flex flex-col bg-white rounded-lg border border-slate-300 shadow-lg overflow-hidden">
                {showHeaderBand && (
                  <div
                    className={`px-3.5 py-2 text-xs font-bold relative flex items-center gap-2 shrink-0 ${
                      headerTitleFramed ? 'border-b-2 border-slate-800/80' : ''
                    } ${
                      headerTitleAlign === 'center'
                        ? 'justify-center'
                        : headerTitleAlign === 'right'
                          ? 'justify-end'
                          : 'justify-between'
                    }`}
                    style={{
                      backgroundColor: headerBandColor,
                      color: headerIsLight ? '#0f172a' : '#ffffff',
                      boxShadow: headerTitleFramed
                        ? `inset 0 0 0 1.5px ${headerIsLight ? '#334155' : 'rgba(255,255,255,0.45)'}`
                        : undefined,
                    }}
                  >
                    {headerTitleAlign === 'right' && (
                      <span className="font-normal opacity-80 shrink-0 mr-auto">{new Date().toLocaleDateString('fr-FR')}</span>
                    )}
                    <span className={`truncate ${headerTitleAlign === 'center' ? 'text-center px-16' : ''}`}>
                      {title || 'Carte de vérification spatiale'}
                    </span>
                    {headerTitleAlign === 'center' && (
                      <span className="font-normal opacity-80 shrink-0 absolute right-3.5">{new Date().toLocaleDateString('fr-FR')}</span>
                    )}
                    {headerTitleAlign === 'left' && (
                      <span className="font-normal opacity-80 shrink-0">{new Date().toLocaleDateString('fr-FR')}</span>
                    )}
                  </div>
                )}

                <div className="relative flex-1 min-h-[240px] bg-slate-100 overflow-hidden">
                  {/* Vraie carte Leaflet interactive */}
                  <div ref={mapHostRef} className="w-full h-full z-0" />

                  {/* Rose des vents (Nord) */}
                  {showNorth && (
                    <div
                      className="pointer-events-none absolute top-3 right-3 z-[700] w-9 h-9 rounded-full border border-slate-800 flex flex-col items-center justify-center shadow"
                      style={{ backgroundColor: 'rgba(255,255,255,0.95)' }}
                    >
                      <span className="text-[11px] leading-none text-[#0b5d3f] font-extrabold">▲</span>
                      <span className="text-[10px] leading-none font-bold text-slate-900">N</span>
                    </div>
                  )}

                  {/* Légende (éléments choisis, fond personnalisable ou transparent, centrage) */}
                  {showLegend && selectedLegendEntries.length > 0 && (
                    <div
                      className={`pointer-events-none absolute z-[700] max-w-[230px] text-[10px] space-y-1 transition-all ${legendPosClass} ${
                        legendHasBackground ? 'rounded-lg border px-2.5 py-1.5 shadow-md' : 'px-1.5 py-1'
                      }`}
                      style={
                        legendHasBackground
                          ? {
                              backgroundColor: hexToRgba(legendBgColor, 0.96),
                              borderColor: legendIsLight ? '#94a3b8' : 'rgba(255,255,255,0.3)',
                              color: legendIsLight ? '#0f172a' : '#f8fafc',
                            }
                          : { color: '#0f172a' }
                      }
                    >
                      <div
                        className={`font-bold tracking-wide uppercase text-[9.5px] ${legendCentered ? 'text-center' : 'text-left'}`}
                        style={
                          !legendHasBackground
                            ? { textShadow: '0 0 3px #ffffff, 0 0 6px #ffffff, 0 1px 2px #ffffff' }
                            : undefined
                        }
                      >
                        Légende
                      </div>
                      {selectedLegendEntries.slice(0, 8).map((e) => (
                        <div key={e.id} className={`flex items-center gap-1.5 ${legendCentered ? 'justify-center' : 'justify-start'}`}>
                          {e.kind === 'point' ? (
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white shadow-xs shrink-0"
                              style={{ backgroundColor: e.color }}
                            />
                          ) : (
                            <span
                              className="w-3 h-2.5 rounded-[2px] border shrink-0"
                              style={{
                                backgroundColor: e.fillPattern === 'outline' ? 'transparent' : `${e.color}55`,
                                borderColor: e.color,
                              }}
                            />
                          )}
                          <span
                            className="truncate font-semibold"
                            style={
                              !legendHasBackground
                                ? { textShadow: '0 0 3px #ffffff, 0 0 6px #ffffff, 0 1px 2px #ffffff' }
                                : undefined
                            }
                          >
                            {e.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Échelle métrique réelle (fond personnalisable ou transparent) */}
                  {showScale && (
                    <div
                      className={`pointer-events-none absolute z-[700] ${
                        scaleHasBackground ? 'rounded border px-2 py-1 shadow' : 'px-1 py-0.5'
                      } ${scalePosClass}`}
                      style={
                        scaleHasBackground
                          ? {
                              backgroundColor: hexToRgba(scaleBgColor, 0.96),
                              borderColor: scaleIsLight ? '#94a3b8' : 'rgba(255,255,255,0.3)',
                              color: scaleIsLight ? '#0f172a' : '#f8fafc',
                            }
                          : { color: '#0f172a' }
                      }
                    >
                      <div
                        className="flex items-center justify-between text-[9px] font-bold mb-0.5 tabular-nums"
                        style={
                          !scaleHasBackground
                            ? { textShadow: '0 0 3px #ffffff, 0 0 6px #ffffff, 0 1px 2px #ffffff' }
                            : undefined
                        }
                      >
                        <span>0</span>
                        <span>{liveScale.label}</span>
                      </div>
                      <div
                        className="flex h-1.5 border border-slate-900"
                        style={{
                          width: `${liveScale.widthPx}px`,
                          boxShadow: !scaleHasBackground ? '0 0 0 1.5px rgba(255,255,255,0.9)' : undefined,
                        }}
                      >
                        <div className="w-1/2 bg-slate-900" />
                        <div className="w-1/2 bg-white" />
                      </div>
                    </div>
                  )}
                </div>

                {showFooterBand && (
                  <div
                    className="px-3.5 py-1.5 border-t text-[10px] flex items-center justify-between gap-2 shrink-0"
                    style={{ backgroundColor: footerBandColor, color: footerIsLight ? '#334155' : '#f1f5f9' }}
                  >
                    <span className="truncate">
                      Réal. : {author || '-'} - Source : {source || '-'}
                    </span>
                    <span className="font-mono text-[9.5px] opacity-85 whitespace-nowrap shrink-0">
                      WGS 84 ({mapCenter[0].toFixed(3)}°N, {mapCenter[1].toFixed(3)}°W)
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 gap-2 pt-2 flex-wrap">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="whitespace-nowrap">
            Fermer
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExportPng()}
            className="whitespace-nowrap"
          >
            {exporting ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <FileImage className="w-4 h-4 mr-1.5" />}
            Exporter PNG HD
          </Button>
          <Button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportPdf()}
            className="bg-[#0b5d3f] hover:bg-[#094c33] text-white whitespace-nowrap"
          >
            {exporting ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Download className="w-4 h-4 mr-1.5" />}
            <FileText className="w-3.5 h-3.5 mr-1" />
            Exporter PDF A4
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
