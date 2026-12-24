import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Compass, MapPinOff, Maximize2, Minus, Plus } from "lucide-react";

interface AlertDetailMiniMapProps {
  latitude?: number | null;
  longitude?: number | null;
  title?: string;
  onExpand?: () => void;
}

const PLAN_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const SATELLITE_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function buildAlertPinHtml(): string {
  return `
    <div style="position:relative;width:56px;height:56px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      <span style="position:absolute;width:54px;height:54px;border-radius:9999px;background:rgba(239,68,68,0.16);"></span>
      <span style="position:absolute;width:36px;height:36px;border-radius:9999px;background:rgba(239,68,68,0.28);"></span>
      <svg width="28" height="34" viewBox="0 0 28 34" fill="none" xmlns="http://www.w3.org/2000/svg" style="position:relative;z-index:2;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.28));transform:translateY(-4px);">
        <path d="M14 1C7.37258 1 2 6.37258 2 13C2 21.5 14 33 14 33C14 33 26 21.5 26 13C26 6.37258 20.6274 1 14 1Z" fill="#DC2626" stroke="#FFFFFF" stroke-width="2"/>
        <circle cx="14" cy="13" r="4.5" fill="#FFFFFF"/>
      </svg>
    </div>
  `;
}

export const AlertDetailMiniMap: React.FC<AlertDetailMiniMapProps> = ({
  latitude,
  longitude,
  title,
  onExpand,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const [basemap, setBasemap] = useState<"plan" | "satellite">("plan");

  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude);

  useEffect(() => {
    if (!hasCoords || !containerRef.current) return;
    if (mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [latitude as number, longitude as number],
      zoom: 12,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
    });

    const initialLayer = L.tileLayer(PLAN_TILE_URL, {
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(map);

    const icon = L.divIcon({
      className: "scodi-alert-detail-pin",
      html: buildAlertPinHtml(),
      iconSize: [56, 56],
      iconAnchor: [28, 28],
    });

    const marker = L.marker([latitude as number, longitude as number], {
      icon,
      interactive: false,
    }).addTo(map);

    mapRef.current = map;
    tileLayerRef.current = initialLayer;
    markerRef.current = marker;

    const timer = window.setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        // ignore
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      try {
        map.remove();
      } catch {
        // ignore
      }
      mapRef.current = null;
      tileLayerRef.current = null;
      markerRef.current = null;
    };
  }, [hasCoords]);

  // Mettre à jour le centre et le marqueur quand l'alerte sélectionnée change
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !hasCoords) return;

    const latLng: L.LatLngTuple = [latitude as number, longitude as number];
    marker.setLatLng(latLng);
    map.setView(latLng, Math.max(map.getZoom(), 12), { animate: true, duration: 0.35 });
    const timer = window.setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        // ignore
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [hasCoords, latitude, longitude]);

  // Basculer le fond de carte Plan / Satellite
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const url = basemap === "satellite" ? SATELLITE_TILE_URL : PLAN_TILE_URL;
    const nextLayer = L.tileLayer(url, {
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(map);
    tileLayerRef.current = nextLayer;
  }, [basemap]);

  if (!hasCoords) {
    return (
      <div className="h-56 w-full bg-slate-100/90 border-b border-slate-200/80 flex flex-col items-center justify-center gap-2 text-slate-500 px-4 text-center">
        <MapPinOff className="h-7 w-7 text-slate-400" />
        <p className="text-sm font-medium text-slate-600">Coordonnées GPS non disponibles</p>
        <p className="text-xs text-slate-400">Aucune position géographique n&apos;est associée à ce signalement.</p>
      </div>
    );
  }

  return (
    <div className="relative h-60 xl:h-64 w-full bg-slate-100 border-b border-slate-200/80 overflow-hidden select-none">
      <div
        ref={containerRef}
        className="h-full w-full z-0"
        aria-label={title ? `Carte de localisation : ${title}` : "Carte de localisation de l'alerte"}
      />

      {/* Contrôles de zoom et recentrage (haut gauche) */}
      <div className="absolute top-3 left-3 z-[400] flex flex-col gap-1.5">
        <div className="flex flex-col rounded-lg bg-white/95 border border-slate-200/90 shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="h-7 w-7 flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors border-b border-slate-200/80"
            title="Zoom avant"
            aria-label="Zoom avant"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="h-7 w-7 flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
            title="Zoom arrière"
            aria-label="Zoom arrière"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            if (mapRef.current && hasCoords) {
              mapRef.current.setView([latitude as number, longitude as number], 13, { animate: true });
            }
          }}
          className="h-7 w-7 rounded-lg bg-white/95 border border-slate-200/90 shadow-sm flex items-center justify-center text-red-600 hover:bg-slate-100 transition-colors"
          title="Recentrer sur l'alerte"
          aria-label="Recentrer sur l'alerte"
        >
          <Compass className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bouton plein écran / localisation complète (haut droite) */}
      {onExpand && (
        <button
          type="button"
          onClick={onExpand}
          className="absolute top-3 right-3 z-[400] h-8 w-8 rounded-lg bg-white/95 border border-slate-200/90 shadow-sm flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
          title="Agrandir la carte"
          aria-label="Agrandir la carte"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      )}

      {/* Vignette bascule Plan / Satellite (bas gauche) */}
      <button
        type="button"
        onClick={() => setBasemap((prev) => (prev === "plan" ? "satellite" : "plan"))}
        className="absolute bottom-3 left-3 z-[400] h-11 w-11 rounded-lg border-2 border-white shadow-md overflow-hidden group focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        title={basemap === "plan" ? "Passer en vue Satellite" : "Passer en vue Plan"}
        aria-label={basemap === "plan" ? "Passer en vue Satellite" : "Passer en vue Plan"}
      >
        {basemap === "plan" ? (
          <div
            className="h-full w-full flex items-end justify-center pb-0.5 text-[9px] font-bold text-white tracking-tight"
            style={{
              background:
                "radial-gradient(circle at 35% 35%, #5b6d49 0%, #3a4f34 45%, #1e2d24 100%)",
            }}
          >
            Sat.
          </div>
        ) : (
          <div
            className="h-full w-full flex items-end justify-center pb-0.5 text-[9px] font-bold text-slate-800 tracking-tight"
            style={{
              background:
                "linear-gradient(135deg, #e2e8f0 0%, #f1f5f9 45%, #bbf7d0 75%, #bae6fd 100%)",
            }}
          >
            Plan
          </div>
        )}
      </button>
    </div>
  );
};

export default AlertDetailMiniMap;
