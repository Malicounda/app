import { AbattageIcon } from "@/components/icons/CustomIcons";
import MapComponent from "@/components/MapComponent";
import { useAuth } from "@/contexts/AuthContext";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import type { DepartementProperties, RegionProperties } from "@/lib/geoData";
import React, { useEffect, useState } from "react";
import {
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaChevronUp,
  FaDrawPolygon,
  FaLayerGroup,
  FaMapMarkedAlt,
  FaPaw,
  FaSatellite,
  FaShieldAlt,
  FaTree,
  FaWater,
} from "react-icons/fa";

interface AmodiataireMapPayload {
  meta: {
    amodiataireId: number;
    amodiataireName: string;
    region: string | null;
    departement: string | null;
    zonesCount: number;
    showAmodieeZonesOnMap?: boolean;
    center: [number, number] | null;
    zoom: number;
  };
  amodieesGeoJSON: GeoJSON.FeatureCollection;
  departementsGeoJSON: GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties>;
  communesGeoJSON: GeoJSON.FeatureCollection;
  foretClasseeGeoJSON: GeoJSON.FeatureCollection;
  ampGeoJSON: GeoJSON.FeatureCollection;
  reserveGeoJSON: GeoJSON.FeatureCollection;
  zoneTamponGeoJSON: GeoJSON.FeatureCollection;
  abattages: any[];
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const EMPTY_REGIONS_FC: GeoJSON.FeatureCollection<GeoJSON.Geometry, RegionProperties> = {
  type: "FeatureCollection",
  features: [],
};
const EMPTY_DEPT_FC: GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties> = {
  type: "FeatureCollection",
  features: [],
};

export default function AmodiataireMapView() {
  const { user } = useAuth();

  const [data, setData] = useState<AmodiataireMapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.innerWidth < 640;
  });

  // Contrôles strictement autorisés pour l'amodiataire
  const [showAmodiees, setShowAmodiees] = useState(true);
  const [showDepartements, setShowDepartements] = useState(true);
  const [showCommunes, setShowCommunes] = useState(false);
  const [showAbattages, setShowAbattages] = useState(true);
  const [showForetClassee, setShowForetClassee] = useState(false);
  const [showAMP, setShowAMP] = useState(false);
  const [showReserve, setShowReserve] = useState(false);
  const [showZoneTampon, setShowZoneTampon] = useState(false);
  const [protectedExpanded, setProtectedExpanded] = useState(true);
  const [useSatellite, setUseSatellite] = useState(false);

  useEffect(() => {
    document.title = "Ma Carte - Zone Amodiée | SCoDiPP";
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadMapData = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await authenticatedFetch("/api/amodiataires/me/map-data");
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (res.status === 404) {
            throw new Error(
              "Route carte amodiataire introuvable - redémarrez le serveur backend (npm run server) puis actualisez."
            );
          }
          throw new Error(
            body?.message || "Impossible de charger les données cartographiques de votre zone."
          );
        }
        const json: AmodiataireMapPayload = await res.json();
        if (!cancelled) {
          setData(json);
        }
      } catch (e: any) {
        if (!cancelled) {
          setError(e?.message || "Erreur lors du chargement de la carte.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void loadMapData();
    const onRefresh = () => {
      void loadMapData();
    };
    window.addEventListener("refresh-map-data", onRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("refresh-map-data", onRefresh);
    };
  }, []);

  const allowAmodieesLayer = data?.meta?.showAmodieeZonesOnMap !== false;
  const amodieesCount = allowAmodieesLayer ? (data?.amodieesGeoJSON?.features?.length ?? 0) : 0;
  const communesCount = data?.communesGeoJSON?.features?.length ?? 0;
  const abattagesCount = data?.abattages?.length ?? 0;
  const foretCount = data?.foretClasseeGeoJSON?.features?.length ?? 0;
  const ampCount = data?.ampGeoJSON?.features?.length ?? 0;
  const reserveCount = data?.reserveGeoJSON?.features?.length ?? 0;
  const tamponCount = data?.zoneTamponGeoJSON?.features?.length ?? 0;
  const anyProtectedActive = showForetClassee || showAMP || showReserve || showZoneTampon;

  const btnBase =
    "w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium border transition-all cursor-pointer select-none";
  const btnInactive =
    "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300";
  const btnActive =
    "bg-emerald-50 text-emerald-900 border-emerald-400 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.2)] font-semibold";

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-100">
      {/* Badge contexte géographique en haut à gauche (décalé des boutons zoom Leaflet) */}
      {(data?.meta?.departement || error) && (
        <div className="absolute top-3 left-14 z-[500] flex flex-col gap-2 max-w-[calc(100%-6rem)] sm:max-w-md pointer-events-none">
          {data?.meta?.departement && (
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-lg bg-emerald-950/90 text-white px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur-md border border-emerald-700/50">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">
                Département : <strong>{data.meta.departement}</strong>
                {data.meta.zonesCount > 0 ? ` • ${data.meta.zonesCount} zone(s) amodiée(s)` : ""}
              </span>
            </div>
          )}
          {error && (
            <div className="pointer-events-auto rounded-lg bg-red-50/95 border border-red-200 text-red-700 px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur-md">
              {error}
            </div>
          )}
        </div>
      )}

      {/* Panneau flottant compact à droite (strictement limité aux couches autorisées) */}
      <aside
        aria-label="Couches cartographiques autorisées"
        className={`absolute top-3 right-3 z-[500] bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl shadow-lg transition-all duration-200 ${
          panelCollapsed ? "w-10" : "w-[230px]"
        }`}
      >
        {/* Entête du panneau flottant */}
        <div
          className={`flex items-center ${
            panelCollapsed ? "justify-center p-1.5" : "justify-between px-3 py-2 border-b border-slate-100"
          }`}
        >
          {!panelCollapsed && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Couches &amp; Filtres
            </span>
          )}
          <button
            type="button"
            onClick={() => setPanelCollapsed((v) => !v)}
            title={panelCollapsed ? "Ouvrir les couches" : "Réduire le panneau"}
            aria-label={panelCollapsed ? "Ouvrir les couches" : "Réduire le panneau"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 transition-colors"
          >
            {panelCollapsed ? (
              <FaChevronLeft className="h-3.5 w-3.5" />
            ) : (
              <FaChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Corps des contrôles */}
        {!panelCollapsed && (
          <div className="p-2.5 space-y-1.5 max-h-[calc(100dvh-190px)] overflow-y-auto">
            {/* Ma Zone amodiée (masquée si l'option administrative est désactivée) */}
            {allowAmodieesLayer && (
              <button
                type="button"
                className={`${btnBase} ${showAmodiees ? btnActive : btnInactive}`}
                onClick={() => setShowAmodiees((v) => !v)}
              >
                <FaDrawPolygon className={`h-3.5 w-3.5 shrink-0 ${showAmodiees ? "text-emerald-700" : "text-slate-500"}`} />
                <span className="truncate">Zone amodiée</span>
                <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                  {amodieesCount}
                </span>
              </button>
            )}

            {/* Mon Département */}
            <button
              type="button"
              className={`${btnBase} ${showDepartements ? btnActive : btnInactive}`}
              onClick={() => setShowDepartements((v) => !v)}
            >
              <FaMapMarkedAlt className={`h-3.5 w-3.5 shrink-0 ${showDepartements ? "text-emerald-700" : "text-slate-500"}`} />
              <span className="truncate">Mon Département</span>
            </button>

            {/* Communes de mon département */}
            <button
              type="button"
              className={`${btnBase} ${showCommunes ? btnActive : btnInactive}`}
              onClick={() => setShowCommunes((v) => !v)}
            >
              <FaLayerGroup className={`h-3.5 w-3.5 shrink-0 ${showCommunes ? "text-emerald-700" : "text-slate-500"}`} />
              <span className="truncate">Communes</span>
              <span className="ml-auto text-[10px] font-bold text-slate-500">{communesCount}</span>
            </button>

            {/* Abattages dans ma zone */}
            <button
              type="button"
              className={`${btnBase} ${showAbattages ? btnActive : btnInactive}`}
              onClick={() => setShowAbattages((v) => !v)}
            >
              <AbattageIcon
                size={15}
                className={`shrink-0 ${showAbattages ? "text-rose-700" : "text-slate-500"}`}
              />
              <span className="truncate">Abattages</span>
              <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                {abattagesCount}
              </span>
            </button>

            {/* Zones protégées du département (Forêt classée, AMP, Réserve, Zone tampon) */}
            <div className="pt-1 border-t border-slate-100 space-y-1">
              <button
                type="button"
                className={`${btnBase} ${anyProtectedActive ? btnActive : btnInactive}`}
                onClick={() => setProtectedExpanded((v) => !v)}
              >
                <FaShieldAlt className={`h-3.5 w-3.5 shrink-0 ${anyProtectedActive ? "text-emerald-700" : "text-slate-500"}`} />
                <span className="truncate">Zones protégées</span>
                <span className="ml-auto text-slate-400">
                  {protectedExpanded ? <FaChevronUp className="h-2.5 w-2.5" /> : <FaChevronDown className="h-2.5 w-2.5" />}
                </span>
              </button>

              {protectedExpanded && (
                <div className="pl-2.5 space-y-1 border-l-2 border-emerald-100 ml-2">
                  <button
                    type="button"
                    className={`${btnBase} py-1.5 ${showForetClassee ? btnActive : btnInactive}`}
                    onClick={() => setShowForetClassee((v) => !v)}
                  >
                    <FaTree className="h-3 w-3 shrink-0 text-emerald-700" />
                    <span className="truncate">Forêt classée</span>
                    <span className="ml-auto text-[10px] font-semibold text-slate-500">{foretCount}</span>
                  </button>

                  <button
                    type="button"
                    className={`${btnBase} py-1.5 ${showAMP ? btnActive : btnInactive}`}
                    onClick={() => setShowAMP((v) => !v)}
                  >
                    <FaWater className="h-3 w-3 shrink-0 text-sky-600" />
                    <span className="truncate">AMP</span>
                    <span className="ml-auto text-[10px] font-semibold text-slate-500">{ampCount}</span>
                  </button>

                  <button
                    type="button"
                    className={`${btnBase} py-1.5 ${showReserve ? btnActive : btnInactive}`}
                    onClick={() => setShowReserve((v) => !v)}
                  >
                    <FaPaw className="h-3 w-3 shrink-0 text-amber-700" />
                    <span className="truncate">Réserve</span>
                    <span className="ml-auto text-[10px] font-semibold text-slate-500">{reserveCount}</span>
                  </button>

                  <button
                    type="button"
                    className={`${btnBase} py-1.5 ${showZoneTampon ? btnActive : btnInactive}`}
                    onClick={() => setShowZoneTampon((v) => !v)}
                  >
                    <FaShieldAlt className="h-3 w-3 shrink-0 text-teal-600" />
                    <span className="truncate">Zone tampon</span>
                    <span className="ml-auto text-[10px] font-semibold text-slate-500">{tamponCount}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Fond de carte Satellite / Plan */}
            <div className="pt-1.5 border-t border-slate-100">
              <button
                type="button"
                className={`${btnBase} ${
                  useSatellite
                    ? "bg-slate-900 text-white border-slate-900 font-semibold"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
                onClick={() => setUseSatellite((v) => !v)}
              >
                <FaSatellite className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{useSatellite ? "Fond Carte (Plan)" : "Vue Satellite"}</span>
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* Conteneur Leaflet plein écran dans l'espace disponible */}
      <div className="w-full h-full">
        <MapComponent
          regionsGeoJSON={EMPTY_REGIONS_FC}
          departementsGeoJSON={data?.departementsGeoJSON ?? EMPTY_DEPT_FC}
          communesGeoJSON={data?.communesGeoJSON ?? EMPTY_FC}
          arrondissementsGeoJSON={EMPTY_FC}
          zicsGeoJSON={EMPTY_FC}
          amodieesGeoJSON={allowAmodieesLayer ? (data?.amodieesGeoJSON ?? EMPTY_FC) : EMPTY_FC}
          parcVisiteGeoJSON={EMPTY_FC}
          regulationGeoJSON={EMPTY_FC}
          ecoZonesGeoJSON={EMPTY_FC}
          protectedZonesGeoJSON={EMPTY_FC}
          foretClasseeGeoJSON={data?.foretClasseeGeoJSON ?? EMPTY_FC}
          reserveGeoJSON={data?.reserveGeoJSON ?? EMPTY_FC}
          parcNationalGeoJSON={EMPTY_FC}
          aireCommunautaireGeoJSON={EMPTY_FC}
          zoneTamponGeoJSON={data?.zoneTamponGeoJSON ?? EMPTY_FC}
          ampGeoJSON={data?.ampGeoJSON ?? EMPTY_FC}
          exploitationForestiereGeoJSON={EMPTY_FC}
          empietementGeoJSON={EMPTY_FC}
          feuxBrousseGeoJSON={EMPTY_FC}
          carriereGeoJSON={EMPTY_FC}
          concessionMiniereGeoJSON={EMPTY_FC}
          autreGeoJSON={EMPTY_FC}
          regionStatuses={{}}
          showRegions={false}
          showDepartements={showDepartements}
          showCommunes={showCommunes}
          showArrondissements={false}
          showZics={false}
          showAmodiees={allowAmodieesLayer && showAmodiees}
          showParcVisite={false}
          showRegulation={false}
          showEcoZones={false}
          showProtectedZones={false}
          showForetClassee={showForetClassee}
          showReserve={showReserve}
          showParcNational={false}
          showAireCommunautaire={false}
          showZoneTampon={showZoneTampon}
          showAMP={showAMP}
          showExploitationForestiere={false}
          showEmpietement={false}
          showFeuxBrousse={false}
          showCarriere={false}
          showConcessionMiniere={false}
          showAutre={false}
          showRegionalAgents={false}
          showAlerts={false}
          alerts={[]}
          agents={[]}
          selectedMarkerType={null}
          onMarkerPlaced={() => {}}
          onMarkerTypeSelected={() => {}}
          showInfractionsCounts={false}
          showHuntingReports={showAbattages}
          huntingReports={showAbattages ? data?.abattages ?? [] : []}
          enableHuntingReportsToggle={false}
          userRole={user?.role ?? "amodiataire"}
          userRegion={data?.meta?.region ?? (user as any)?.region ?? null}
          userDepartement={data?.meta?.departement ?? (user as any)?.departement ?? null}
          useSatellite={useSatellite}
          colorizeRegionsByStatus={false}
          loadProgress={loading ? 50 : 100}
          initialCenter={data?.meta?.center ?? null}
          initialZoom={data?.meta?.zoom ?? 11}
        />
      </div>
    </div>
  );
}
