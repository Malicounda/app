import { amodieesData, zicsData } from '@/components/data/data'; // Assuming these are exported
import { BraconnageIcon, CoupeBoisIcon, FeuxBrousseIcon } from '@/components/icons/CustomIcons';
import Legend from '@/components/Legend';
import { RadiusControl } from '@/components/RadiusControl';
import '@/components/RadiusControl.css';
import '@/styles/markers.css';
import { isCapacitorNative, resolveApiUrl } from '@/utils/environment';
import { Geolocation } from '@capacitor/geolocation';
import { MAP_BASEMAP_OPTIONS, type MapBasemapId } from '../../../shared/mapMenuConfig';
import { repairMojibakeText } from '../../../shared/textEncoding';
import { sanitizeFeatureCollectionForLeaflet } from '@/lib/leafletGeoJsonSanitizer';
// Ajouter le style CSS pour le motif de croix des zones inactives
if (typeof window !== 'undefined' && !document.getElementById('inactive-zone-pattern-style')) {
  const style = document.createElement('style');
  style.id = 'inactive-zone-pattern-style';
  style.textContent = `
    .inactive-zone-pattern {
      position: relative;
    }
    .inactive-zone-pattern::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background-image:
        repeating-linear-gradient(
          45deg,
          transparent,
          transparent 10px,
          #ff6b6b 10px,
          #ff6b6b 12px
        ),
        repeating-linear-gradient(
          -45deg,
          transparent,
          transparent 10px,
          #ff6b6b 10px,
          #ff6b6b 12px
        );
      opacity: 0.6;
      pointer-events: none;
      z-index: 1;
    }
  `;
  document.head.appendChild(style);
}

import { apiRequest } from '@/lib/api';
import { RegionProperties, RegionStatusData } from '@/lib/geoData';
import type * as GeoJSON from 'geojson';
import L from 'leaflet';
// Imports du géocodeur supprimés - remplacé par RadiusControl
// import 'leaflet-control-geocoder';
// import 'leaflet-control-geocoder/dist/Control.Geocoder.css';
import 'leaflet-draw';
import 'leaflet-draw/dist/leaflet.draw.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import 'leaflet/dist/leaflet.css';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import ReactDOMServer from 'react-dom/server';
import {
    FaCrosshairs
} from 'react-icons/fa';

// Déclaration des types pour Leaflet Draw
interface CustomDrawOptions extends L.ControlOptions {
  position?: L.ControlPosition;
  draw?: {
    polygon?: any;
    polyline?: any;
    rectangle?: any;
    circle?: boolean;
    marker?: any;
    circlemarker?: boolean;
  };
  edit?: {
    featureGroup: L.FeatureGroup;
    edit?: {
      selectedPathOptions?: L.PathOptions;
    };
  };
}

// Extension des types Leaflet pour inclure le contrôle de dessin et markercluster
declare module 'leaflet' {
  namespace control {
    function draw(options?: any): any;
  }
  interface MarkerClusterGroup extends L.FeatureGroup {
    clearLayers(): this;
  }
  function markerClusterGroup(options?: any): MarkerClusterGroup;
}

// Définition des types pour les marqueurs personnalisés
type MarkerType = 'default' | 'village' | 'ville' | 'point_eau' | 'foret' | 'champ' | 'elevage';

interface CustomMarkerOptions extends L.MarkerOptions {
  type?: MarkerType;
  title?: string;
  description?: string;
}
// If ZicsCollection and AmodieeData types are not exported from data.ts, define them or use 'any'
// For simplicity, 'any' is used in helper functions for now if types aren't available. // GeoJSONFeature and GeoJSONFeatureCollection will be from 'geojson' for Leaflet

// Ensure Leaflet's default icon paths are set correctly
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: '/leaflet/marker-icon-2x.png', // Vérifiez que ce fichier est dans public/leaflet/
  iconUrl: '/leaflet/marker-icon.png',         // Vérifiez que ce fichier est dans public/leaflet/
  shadowUrl: '/leaflet/marker-shadow.png'      // Vérifiez que ce fichier est dans public/leaflet/
});

export interface MapComponentHandles {
  getMapCenter: () => L.LatLng | null;
  fitHuntingReportsBounds: () => void;
  fitRadiusKm: (km: number) => void;
  focusLocation?: (lat: number, lon: number, label?: string, zoom?: number) => void;
}

import { DepartementProperties } from '@/lib/geoData';

export interface MapComponentProps {
  regionsGeoJSON: GeoJSON.FeatureCollection<GeoJSON.Geometry, RegionProperties> | null;
  departementsGeoJSON?: GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties> | null;
  communesGeoJSON?: GeoJSON.FeatureCollection | null;
  localitesGeoJSON?: GeoJSON.FeatureCollection | null;
  arrondissementsGeoJSON?: GeoJSON.FeatureCollection | null;
  ecoZonesGeoJSON?: GeoJSON.FeatureCollection | null;
  protectedZonesGeoJSON?: GeoJSON.FeatureCollection | null;
  // GeoJSON pour chaque type de zone protégée
  foretClasseeGeoJSON?: GeoJSON.FeatureCollection | null;
  reserveGeoJSON?: GeoJSON.FeatureCollection | null;
  parcNationalGeoJSON?: GeoJSON.FeatureCollection | null;
  aireCommunautaireGeoJSON?: GeoJSON.FeatureCollection | null;
  zoneTamponGeoJSON?: GeoJSON.FeatureCollection | null;
  ampGeoJSON?: GeoJSON.FeatureCollection | null;
  exploitationForestiereGeoJSON?: GeoJSON.FeatureCollection | null;
  empietementGeoJSON?: GeoJSON.FeatureCollection | null;
  feuxBrousseGeoJSON?: GeoJSON.FeatureCollection | null;
  carriereGeoJSON?: GeoJSON.FeatureCollection | null;
  concessionMiniereGeoJSON?: GeoJSON.FeatureCollection | null;
  autreGeoJSON?: GeoJSON.FeatureCollection | null;
  // Nouvelles props: zones dynamiques depuis l'API
  zicsGeoJSON?: GeoJSON.FeatureCollection | null;
  amodieesGeoJSON?: GeoJSON.FeatureCollection | null;
  parcVisiteGeoJSON?: GeoJSON.FeatureCollection | null;
  regulationGeoJSON?: GeoJSON.FeatureCollection | null;
  // Couches modulaires dynamiques (zones protégées et types de zones de chasse personnalisés)
  dynamicZoneLayers?: Array<{
    key: string;
    label: string;
    color: string;
    geoJSON: GeoJSON.FeatureCollection | null;
    visible: boolean;
    isProtected?: boolean;
  }>;
  // Couleurs dynamiques configurées par clé de type de zone (reflétées sur polygones + légende)
  zoneTypeColors?: Record<string, string>;
  // Éléments dynamiques à afficher dans la légende carte
  dynamicLegendItems?: Array<{ key: string; label: string; color: string }>;
  // Marqueurs centroïdes pour les zones
  showZoneCentroids?: boolean;
  regionStatuses?: RegionStatusData;
  showRegions: boolean;
  showZics: boolean;
  showAmodiees: boolean;
  showParcVisite?: boolean;
  showRegulation?: boolean;
  showEcoZones: boolean;
  showProtectedZones: boolean;
  // États d'affichage pour chaque type de zone protégée
  showForetClassee?: boolean;
  showReserve?: boolean;
  showParcNational?: boolean;
  showAireCommunautaire?: boolean;
  showZoneTampon?: boolean;
  showAMP?: boolean;
  showExploitationForestiere?: boolean;
  showEmpietement?: boolean;
  showFeuxBrousse?: boolean;
  showCarriere?: boolean;
  showConcessionMiniere?: boolean;
  showAutre?: boolean;
  showRegionalAgents?: boolean;
  showDepartements: boolean;
  showCommunes?: boolean;
  showLocalites?: boolean;
  showArrondissements?: boolean;
  useSatellite?: boolean;
  basemap?: MapBasemapId;
  sigWorkLayers?: Array<{
    id: number;
    name: string;
    color: string;
    fillOpacity: number;
    fillPattern?: 'solid' | 'outline' | 'hatch' | 'cross' | 'dots' | 'vegetation';
    pointSymbol?: 'dot' | 'pin' | 'target' | 'diamond' | 'triangle' | 'star';
    pointSize?: number;
    labelField: string | null;
    showLabels: boolean;
    isVisible: boolean;
    surfaceHa: number;
    perimeterKm: number;
    geojson: GeoJSON.FeatureCollection;
  }>;
  sigHighlight?: { layerId: number; featureIndices: number[]; shouldZoom?: boolean } | null;
  sigSelectMode?: boolean;
  sigActiveLayerId?: number | null;
  onSigFeatureClick?: (layerId: number, featureIndex: number, multiSelect: boolean) => void;
  sigDrawSession?: { mode: 'point' | 'line' | 'polygon'; points: Array<[number, number]>; color: string } | null;
  onSigDrawAddPoint?: (lat: number, lon: number) => void;
  sigAvoidRect?: { left: number; top: number; width: number; height: number } | null;
  rightControlsReservePx?: number;
  infractionsOpen?: boolean;
  infractionsAvoidRect?: { left: number; top: number; width: number; height: number } | null;
  colorizeRegionsByStatus?: boolean;
  showAlerts?: boolean;
  alerts?: Array<{ id: number; title: string | null; message: string | null; nature: string | null; region: string | null; departement?: string | null; lat: number; lon: number; created_at: string; sender?: { first_name: string | null; last_name: string | null; phone: string | null; role?: string | null; region?: string | null; departement?: string | null; grade?: string | null; roleMetier?: string | null } }>;
  // Agents
  agents?: Array<{ id: number; username?: string | null; firstName?: string | null; lastName?: string | null; phone?: string | null; role?: string | null; region?: string | null; departement?: string | null; agentLat?: number | null; agentLon?: number | null }>;
  selectedMarkerType: string | null; // Prop: type de marqueur actuellement sélectionné par le parent
  onMarkerPlaced: () => void; // Callback quand un marqueur est placé
  onMarkerTypeSelected: (type: string | null) => void; // Callback quand un type est sélectionné dans MarkerMenu
  // Mode minimal: pas de légende, pas d'échelle, pas de géocoder, pas de contrôles
  minimal?: boolean;
  // Masquer certains éléments de légende pour les chasseurs et guides
  hideLegendForHunterGuide?: boolean;
  // Rendre les contrôles (légende, geocoder, attribution) plus compacts
  compactControls?: boolean;
  // Déclarations d'espèces (prélèvements) à afficher
  showHuntingReports?: boolean;
  huntingReports?: Array<{
    lat: number;
    lon: number;
    species?: string | null;
    quantity?: number | null;
    date?: string | null;
    location?: string | null;
    photoUrl?: string | null;
    region?: string | null;
    departement?: string | null;
    commune?: string | null;
    permitNumber?: string | null;
  }>;
  // Contexte utilisateur pour adapter le rendu
  userRole?: string | null;
  userRegion?: string | null;
  userDepartement?: string | null;
  // Activer un bouton pour charger/afficher les abattages (admin/agents)
  enableHuntingReportsToggle?: boolean;
  // Centrage initial depuis l'URL (lat/lon/zoom)
  initialCenter?: [number, number] | null;
  initialZoom?: number | null;
  // Contrôle de rayon et recherche
  showRadiusControl?: boolean;
  onRadiusChange?: (radius: number) => void;
  onLocationSearch?: (query: string) => void;
  // Infractions counts by region
  showInfractionsCounts?: boolean;
  infractionsCountsByRegion?: Record<string, number>;
  onInfractionsRegionClick?: (regionName: string) => void;
  loadProgress?: number;
  // Reboisement : pépinières et zones reboisées
  nurseries?: Array<{
    id: number;
    nom?: string | null;
    type?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    surfaceHa?: number | string | null;
    region?: string | null;
    departement?: string | null;
    arrondissement?: string | null;
    commune?: string | null;
  }>;
  showNurseries?: boolean;
  reforestationZones?: Array<{
    id: number;
    name?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    areaHa?: number | string | null;
    plantingYear?: number | null;
    species?: string | null;
    program?: string | null;
    region?: string | null;
    departement?: string | null;
    arrondissement?: string | null;
    commune?: string | null;
  }>;
  showReforestationZones?: boolean;
}


interface LayersRef {
  regions?: L.GeoJSON;
  departements?: L.GeoJSON;
  communes?: L.GeoJSON;
  localites?: L.LayerGroup;
  arrondissements?: L.GeoJSON;
  zics?: L.GeoJSON;
  amodiees?: L.GeoJSON;
  parcVisite?: L.GeoJSON;
  regulation?: L.GeoJSON;
  ecoZones?: L.GeoJSON;
  protectedZones?: L.GeoJSON;
  regionalAgents?: L.LayerGroup;
  alerts?: L.LayerGroup;
  huntingReports?: L.LayerGroup;
  zoneCentroids?: L.LayerGroup;
  infractionsCounts?: L.LayerGroup;
  exploitationForestiere?: L.GeoJSON;
  nurseries?: L.LayerGroup;
  reforestationZones?: L.LayerGroup;
  // Tuiles vectorielles
  zicsVectorTiles?: any;
  amodieesVectorTiles?: any;
  parcVisiteVectorTiles?: any;
  regulationVectorTiles?: any;
  protectedZonesVectorTiles?: any;
  baseOsm?: L.TileLayer;
  baseSatellite?: L.TileLayer;
  baseGoogleHybrid?: L.TileLayer;
  baseGoogleSatellite?: L.TileLayer;
  baseGooglePlan?: L.TileLayer;
  baseTopo?: L.TileLayer;
  baseOfflineOsm?: L.TileLayer;
  baseOfflineSatellite?: L.TileLayer;
}

const MapComponent = forwardRef<MapComponentHandles, MapComponentProps>(
  (props, ref) => {
    const {
      regionsGeoJSON,
      departementsGeoJSON,
      communesGeoJSON,
      localitesGeoJSON,
      arrondissementsGeoJSON,
      ecoZonesGeoJSON,
      protectedZonesGeoJSON,
      foretClasseeGeoJSON,
      reserveGeoJSON,
      parcNationalGeoJSON,
      aireCommunautaireGeoJSON,
      zoneTamponGeoJSON,
      ampGeoJSON,
      exploitationForestiereGeoJSON,
      empietementGeoJSON,
      feuxBrousseGeoJSON,
      carriereGeoJSON,
      concessionMiniereGeoJSON,
      autreGeoJSON,
      zicsGeoJSON,
      amodieesGeoJSON,
      parcVisiteGeoJSON,
      regulationGeoJSON,
      regionStatuses,
      showRegions,
      showDepartements,
      showCommunes = false,
      showLocalites = false,
      showArrondissements = false,
      useSatellite = false,
      basemap,
      showZics,
      showAmodiees,
      showParcVisite,
      showRegulation,
      showEcoZones,
      showProtectedZones,
      showRegionalAgents,
      showForetClassee,
      showReserve,
      showParcNational,
      showAireCommunautaire,
      showZoneTampon,
      showAMP,
      showExploitationForestiere,
      showEmpietement,
      showFeuxBrousse,
      showCarriere,
      showConcessionMiniere,
      showAutre,
      colorizeRegionsByStatus,
      agents,
      hideLegendForHunterGuide,
      compactControls = false,
      minimal,
      alerts,
      showAlerts,
      selectedMarkerType,
      onMarkerPlaced,
      onMarkerTypeSelected,
      showZoneCentroids,
      showHuntingReports,
      huntingReports,
      userRole,
      userRegion,
      userDepartement,
      enableHuntingReportsToggle,
      initialCenter,
      initialZoom,
      showRadiusControl,
      onRadiusChange,
      onLocationSearch,
      showInfractionsCounts,
      infractionsCountsByRegion,
      onInfractionsRegionClick,
      loadProgress,
      nurseries,
      showNurseries,
      reforestationZones,
      showReforestationZones,
    } = props;

    const mapRef = useRef<any>(null);
    const ALERTS_PANE_Z_INDEX = '900';
    const ensureAlertsPaneZIndex = () => {
      const map = mapRef.current;
      if (!map) return;
      const alertsPane = map.getPane('alertsPane');
      if (alertsPane) alertsPane.style.zIndex = ALERTS_PANE_Z_INDEX;
    };

    const computeProgressText = (value?: number): string => {
      if (typeof value !== 'number' || Number.isNaN(value)) return '';
      const clamped = Math.max(0, Math.min(100, Math.round(value)));
      if (clamped >= 100) return '';
      return `Chargement de la carte… ${clamped}%`;
    };
    const drawnItemsRef = useRef<L.FeatureGroup>(new L.FeatureGroup());
    const markersRef = useRef<L.FeatureGroup>(new L.FeatureGroup());
    const layersRef = useRef<LayersRef>({});
    const mapInitializedRef = useRef(false);
    const totalAlertsElRef = useRef<HTMLDivElement | null>(null);
    const noReportsElRef = useRef<HTMLDivElement | null>(null);
    const noReportsControlRef = useRef<L.Control | null>(null);
    const [mapReady, setMapReady] = useState(false);

    const [showDrawingTools, setShowDrawingTools] = useState(false);
    const [currentTool, setCurrentTool] = useState<string | null>(null);
    const [internalHuntingReports, setInternalHuntingReports] = useState<Array<{
      lat: number; lon: number; species?: string | null; quantity?: number | null; date?: string | null; location?: string | null; photoUrl?: string | null; region?: string | null; departement?: string | null;
    }>>([]);
    const [reportsVisible, setReportsVisible] = useState(false);

    // États pour le contrôle de rayon
    const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
    const [radiusCircle, setRadiusCircle] = useState<L.Circle | null>(null);
    // État de connectivité pour basculer le fond de carte hors ligne
    const [isOnlineMap, setIsOnlineMap] = useState<boolean>(navigator.onLine);
    // Couches sélectionnées pour surlignage (quand contrôle statut OFF)
    const selectedRegionLayerRef = useRef<L.Layer | null>(null);
    const selectedDepartementLayerRef = useRef<L.Layer | null>(null);
    const selectedCommuneLayerRef = useRef<L.Layer | null>(null);
    const selectedArrondissementLayerRef = useRef<L.Layer | null>(null);

    // Enregistrer la fonction globale de copie dans le presse-papier
    useEffect(() => {
      (window as any).copyToClipboard = (text: string, btnId: string) => {
        const showCopied = () => {
          const btn = document.getElementById(btnId);
          if (btn) {
            const originalText = btn.innerHTML;
            btn.innerHTML = '<span style="color:#10b981;font-weight:bold;font-size:10px;">Copié !</span>';
            setTimeout(() => { btn.innerHTML = originalText; }, 1500);
          }
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text)
            .then(showCopied)
            .catch(() => {
              try {
                const el = document.createElement('textarea');
                el.value = text;
                document.body.appendChild(el);
                el.select();
                document.execCommand('copy');
                document.body.removeChild(el);
                showCopied();
              } catch (_) {}
            });
        } else {
          try {
            const el = document.createElement('textarea');
            el.value = text;
            document.body.appendChild(el);
            el.select();
            document.execCommand('copy');
            document.body.removeChild(el);
            showCopied();
          } catch (_) {}
        }
      };
    }, []);

    // Nettoyer la sélection si le contrôle statut s'active
    useEffect(() => {
      if (props.colorizeRegionsByStatus) {
        try {
          if (selectedRegionLayerRef.current && layersRef.current.regions) {
            (layersRef.current.regions as any).resetStyle(selectedRegionLayerRef.current as any);
          }
          if (selectedDepartementLayerRef.current && layersRef.current.departements) {
            (layersRef.current.departements as any).resetStyle(selectedDepartementLayerRef.current as any);
          }
          if (selectedCommuneLayerRef.current && layersRef.current.communes) {
            (layersRef.current.communes as any).resetStyle(selectedCommuneLayerRef.current as any);
          }
          if (selectedArrondissementLayerRef.current && layersRef.current.arrondissements) {
            (layersRef.current.arrondissements as any).resetStyle(selectedArrondissementLayerRef.current as any);
          }
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
        selectedRegionLayerRef.current = null;
        selectedDepartementLayerRef.current = null;
        selectedCommuneLayerRef.current = null;
        selectedArrondissementLayerRef.current = null;
      }
    }, [props.colorizeRegionsByStatus]);

    // Fonction pour obtenir le SVG en fonction du type de marqueur
    const getMarkerSvg = (type: string): string => {
      if (type === 'sight') {
        return `
          <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/>
            <circle cx="12" cy="12" r="3" fill="currentColor"/>
            <line x1="12" y1="2" x2="12" y2="4" stroke="currentColor" stroke-width="2"/>
            <line x1="12" y1="20" x2="12" y2="22" stroke="currentColor" stroke-width="2"/>
            <line x1="2" y1="12" x2="4" y2="12" stroke="currentColor" stroke-width="2"/>
            <line x1="20" y1="12" x2="22" y2="12" stroke="currentColor" stroke-width="2"/>
          </svg>
        `;
      }

      // Icônes par défaut pour les autres types
      const icons: Record<string, string> = {
        'village': `<path d="M12 3L4 9v12h16V9l-8-6zm0 2.5l6 4.5v1H6v-1l6-4.5zM6 18v-6h12v6H6z"/>`,
        'city': `<path d="M17.5 15.5V9c0-3.07-2.13-5.64-5-6.32V3.5c0-.83-.67-1.5-1.5-1.5S9 2.67 9 3.5v.18c-2.87.68-5 3.25-5 6.32v6.5l-2 1.5v.5h15v-.5l-2-1.5z"/>`,
        'water': `<path d="M12 20c-3.31 0-6-2.69-6-6 0-4 6-10.75 6-10.75S18 10 18 14c0 3.31-2.69 6-6 6zm0-15.39C10.8 6.46 8 11.27 8 14c0 2.21 1.79 4 4 4s4-1.79 4-4c0-2.73-2.8-7.54-4-9.39z"/>`,
        'forest': `<path d="M16 12l3 8H5l3-8 3 2 2-2 3-2z"/><path d="M12 2L8 12l4-2 4 2-4-10z"/>`,
        'field': `<path d="M12 2L4 22h16L12 2z"/><path d="M12 2v20l8-10-8-10z"/>`,
        'livestock': `<path d="M12 5.5A2.5 2.5 0 0 1 14.5 8a2.5 2.5 0 0 1-2.5 2.5A2.5 2.5 0 0 1 9.5 8 2.5 2.5 0 0 1 12 5.5z"/><path d="M16.5 16v1c0 1.1-.9 2-2 2h-5c-1.1 0-2-.9-2-2v-1h9z"/><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>`,
      };

      return `
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
          ${icons[type] || icons['village']}
        </svg>
      `;
    };

    // Fonction utilitaire pour obtenir le nom du marqueur
    const getMarkerName = (type: string): string => {
      const names: Record<string, string> = {
        'village': 'Village',
        'city': 'Ville',
        'water': 'Point d\'Eau',
        'forest': 'Forêt',
        'field': 'Champ',
        'livestock': 'Élevage',
        'sight': 'Zone de tir',
      };
      return names[type] || 'Marqueur';
    };

    // Fonction pour créer une icône de pin colorée pour les centroïdes de zones
    const createZoneCentroidIcon = (color: string): L.DivIcon => {
      const svgIcon = `
        <svg width="32" height="32" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"
                fill="${color}" stroke="#fff" stroke-width="0.5"/>
        </svg>
      `;
      return L.divIcon({
        className: 'zone-centroid-marker',
        html: svgIcon,
        iconSize: [32, 32],
        iconAnchor: [16, 32],
        popupAnchor: [0, -32]
      });
    };

    // Handlers pour le contrôle de rayon
    const handleRadiusChange = (radius: number) => {
      const map = mapRef.current;
      if (!map) return;

      // Supprimer l'ancien cercle s'il existe
      if (radiusCircle) {
        map.removeLayer(radiusCircle);
      }

      // Créer un nouveau cercle
      const center = map.getCenter();
      const radiusMeters = radius * 1000;
      const newCircle = L.circle(center, {
        radius: radiusMeters,
        fillColor: '#3b82f6',
        fillOpacity: 0.1,
        color: '#3b82f6',
        weight: 2,
        dashArray: '5, 5'
      });

      newCircle.addTo(map);
      setRadiusCircle(newCircle);

      // Ajuster la vue pour montrer le cercle
      const bounds = newCircle.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [20, 20] });
      }

      // Appeler le callback parent si fourni
      if (props.onRadiusChange) {
        props.onRadiusChange(radius);
      }
    };

    const handleLocationSearch = async (query: string) => {
      const map = mapRef.current;
      if (!map || !query.trim()) return;

      try {
        // Utiliser le géocodeur Nominatim pour la recherche
        const response = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=sn&limit=1`
        );
        const results = await response.json();

        if (results && results.length > 0) {
          const result = results[0];
          const lat = parseFloat(result.lat);
          const lon = parseFloat(result.lon);

          if (isFinite(lat) && isFinite(lon)) {
            map.setView([lat, lon], 13);

            // Ajouter un marqueur temporaire
            const marker = L.marker([lat, lon], {
              icon: L.divIcon({
                html: `<div style="background: #ef4444; color: white; padding: 4px 8px; border-radius: 4px; font-size: 12px; white-space: nowrap;">${result.display_name}</div>`,
                className: 'search-result-marker',
                iconSize: [200, 30],
                iconAnchor: [100, 15]
              })
            });

            marker.addTo(map);

            // Supprimer le marqueur après 5 secondes
            setTimeout(() => {
              map.removeLayer(marker);
            }, 5000);
          }
        }

        // Appeler le callback parent si fourni
        if (props.onLocationSearch) {
          props.onLocationSearch(query);
        }
      } catch (error) {
        console.error('Erreur lors de la recherche:', error);
      }
    };

    // Détecter les changements de taille d'écran
    useEffect(() => {
      const handleResize = () => {
        setIsMobile(window.innerWidth <= 768);
      };

      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Détection de la connectivité internet pour la carte hors ligne
    useEffect(() => {
      const goOnline = () => setIsOnlineMap(true);
      const goOffline = () => setIsOnlineMap(false);
      window.addEventListener('online', goOnline);
      window.addEventListener('offline', goOffline);
      return () => {
        window.removeEventListener('online', goOnline);
        window.removeEventListener('offline', goOffline);
      };
    }, []);

    // Basemap switcher when toggle/basemap changes OR connectivity changes
    const effectiveBasemap: MapBasemapId = basemap || (useSatellite ? 'satellite' : 'osm');
    useEffect(() => {
      const map = mapRef.current;
      const lr = layersRef.current;
      if (!map || !lr.baseOsm || !lr.baseSatellite) return;

      const allBaseLayers = [
        lr.baseOsm,
        lr.baseSatellite,
        lr.baseGoogleHybrid,
        lr.baseGoogleSatellite,
        lr.baseGooglePlan,
        lr.baseTopo,
        lr.baseOfflineOsm,
        lr.baseOfflineSatellite,
      ];
      for (const layer of allBaseLayers) {
        if (layer && map.hasLayer(layer)) map.removeLayer(layer);
      }

      const meta = MAP_BASEMAP_OPTIONS.find((o) => o.id === effectiveBasemap) || MAP_BASEMAP_OPTIONS[4];
      // Couche hors ligne instantanée en arrière-plan
      if (meta.isSatelliteLike && lr.baseOfflineSatellite) {
        lr.baseOfflineSatellite.addTo(map);
      } else if (lr.baseOfflineOsm) {
        lr.baseOfflineOsm.addTo(map);
      }

      // Couche en ligne sélectionnée
      if (isOnlineMap) {
        const layerById: Record<MapBasemapId, L.TileLayer | undefined> = {
          osm: lr.baseOsm,
          satellite: lr.baseSatellite,
          google_hybrid: lr.baseGoogleHybrid,
          google_satellite: lr.baseGoogleSatellite,
          google_plan: lr.baseGooglePlan,
          topo: lr.baseTopo,
        };
        (layerById[effectiveBasemap] || lr.baseOsm).addTo(map);
      }

      const targetMaxZoom = isOnlineMap ? meta.maxZoom : (meta.isSatelliteLike ? 17 : 18);
      map.setMaxZoom(targetMaxZoom);
      if (map.getZoom() > targetMaxZoom) {
        map.setZoom(targetMaxZoom);
      }
    }, [effectiveBasemap, isOnlineMap]);

    useImperativeHandle(ref, () => ({
      getMapCenter: () => {
        if (mapRef.current) {
          return mapRef.current.getCenter();
        }
        return null;
      },
      getMapView: () => {
        if (!mapRef.current) return null;
        const c = mapRef.current.getCenter();
        return { center: [c.lat, c.lng] as [number, number], zoom: mapRef.current.getZoom() };
      },
      fitHuntingReportsBounds: () => {
        const map = mapRef.current;
        if (!map) return;
        const group = layersRef.current.huntingReports;
        if (!group) return;
        const latlngs: L.LatLng[] = [];
        (group.getLayers() as any[]).forEach((layer: any) => {
          if (layer.getLatLng) {
            latlngs.push(layer.getLatLng());
          } else if (layer.getLatLngs) {
            const arr = layer.getLatLngs();
            if (Array.isArray(arr)) {
              arr.flat(Infinity).forEach((pt: any) => {
                if (pt && pt.lat && pt.lng) latlngs.push(pt);
              });
            }
          }
        });
        if (latlngs.length > 0) {
          map.fitBounds(L.latLngBounds(latlngs), { padding: [40, 40], maxZoom: 10 });
        }
      },
      fitRadiusKm: (km: number) => {
        const map = mapRef.current;
        if (!map) return;
        try {
          const center = map.getCenter();
          const radiusMeters = Math.max(0, km) * 1000;
          const circle = L.circle(center, { radius: radiusMeters });
          const bounds = circle.getBounds();
          if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [24, 24] });
          }
        } catch (e) {
          console.warn('[MapComponent] fitRadiusKm failed:', e);
        }
      },
      focusLocation: (lat: number, lon: number, label?: string, zoom = 13) => {
        const map = mapRef.current;
        if (!map || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
        try {
          map.setView([lat, lon], Math.min(zoom, map.getMaxZoom() || 18), { animate: true });
          const prevPin = (map as any).__sigSearchPin as L.Layer | undefined;
          if (prevPin && map.hasLayer(prevPin)) map.removeLayer(prevPin);
          const sz = 26;
          const bluePinIcon = L.divIcon({
            className: '',
            html: `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));"><path d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.9 12 22.5 12 22.5C12 22.5 19.5 14.9 19.5 9.5C19.5 5.36 16.14 2 12 2Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.8"/><circle cx="12" cy="9.5" r="3" fill="#ffffff"/></svg>`,
            iconSize: [sz, sz],
            iconAnchor: [sz / 2, sz],
            popupAnchor: [0, -sz + 2],
          });
          const pin = L.marker([lat, lon], { icon: bluePinIcon }).addTo(map);
          pin.bindPopup(`<strong>Point GPS</strong><br/>${lat.toFixed(5)}, ${lon.toFixed(5)}`).openPopup();
          (map as any).__sigSearchPin = pin;
        } catch (e) {
          console.warn('[MapComponent] focusLocation failed:', e);
        }
      },
      zoomToGeoJson: (geojson: GeoJSON.FeatureCollection) => {
        const map = mapRef.current;
        if (!map || !geojson?.features?.length) return;
        try {
          const temp = L.geoJSON(geojson as any);
          const bounds = temp.getBounds();
          if (bounds && bounds.isValid()) {
            map.fitBounds(bounds, { padding: [55, 55], maxZoom: 16, animate: true });
          }
        } catch (e) {
          console.warn('[MapComponent] zoomToGeoJson failed:', e);
        }
      },
    }));

    // Rendu dynamique des couches de travail SIG (SHP / KML / KMZ / Résultats + surbrillance jaune QGIS + sélection directe)
    const sigWorkGroupRef = useRef<L.LayerGroup | null>(null);
    const sigSvgRendererRef = useRef<L.SVG | null>(null);
    const sigSlotRenderersRef = useRef<Map<number, L.SVG>>(new Map());
    const sigSelectModeRef = useRef<boolean>(false);
    const onSigFeatureClickRef = useRef<MapComponentProps['onSigFeatureClick']>(undefined);
    const lastZoomedSigHighlightRef = useRef<string>('');

    useEffect(() => {
      sigSelectModeRef.current = Boolean((props as any).sigSelectMode);
      onSigFeatureClickRef.current = (props as any).onSigFeatureClick;
      const mapEl = mapRef.current?.getContainer();
      if (mapEl) {
        mapEl.style.cursor = sigSelectModeRef.current ? 'crosshair' : '';
      }
      return () => {
        if (mapEl && sigSelectModeRef.current) {
          mapEl.style.cursor = '';
        }
      };
    }, [(props as any).sigSelectMode, (props as any).onSigFeatureClick, mapReady]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      if (!map.getPane('sigWorkPane')) {
        map.createPane('sigWorkPane');
      }
      const sigPaneEl = map.getPane('sigWorkPane');
      if (sigPaneEl) {
        sigPaneEl.style.zIndex = '654';
        sigPaneEl.style.pointerEvents = 'auto';
      }
      if (!sigSvgRendererRef.current) {
        sigSvgRendererRef.current = L.svg({ pane: 'sigWorkPane' });
      }
      if (!map.hasLayer(sigSvgRendererRef.current)) {
        sigSvgRendererRef.current.addTo(map);
      }
      if (sigWorkGroupRef.current && map.hasLayer(sigWorkGroupRef.current)) {
        map.removeLayer(sigWorkGroupRef.current);
      }
      const list = (props as any).sigWorkLayers as MapComponentProps['sigWorkLayers'];
      const highlight = (props as any).sigHighlight as MapComponentProps['sigHighlight'];
      const selectMode = Boolean((props as any).sigSelectMode);
      const activeLayerId = (props as any).sigActiveLayerId as number | null | undefined;
      if (!Array.isArray(list) || list.length === 0) {
        sigWorkGroupRef.current = null;
        return;
      }

      // Injecter/mettre à jour les motifs vectoriels SVG (hachures, croix, points, verdure) dans le SVG de sigWorkPane
      const svgEl = (sigSvgRendererRef.current as any)?._container as SVGSVGElement | undefined;
      const patternUrlByLayer = new Map<number, string>();
      if (svgEl) {
        const SVG_NS = 'http://www.w3.org/2000/svg';
        let defs = svgEl.querySelector('defs[data-sig-patterns="1"]') as SVGDefsElement | null;
        if (!defs) {
          defs = document.createElementNS(SVG_NS, 'defs');
          defs.setAttribute('data-sig-patterns', '1');
          svgEl.insertBefore(defs, svgEl.firstChild);
        }
        defs.innerHTML = '';
        for (const wl of list) {
          const pat = wl.fillPattern || 'solid';
          if (pat === 'solid' || pat === 'outline') continue;
          const color = wl.color || '#dc2626';
          const safeId = `sig-pat-${String(wl.id).replace(/[^a-zA-Z0-9_-]/g, 'm')}-${pat}`;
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
            const line = document.createElementNS(SVG_NS, 'line');
            line.setAttribute('x1', '0');
            line.setAttribute('y1', '0');
            line.setAttribute('x2', '0');
            line.setAttribute('y2', '8');
            line.setAttribute('stroke', color);
            line.setAttribute('stroke-width', '2.2');
            patternEl.appendChild(bg);
            patternEl.appendChild(line);
          } else if (pat === 'cross') {
            patternEl.setAttribute('width', '10');
            patternEl.setAttribute('height', '10');
            const bg = document.createElementNS(SVG_NS, 'rect');
            bg.setAttribute('width', '10');
            bg.setAttribute('height', '10');
            bg.setAttribute('fill', color);
            bg.setAttribute('fill-opacity', '0.10');
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', 'M2.5 5H7.5M5 2.5V7.5');
            path.setAttribute('stroke', color);
            path.setAttribute('stroke-width', '1.5');
            path.setAttribute('stroke-linecap', 'round');
            patternEl.appendChild(bg);
            patternEl.appendChild(path);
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
            tuft.setAttribute('stroke-linecap', 'round');
            patternEl.appendChild(bg);
            patternEl.appendChild(tuft);
          }
          defs.appendChild(patternEl);
          patternUrlByLayer.set(wl.id, `url(#${safeId})`);
        }
      }

      const group = L.layerGroup();
      const highlightBounds: L.LatLngBounds[] = [];

      // Ordre d'empilement QGIS : la couche du haut de la liste (index 0) est dessinée AU-DESSUS.
      // En mode sélection, la couche active est toujours placée tout au-dessus et seule interactive.
      const ordered = [...list].reverse();
      if (selectMode && activeLayerId != null) {
        ordered.sort((a, b) => (a.id === activeLayerId ? 1 : b.id === activeLayerId ? -1 : 0));
      }
      const hasVisibleActiveLayer =
        activeLayerId != null && list.some((l) => l.id === activeLayerId && l.isVisible && (l.geojson?.features?.length || 0) > 0);

      for (let slotIdx = 0; slotIdx < ordered.length; slotIdx++) {
        const wl = ordered[slotIdx];
        if (!wl.isVisible || !wl.geojson?.features?.length) continue;

        // Pane dédiée par niveau d'empilement (zIndex 655..698) pour garantir l'ordre exact QGIS entre Points, Lignes et Polygones
        const slotPaneName = `sigWorkSlot_${slotIdx}`;
        if (!map.getPane(slotPaneName)) {
          map.createPane(slotPaneName);
        }
        const slotPaneEl = map.getPane(slotPaneName);
        if (slotPaneEl) {
          slotPaneEl.style.zIndex = String(Math.min(698, 655 + slotIdx));
          slotPaneEl.style.pointerEvents = 'auto';
        }
        let slotRenderer = sigSlotRenderersRef.current.get(slotIdx);
        if (!slotRenderer) {
          slotRenderer = L.svg({ pane: slotPaneName });
          sigSlotRenderersRef.current.set(slotIdx, slotRenderer);
        }
        if (!map.hasLayer(slotRenderer)) {
          slotRenderer.addTo(map);
        }

        const isTargetForSelect = !selectMode || !hasVisibleActiveLayer || wl.id === activeLayerId;
        const hlSet =
          highlight && highlight.layerId === wl.id && Array.isArray(highlight.featureIndices)
            ? new Set(highlight.featureIndices)
            : null;
        const indexedGeo = sanitizeFeatureCollectionForLeaflet({
          type: 'FeatureCollection',
          features: wl.geojson.features.map((f, idx) => ({
            ...f,
            properties: { ...(f.properties || {}), __sigIdx: idx },
          })),
        });
        if (indexedGeo.features.length === 0) continue;
        const pat = wl.fillPattern || 'solid';
        const patUrl = patternUrlByLayer.get(wl.id);
        const layer = L.geoJSON(indexedGeo as any, {
          pane: slotPaneName,
          interactive: isTargetForSelect,
          bubblingMouseEvents: !selectMode,
          style: (feature) => {
            const idx = Number((feature?.properties as any)?.__sigIdx ?? -1);
            const isHl = Boolean(hlSet && hlSet.has(idx));
            if (isHl) {
              return {
                renderer: slotRenderer,
                pane: slotPaneName,
                interactive: isTargetForSelect,
                bubblingMouseEvents: !selectMode,
                color: '#ca8a04',
                weight: 4,
                fillColor: '#facc15',
                fillOpacity: 0.68,
              };
            }
            const fProps = (feature?.properties || {}) as Record<string, any>;
            const featColor =
              typeof fProps.__sigColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(fProps.__sigColor)
                ? fProps.__sigColor
                : wl.color || '#dc2626';
            const featFillOpRaw = fProps.__sigFillOpacity !== undefined ? Number(fProps.__sigFillOpacity) : NaN;
            const hasFeatFillOp = Number.isFinite(featFillOpRaw);
            if (pat === 'outline' || (hasFeatFillOp && featFillOpRaw === 0)) {
              return {
                renderer: slotRenderer,
                pane: slotPaneName,
                interactive: isTargetForSelect,
                bubblingMouseEvents: !selectMode,
                color: featColor,
                weight: 2.8,
                fill: true,
                fillColor: featColor,
                fillOpacity: 0.01,
              };
            }
            if (patUrl && !fProps.__sigColor) {
              return {
                renderer: slotRenderer,
                pane: slotPaneName,
                interactive: isTargetForSelect,
                bubblingMouseEvents: !selectMode,
                color: featColor,
                weight: 2.5,
                fillColor: patUrl,
                fillOpacity: 0.92,
              };
            }
            return {
              renderer: slotRenderer,
              pane: slotPaneName,
              interactive: isTargetForSelect,
              bubblingMouseEvents: !selectMode,
              color: featColor,
              weight: 2.5,
              fillColor: featColor,
              fillOpacity: hasFeatFillOp
                ? featFillOpRaw
                : Number.isFinite(wl.fillOpacity)
                  ? wl.fillOpacity
                  : 0.32,
            };
          },
          pointToLayer: (feature, latlng) => {
            const fProps = (feature?.properties || {}) as Record<string, any>;
            const idx = Number(fProps.__sigIdx ?? -1);
            const isHl = Boolean(hlSet && hlSet.has(idx));
            const sym = wl.pointSymbol || 'dot';
            const featColor =
              typeof fProps.__sigColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(fProps.__sigColor)
                ? fProps.__sigColor
                : wl.color || '#dc2626';
            const fill = isHl ? '#facc15' : featColor;
            const stroke = isHl ? '#ca8a04' : '#ffffff';
            const baseSize = Number.isFinite(wl.pointSize) ? Number(wl.pointSize) : 14;

            // Utiliser un L.marker SVG plein pour TOUS les symboles de point (y compris 'dot')
            // afin que L.geoJSON.style() (destiné aux polygones) ne puisse jamais écraser fillOpacity par 0.32
            const sz = (sym === 'pin' ? baseSize + 10 : sym === 'dot' ? baseSize + 2 : baseSize + 4) + (isHl ? 5 : 0);
            let innerSvg = '';
            if (sym === 'dot') {
              innerSvg = `<circle cx="12" cy="12" r="8.2" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`;
            } else if (sym === 'pin') {
              innerSvg = `<path d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.9 12 22.5 12 22.5C12 22.5 19.5 14.9 19.5 9.5C19.5 5.36 16.14 2 12 2Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="9.5" r="3" fill="${stroke}"/>`;
            } else if (sym === 'target') {
              innerSvg = `<circle cx="12" cy="12" r="7.5" fill="${fill}" fill-opacity="0.22" stroke="${fill}" stroke-width="2"/><path d="M12 2.5V6.5M12 17.5V21.5M2.5 12H6.5M17.5 12H21.5" stroke="${fill}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`;
            } else if (sym === 'diamond') {
              innerSvg = `<polygon points="12,2.5 21.5,12 12,21.5 2.5,12" fill="${fill}" stroke="${stroke}" stroke-width="1.9" stroke-linejoin="round"/>`;
            } else if (sym === 'triangle') {
              innerSvg = `<polygon points="12,3 21.5,20 2.5,20" fill="${fill}" stroke="${stroke}" stroke-width="1.9" stroke-linejoin="round"/>`;
            } else {
              innerSvg = `<polygon points="12,2.2 14.9,8.4 21.6,9.2 16.6,13.9 17.9,20.6 12,17.3 6.1,20.6 7.4,13.9 2.4,9.2 9.1,8.4" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
            }
            const html = `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));">${innerSvg}</svg>`;
            return L.marker(latlng, {
              pane: slotPaneName,
              interactive: isTargetForSelect,
              bubblingMouseEvents: !selectMode,
              icon: L.divIcon({
                className: '',
                html,
                iconSize: [sz, sz],
                iconAnchor: sym === 'pin' ? [sz / 2, sz] : [sz / 2, sz / 2],
              }),
            });
          },
          onEachFeature: (feature, leafletLayer) => {
            const rawProps = (feature?.properties || {}) as Record<string, any>;
            const idx = Number(rawProps.__sigIdx ?? -1);
            if (hlSet && hlSet.has(idx) && typeof (leafletLayer as any).getBounds === 'function') {
              try {
                const b = (leafletLayer as any).getBounds();
                if (b && b.isValid()) highlightBounds.push(b);
              } catch {}
            } else if (hlSet && hlSet.has(idx) && typeof (leafletLayer as any).getLatLng === 'function') {
              try {
                const ll = (leafletLayer as any).getLatLng();
                if (ll) highlightBounds.push(L.latLngBounds([ll, ll]));
              } catch {}
            }
            const cleanEntries = Object.entries(rawProps).filter(([k]) => k !== '__sigIdx');
            const lblKey = wl.labelField && rawProps[wl.labelField] !== undefined ? wl.labelField : cleanEntries[0]?.[0];
            const cleanLayerName = repairMojibakeText(wl.name);
            const lblVal = repairMojibakeText(lblKey ? String(rawProps[lblKey] ?? '') : cleanLayerName);
            if (wl.showLabels && lblVal) {
              leafletLayer.bindTooltip(lblVal, { permanent: true, direction: 'center', className: 'text-[11px] font-bold' });
            }
            if (selectMode) {
              if (isTargetForSelect) {
                leafletLayer.on('click', (ev: any) => {
                  if (ev?.originalEvent) {
                    L.DomEvent.stop(ev.originalEvent);
                  }
                  L.DomEvent.stopPropagation(ev);
                  const multi = Boolean(ev?.originalEvent?.shiftKey || ev?.originalEvent?.ctrlKey || ev?.originalEvent?.metaKey);
                  onSigFeatureClickRef.current?.(wl.id, idx, multi);
                });
              }
            } else {
              const rows = cleanEntries
                .slice(0, 8)
                .map(([k, v]) => `<div><strong>${repairMojibakeText(k)}:</strong> ${repairMojibakeText(String(v ?? '-'))}</div>`)
                .join('');
              leafletLayer.bindPopup(
                `<div style="font-size:12px;max-width:240px;">
                  <div style="font-weight:700;color:${wl.color || '#dc2626'};margin-bottom:4px;">${cleanLayerName}</div>
                  <div style="font-size:11px;color:#475569;margin-bottom:4px;">${wl.surfaceHa.toLocaleString('fr-FR')} ha - ${wl.perimeterKm.toLocaleString('fr-FR')} km</div>
                  ${rows}
                </div>`
              );
            }
          },
        });
        layer.addTo(group);
      }
      group.addTo(map);
      sigWorkGroupRef.current = group;

      const hlKey = highlight ? `${highlight.layerId}:${[...highlight.featureIndices].sort((a, b) => a - b).join(',')}` : '';
      if (!hlKey) {
        lastZoomedSigHighlightRef.current = '';
      } else if (highlight?.shouldZoom !== false && highlightBounds.length > 0 && lastZoomedSigHighlightRef.current !== hlKey) {
        lastZoomedSigHighlightRef.current = hlKey;
        try {
          const combined = highlightBounds.reduce(
            (acc, b) => acc.extend(b),
            L.latLngBounds(highlightBounds[0].getSouthWest(), highlightBounds[0].getNorthEast())
          );
          if (combined.isValid()) {
            map.fitBounds(combined, { padding: [60, 60], maxZoom: 15, animate: true });
          }
        } catch {}
      }

      return () => {
        if (sigWorkGroupRef.current && map.hasLayer(sigWorkGroupRef.current)) {
          map.removeLayer(sigWorkGroupRef.current);
        }
      };
    }, [(props as any).sigWorkLayers, (props as any).sigHighlight, (props as any).sigSelectMode, (props as any).sigActiveLayerId, mapReady]);

    // Mode dessin / numérisation SIG interactif (Point, Ligne, Polygone avec aperçu temps réel façon QGIS)
    const sigDrawGroupRef = useRef<L.LayerGroup | null>(null);
    const sigDrawRubberRef = useRef<L.Polyline | null>(null);
    const onSigDrawAddPointRef = useRef<MapComponentProps['onSigDrawAddPoint']>(undefined);
    onSigDrawAddPointRef.current = (props as any).onSigDrawAddPoint;

    useEffect(() => {
      const map = mapRef.current;
      const drawSession = (props as any).sigDrawSession as MapComponentProps['sigDrawSession'];
      if (!map) return;

      if (sigDrawGroupRef.current && map.hasLayer(sigDrawGroupRef.current)) {
        map.removeLayer(sigDrawGroupRef.current);
        sigDrawGroupRef.current = null;
      }
      if (sigDrawRubberRef.current && map.hasLayer(sigDrawRubberRef.current)) {
        map.removeLayer(sigDrawRubberRef.current);
        sigDrawRubberRef.current = null;
      }

      if (!drawSession) return;

      if (!map.getPane('sigDrawPane')) {
        map.createPane('sigDrawPane');
      }
      const drawPaneEl = map.getPane('sigDrawPane');
      if (drawPaneEl) {
        drawPaneEl.style.zIndex = '710';
        drawPaneEl.style.pointerEvents = 'none';
      }

      const mapEl = map.getContainer();
      const prevCursor = mapEl.style.cursor;
      mapEl.style.cursor = 'crosshair';

      const panesToMute: Array<{ el: HTMLElement; prev: string }> = [];
      const allPanes = map.getPanes() as Record<string, HTMLElement | undefined>;
      for (const [paneName, paneEl] of Object.entries(allPanes)) {
        if (
          paneEl &&
          (paneName === 'overlayPane' ||
            paneName === 'markerPane' ||
            paneName === 'sigWorkPane' ||
            paneName.startsWith('sigWorkSlot_'))
        ) {
          panesToMute.push({ el: paneEl, prev: paneEl.style.pointerEvents });
          paneEl.style.pointerEvents = 'none';
        }
      }

      const wasDblClickEnabled = map.doubleClickZoom.enabled();
      if (wasDblClickEnabled) map.doubleClickZoom.disable();

      const group = L.layerGroup();
      const { mode, points, color } = drawSession;
      const strokeColor = color || '#0b5d3f';

      if (mode === 'polygon' && points.length >= 3) {
        L.polygon(points, {
          pane: 'sigDrawPane',
          color: strokeColor,
          weight: 2.5,
          fillColor: strokeColor,
          fillOpacity: 0.25,
          interactive: false,
        }).addTo(group);
      } else if ((mode === 'line' || mode === 'polygon') && points.length >= 2) {
        L.polyline(points, {
          pane: 'sigDrawPane',
          color: strokeColor,
          weight: 3,
          dashArray: mode === 'polygon' ? '6 4' : undefined,
          interactive: false,
        }).addTo(group);
      } else if (mode === 'point' && points.length >= 3) {
        // Aperçu discret de l'enveloppe si l'utilisateur choisit "Fermer en polygone"
        L.polygon(points, {
          pane: 'sigDrawPane',
          color: strokeColor,
          weight: 1.5,
          dashArray: '5 5',
          fillColor: strokeColor,
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(group);
      }

      points.forEach(([lat, lon], idx) => {
        const marker = L.circleMarker([lat, lon], {
          pane: 'sigDrawPane',
          radius: mode === 'point' ? 6.5 : 5,
          color: '#ffffff',
          weight: 2,
          fillColor: strokeColor,
          fillOpacity: 1,
          interactive: false,
        });
        marker.bindTooltip(mode === 'point' ? `P${idx + 1}` : `${idx + 1}`, {
          permanent: true,
          direction: 'top',
          offset: [0, -6],
          className: 'scodi-sig-label-tooltip',
        });
        marker.addTo(group);
      });

      group.addTo(map);
      sigDrawGroupRef.current = group;

      const onMapClick = (e: L.LeafletMouseEvent) => {
        const lat = Number(e.latlng.lat.toFixed(6));
        const lon = Number(e.latlng.lng.toFixed(6));
        const last = points[points.length - 1];
        if (last && Math.abs(last[0] - lat) < 1e-6 && Math.abs(last[1] - lon) < 1e-6) {
          return;
        }
        onSigDrawAddPointRef.current?.(lat, lon);
      };

      const onMouseMove = (e: L.LeafletMouseEvent) => {
        if (mode === 'point' || points.length === 0) return;
        const last = points[points.length - 1];
        const previewCoords: Array<[number, number]> =
          mode === 'polygon' && points.length >= 2
            ? [last, [e.latlng.lat, e.latlng.lng], points[0]]
            : [last, [e.latlng.lat, e.latlng.lng]];
        if (!sigDrawRubberRef.current) {
          sigDrawRubberRef.current = L.polyline(previewCoords, {
            pane: 'sigDrawPane',
            color: strokeColor,
            weight: 2,
            dashArray: '5 5',
            opacity: 0.8,
            interactive: false,
          }).addTo(map);
        } else {
          sigDrawRubberRef.current.setLatLngs(previewCoords);
        }
      };

      map.on('click', onMapClick);
      map.on('mousemove', onMouseMove);

      return () => {
        map.off('click', onMapClick);
        map.off('mousemove', onMouseMove);
        mapEl.style.cursor = prevCursor;
        for (const item of panesToMute) {
          item.el.style.pointerEvents = item.prev;
        }
        if (wasDblClickEnabled) map.doubleClickZoom.enable();
        if (sigDrawGroupRef.current && map.hasLayer(sigDrawGroupRef.current)) {
          map.removeLayer(sigDrawGroupRef.current);
          sigDrawGroupRef.current = null;
        }
        if (sigDrawRubberRef.current && map.hasLayer(sigDrawRubberRef.current)) {
          map.removeLayer(sigDrawRubberRef.current);
          sigDrawRubberRef.current = null;
        }
      };
    }, [(props as any).sigDrawSession, mapReady]);

    useEffect(() => {
      const existingMap = mapRef.current;
      if (existingMap || mapInitializedRef.current) return;

      const southWest = L.latLng(12.0, -18.0); // Lat, Lng
      const northEast = L.latLng(17.0, -11.0); // Lat, Lng
      const bounds = L.latLngBounds(southWest, northEast);

      // Configuration de la carte avec des options compatibles TypeScript
      const map = L.map('map', {
        maxBounds: bounds,
        maxBoundsViscosity: 0.8,
        minZoom: 7,
        maxZoom: 22,
        zoom: 7,
        center: [14.5, -14.45],
        // Options de contrôle
        zoomControl: false, // On l'ajoutera manuellement après
        // Options d'interaction
        dragging: true,
        touchZoom: true,
        scrollWheelZoom: true,
        doubleClickZoom: true,
        boxZoom: true,
        keyboard: true
      });

      // Contrôles de zoom en bas supprimés
      // L.control.zoom({ position: 'bottomleft' }).addTo(map);
      // Ajuster la vue: si initialCenter fourni, l'utiliser; sinon, vue Sénégal
      if (Array.isArray((props as any).initialCenter) && (props as any).initialCenter.length === 2) {
        const center = (props as any).initialCenter as [number, number];
        const zoom = Number((props as any).initialZoom ?? 14);
        map.setView(center, isFinite(zoom) ? zoom : 14, { animate: false });
      } else {
        map.setView([14.5, -14.45], 7, { animate: false });
      }
      mapRef.current = map;

      // Ajouter le FeatureGroup pour les marqueurs utilisateur à la carte
      if (markersRef.current) {
        markersRef.current.addTo(map);
      }

      // Pane et calque pour les alertes (PRIORITAIRE sur toutes les autres couches)
      if (!props.minimal) {
        map.createPane('alertsPane');
        map.getPane('alertsPane')!.style.zIndex = ALERTS_PANE_Z_INDEX; // Aligné sur la couche infractions
        if (!layersRef.current.alerts) {
          layersRef.current.alerts = L.layerGroup([], { pane: 'alertsPane' as any });
        }
        layersRef.current.alerts.addTo(map);
      }

      // Couche en ligne OSM (jusqu'à échelle 5m = zoom 22, tuiles natives jusqu'à 19)
      const osmLayer = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          minZoom: 5,
          maxNativeZoom: 19,
          maxZoom: 22,
          attribution: '© OpenStreetMap contributors',
          zIndex: 2,
          crossOrigin: true
        }
      );

      // Couche en ligne Satellite (limitée à 100m = zoom 17)
      const satelliteLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          minZoom: 5,
          maxZoom: 17, // Limité à 100m
          attribution: '© Esri',
          zIndex: 2,
          crossOrigin: true
        }
      );

      layersRef.current.baseOsm = osmLayer;
      layersRef.current.baseSatellite = satelliteLayer;

      // Fonds Google & Topographique (sélecteur Fond de carte)
      layersRef.current.baseGoogleHybrid = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        {
          minZoom: 5,
          maxZoom: 20,
          subdomains: ['0', '1', '2', '3'],
          attribution: '© Google',
          zIndex: 2,
          crossOrigin: true,
        }
      );
      layersRef.current.baseGoogleSatellite = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
        {
          minZoom: 5,
          maxZoom: 20,
          subdomains: ['0', '1', '2', '3'],
          attribution: '© Google',
          zIndex: 2,
          crossOrigin: true,
        }
      );
      layersRef.current.baseGooglePlan = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
        {
          minZoom: 5,
          maxZoom: 20,
          subdomains: ['0', '1', '2', '3'],
          attribution: '© Google',
          zIndex: 2,
          crossOrigin: true,
        }
      );
      layersRef.current.baseTopo = L.tileLayer(
        'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
        {
          minZoom: 5,
          maxNativeZoom: 17,
          maxZoom: 17,
          attribution: '© OpenTopoMap',
          zIndex: 2,
          crossOrigin: true,
        }
      );

      // Couche hors ligne : Tuiles OSM
      const offlineOsmLayer = L.tileLayer('/tiles/osm/{z}/{x}/{y}.png', {
        minZoom: 5,
        maxNativeZoom: 9,
        maxZoom: 18,
        zIndex: 1
        // PAS de crossOrigin: true pour les fichiers locaux !
      });
      layersRef.current.baseOfflineOsm = offlineOsmLayer;

      // Couche hors ligne : Tuiles Satellite
      const offlineSatelliteLayer = L.tileLayer('/tiles/satellite/{z}/{x}/{y}.png', {
        minZoom: 5,
        maxNativeZoom: 9,
        maxZoom: 17, // Limité à 100m
        zIndex: 1
      });
      layersRef.current.baseOfflineSatellite = offlineSatelliteLayer;

      // Choix initial du fond de carte
      if (useSatellite) {
        offlineSatelliteLayer.addTo(map);
      } else {
        offlineOsmLayer.addTo(map);
      }
      
      if (navigator.onLine) {
        if (useSatellite) {
          satelliteLayer.addTo(map);
        } else {
          osmLayer.addTo(map);
        }
      }
      map.setMaxZoom(useSatellite ? 17 : (navigator.onLine ? 22 : 18));

      // Pane pour les zones protégées
      map.createPane('protectedZonesPane');
      map.getPane('protectedZonesPane')!.style.zIndex = '625'; // Above ecoZones, below amodiees/zics

      map.createPane('amodieesPane');
      map.getPane('amodieesPane')!.style.zIndex = '630'; // Above ecoZones

      map.createPane('zicsPane');
      map.getPane('zicsPane')!.style.zIndex = '630'; // Same level as amodiees, above ecoZones

      map.createPane('parcVisitePane');
      map.getPane('parcVisitePane')!.style.zIndex = '635'; // Above ZICs/Amodiees

      map.createPane('regulationPane');
      map.getPane('regulationPane')!.style.zIndex = '635'; // Same level as parc visite

      map.createPane('regionalAgentsPane');
      map.getPane('regionalAgentsPane')!.style.zIndex = '640'; // Above all zones

      map.createPane('drawnItemsPane');
      map.getPane('drawnItemsPane')!.style.zIndex = '700'; // Highest for drawn items
      if (drawnItemsRef.current.options) {
        drawnItemsRef.current.options.pane = 'drawnItemsPane';
      }

      // Pane et calque pour les prélèvements (au-dessus des couches thématiques mais sous les alertes)
      map.createPane('huntingReportsPane');
      map.getPane('huntingReportsPane')!.style.zIndex = '650';
      if (!layersRef.current.huntingReports) {
        layersRef.current.huntingReports = L.layerGroup([], { pane: 'huntingReportsPane' as any });
      }
      layersRef.current.huntingReports.addTo(map);

      // Remove the default Leaflet attribution prefix that contains the flag
      map.attributionControl.setPrefix('');

      // Ajouter une barre d'échelle
      L.control.scale({
        position: 'bottomright',
        metric: true,
        imperial: false,
        maxWidth: 150
      }).addTo(map);

      // Leaflet Draw toolbar removed per request

      map.createPane('regionsPane');
      map.getPane('regionsPane')!.style.zIndex = '600'; // Lowest for thematic data layers

      map.createPane('departementsPane');
      map.getPane('departementsPane')!.style.zIndex = '610'; // Above regions

      map.createPane('communesPane');
      map.getPane('communesPane')!.style.zIndex = '615'; // Above departements

      map.createPane('arrondissementsPane');
      map.getPane('arrondissementsPane')!.style.zIndex = '618'; // Above communes

      map.createPane('ecoZonesPane');
      map.getPane('ecoZonesPane')!.style.zIndex = '620'; // Above departements

      // Création des icônes SVG personnalisées
      const createCustomIcon = (type: MarkerType = 'default') => {
        const baseIcon = L.divIcon({
          className: 'custom-marker',
          html: `
            <div class="marker-container">
              <svg viewBox="0 0 24 24" class="marker-icon">
                ${getMarkerSvg(type)}
              </svg>
              <div class="marker-pulse"></div>
            </div>
          `,
          iconSize: [32, 32],
          iconAnchor: [16, 32],
          popupAnchor: [0, -32]
        });
        return baseIcon;
      };

      // Fonction pour obtenir le SVG en fonction du type de marqueur
      const getMarkerSvg = (type: MarkerType): string => {
        const svgs = {
          default: `
            <path fill="#3388ff" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
            <path fill="#fff" d="M12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>
          `,
          village: `
            <path fill="#4CAF50" d="M12 2L2 22h20L12 2zm0 3.5L18.5 20h-13L12 5.5z"/>
            <path fill="#81C784" d="M12 10l-5 10h10l-5-10z"/>
          `,
          ville: `
            <path fill="#2196F3" d="M17.5 15.5V9c0-3.07-2.13-5.64-5-6.32V3.5c0-.83-.67-1.5-1.5-1.5S9 2.67 9 3.5v.18c-2.87.68-5 3.25-5 6.32v6.5l-2 1.5v.5h15v-.5l-2-1.5z"/>
            <path fill="#fff" d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2z"/>
          `,
          point_eau: `
            <path fill="#03A9F4" d="M12 20c-3.31 0-6-2.69-6-6 0-4 6-10.75 6-10.75S18 10 18 14c0 3.31-2.69 6-6 6z"/>
            <path fill="#81D4FA" d="M12 5.09c-1.24 2-2.5 4.3-3.75 6.75 1.25 2.45 2.5 4.66 3.75 6.5 1.25-1.84 2.5-4.05 3.75-6.5-1.25-2.45-2.5-4.75-3.75-6.75z"/>
          `,
          foret: `
            <path fill="#4CAF50" d="M16 12l3 8H5l3-8 3 2 2-2 3-2z"/>
            <path fill="#81C784" d="M12 2L8 12l4-2 4 2-4-10z"/>
          `,
          champ: `
            <path fill="#8BC34A" d="M12 2L4 22h16L12 2z"/>
            <path fill="#9CCC65" d="M12 2v20l8-10-8-10z"/>
          `,
          elevage: `
            <path fill="#795548" d="M12 5.5A2.5 2.5 0 0 1 14.5 8a2.5 2.5 0 0 1-2.5 2.5A2.5 2.5 0 0 1 9.5 8 2.5 2.5 0 0 1 12 5.5z"/>
            <path fill="#5D4037" d="M16.5 16v1c0 1.1-.9 2-2 2h-5c-1.1 0-2-.9-2-2v-1h9z"/>
            <path fill="#8D6E63" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>
          `,
          sight: `
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
              <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/>
              <circle cx="12" cy="12" r="3" fill="currentColor"/>
              <line x1="12" y1="2" x2="12" y2="4" stroke="currentColor" stroke-width="2"/>
              <line x1="12" y1="20" x2="12" y2="22" stroke="currentColor" stroke-width="2"/>
              <line x1="2" y1="12" x2="4" y2="12" stroke="currentColor" stroke-width="2"/>
              <line x1="20" y1="12" x2="22" y2="12" stroke="currentColor" stroke-width="2"/>
            </svg>
          `
        };
        return svgs[type] || svgs.default;
      };

      // Fonction pour ajouter un marqueur personnalisé
      const addCustomMarker = (latlng: L.LatLngExpression, options: CustomMarkerOptions = {}) => {
        const { type = 'default', title = '', description = '', ...markerOptions } = options;

        const marker = L.marker(latlng, {
          ...markerOptions,
          icon: createCustomIcon(type),
          draggable: true
        });

        // Ajout d'un popup personnalisé
        const popupContent = `
          <div class="custom-popup">
            <h3>${title || 'Marqueur'}</h3>
            <p>${description || 'Aucune description disponible'}</p>
            <small>${L.latLng(latlng).toString()}</small>
          </div>
        `;

        marker.bindPopup(popupContent, {
          maxWidth: 300,
          minWidth: 200,
          className: 'custom-popup-container'
        });

        // Gestion du déplacement
        marker.on('dragend', (e) => {
          const newLatLng = e.target.getLatLng();
          console.log('Marqueur déplacé vers:', newLatLng);
          // Mettre à jour le popup avec les nouvelles coordonnées
          marker.setPopupContent(`
            <div class="custom-popup">
              <h3>${title || 'Marqueur'}</h3>
              <p>${description || 'Aucune description disponible'}</p>
              <small>${newLatLng.toString()}</small>
            </div>
          `);
        });

        return marker;
      };

      // Exemple d'ajout de marqueurs personnalisés
      if (mapRef.current) {
        // Ajout de quelques marqueurs de démonstration (maintenant désactivé)
        /*
        const demoMarkers = [
          { lat: 14.5, lng: -14.45, type: 'ville' as MarkerType, title: 'Ville Principale', description: 'Centre administratif' },
          { lat: 14.2, lng: -14.1, type: 'village' as MarkerType, title: 'Village Rural', description: 'Communauté agricole' },
          { lat: 13.8, lng: -13.9, type: 'point_eau' as MarkerType, title: 'Point d\'Eau', description: 'Puits communautaire' },
          { lat: 14.1, lng: -14.7, type: 'foret' as MarkerType, title: 'Forêt Protégée', description: 'Zone de conservation' },
          { lat: 13.9, lng: -14.3, type: 'champ' as MarkerType, title: 'Champ Agricole', description: 'Culture de céréales' },
          { lat: 14.3, lng: -14.5, type: 'elevage' as MarkerType, title: 'Élevage', description: 'Troupeau de bovins' }
        ];

        demoMarkers.forEach(markerData => {
          const marker = addCustomMarker([markerData.lat, markerData.lng], {
            type: markerData.type,
            title: markerData.title,
            description: markerData.description
          });
          marker.addTo(mapRef.current!);
        });
        */
      }

      // Fonction pour créer une icône de cible pour la recherche
      const createTargetIcon = () => {
        return L.divIcon({
          html: ReactDOMServer.renderToString(<FaCrosshairs size={30} color="#e63946" />),
          className: 'leaflet-div-icon-target', // Classe pour un style personnalisé
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        });
      };

      // Remove the default Leaflet attribution prefix that contains the flag
      map.attributionControl.setPrefix('');
      // Leaflet Draw toolbar removed per request

      map.createPane('regionsPane');
      map.getPane('regionsPane')!.style.zIndex = '600'; // Lowest for thematic data layers

      map.createPane('departementsPane');
      map.getPane('departementsPane')!.style.zIndex = '610'; // Above regions

      map.createPane('communesPane');
      map.getPane('communesPane')!.style.zIndex = '615'; // Above departements

      map.createPane('arrondissementsPane');
      map.getPane('arrondissementsPane')!.style.zIndex = '618'; // Above communes

      map.createPane('ecoZonesPane');
      map.getPane('ecoZonesPane')!.style.zIndex = '620'; // Above departements

      // Pane pour les zones protégées
      map.createPane('protectedZonesPane');
      map.getPane('protectedZonesPane')!.style.zIndex = '625'; // Above ecoZones, below amodiees/zics

      map.createPane('amodieesPane');
      map.getPane('amodieesPane')!.style.zIndex = '630'; // Above ecoZones

      map.createPane('zicsPane');
      map.getPane('zicsPane')!.style.zIndex = '630'; // Same level as amodiees, above ecoZones

      map.createPane('parcVisitePane');
      map.getPane('parcVisitePane')!.style.zIndex = '635'; // Above ZICs/Amodiees

      map.createPane('regulationPane');
      map.getPane('regulationPane')!.style.zIndex = '635'; // Same level as parc visite

      map.createPane('regionalAgentsPane');
      map.getPane('regionalAgentsPane')!.style.zIndex = '640'; // Above all zones

      map.createPane('drawnItemsPane');
      map.getPane('drawnItemsPane')!.style.zIndex = '700'; // Highest for drawn items
      if (drawnItemsRef.current.options) {
        drawnItemsRef.current.options.pane = 'drawnItemsPane';
      }

      // Pane et calque pour les prélèvements (au-dessus des couches thématiques mais sous les alertes)
      map.createPane('huntingReportsPane');
      map.getPane('huntingReportsPane')!.style.zIndex = '650';
      if (!layersRef.current.huntingReports) {
        layersRef.current.huntingReports = L.layerGroup([], { pane: 'huntingReportsPane' as any });
      }
      layersRef.current.huntingReports.addTo(map);

      // Contrôle d'échelle supprimé
      // L.control.scale({ imperial: false, metric: true, position: 'bottomleft' }).addTo(map);
      // La légende est désormais gérée par l'overlay React <Legend /> plus bas.

      // Bouton 'Abattage' pour admin/agents si demandé: affiché en haut à gauche, sous les autres contrôles
      if (props.enableHuntingReportsToggle) {
        const AbattageControl = L.Control.extend({
          onAdd: () => {
            const div = L.DomUtil.create('div', 'leaflet-control leaflet-bar');
            div.style.background = 'white';
            div.style.border = '1px solid #ccc';
            div.style.borderRadius = '6px';
            div.style.overflow = 'hidden';
            div.style.marginTop = '6px';
            const btn = L.DomUtil.create('a', '', div);
            btn.href = '#';
            btn.title = 'Afficher les abattages';
            btn.style.display = 'inline-block';
            btn.style.padding = '6px 10px';
            btn.style.fontSize = '12px';
            btn.style.color = '#9f1239';
            btn.style.background = '#fff1f2';
            btn.style.borderBottom = '1px solid #fecdd3';
            btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:5px;font-weight:600;"><span style="width:8px;height:8px;border-radius:9999px;background:#be123c;display:inline-block;"></span>Abattage</span>';
            L.DomEvent.on(btn, 'click', async (e: any) => {
              L.DomEvent.stop(e);
              try {
                // Charger depuis l'API (le backend doit filtrer par rôle utilisateur)
                const qs: string[] = [];
                if (props.userRole && props.userRole !== 'admin') {
                  if (props.userRegion) qs.push(`region=${encodeURIComponent(props.userRegion)}`);
                  if (props.userDepartement) qs.push(`departement=${encodeURIComponent(props.userDepartement)}`);
                } else {
                  qs.push('scope=all');
                }
                const url = '/api/hunting-reports' + (qs.length ? `?${qs.join('&')}` : '');
                const resp = await apiRequest<any[]>('GET', url);
                const items = Array.isArray(resp) ? resp : (resp as any)?.data || [];
                const mapped = items.map((r: any) => ({
                  lat: Number(r.lat),
                  lon: Number(r.lon),
                  species: r.speciesName ?? r.nom_espece ?? null,
                  scientificName: r.scientificName ?? r.nom_scientifique ?? null,
                  quantity: r.quantity ?? null,
                  date: r.date ?? null,
                  location: r.location ?? null,
                  photoUrl: r.id ? resolveApiUrl(`/api/hunting-reports/${r.id}/photo`) : null,
                  region: r.region ?? null,
                  departement: r.departement ?? null,
                  commune: r.commune ?? null,
                  permitNumber: r.permitNumber ?? r.permit_number ?? null,
                })).filter((it: any) => Number.isFinite(it.lat) && Number.isFinite(it.lon));
                setInternalHuntingReports(mapped);
                setReportsVisible(true);
              } catch (err) {
                console.error('Erreur chargement abattages:', err);
              }
            });
            return div;
          },
          onRemove: function() {}
        });
        new AbattageControl({ position: 'topleft' }).addTo(map);
      }

      // Total alerts control next to legend
      const TotalAlertsControl = L.Control.extend({
        onAdd: () => {
          const div = L.DomUtil.create('div', 'info legend leaflet-control leaflet-bar');
          div.style.backgroundColor = 'white';
          div.style.padding = '6px 10px';
          div.style.border = '1px solid #ccc';
          div.style.borderRadius = '5px';
          div.style.boxShadow = '0 1px 5px rgba(0,0,0,0.2)';
          div.style.marginLeft = '8px';
          div.style.display = 'flex';
          div.style.alignItems = 'center';
          div.style.gap = '12px';
          const progressText = computeProgressText(loadProgress);
          div.innerHTML = `
            <span class="map-total-alerts-progress" style="color:#0f766e;font-weight:600;white-space:nowrap;${progressText ? '' : 'display:none;'}">
              ${progressText}
            </span>
            <span class="map-total-alerts-count" style="white-space:nowrap;">
              <strong>SCoDi_00491/</strong>
            </span>
          `;
          totalAlertsElRef.current = div;
          L.DomEvent.disableClickPropagation(div);
          L.DomEvent.disableScrollPropagation(div);
          return div;
        },
        onRemove: function() {}
      });
      if (!props.minimal && !props.hideLegendForHunterGuide) {
        new TotalAlertsControl({ position: 'bottomright' }).addTo(map);
      }
      // Rendre l'attribution plus compacte si demandé
      if (!props.minimal && compactControls) {
        const attr = (map as any).attributionControl && (map as any).attributionControl._container as HTMLDivElement | undefined;
        if (attr) {
          attr.style.fontSize = '11px';
          attr.style.padding = '2px 4px';
        }
      }

      // Synchroniser automatiquement Leaflet lors de tout redimensionnement (fenêtre, sidebar, Apparence)
      const mapContainerNode = map.getContainer();
      let mapResizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined' && mapContainerNode) {
        mapResizeObserver = new ResizeObserver(() => {
          try {
            map.invalidateSize({ animate: false });
          } catch {
            // ignore
          }
        });
        mapResizeObserver.observe(mapContainerNode);
      }

      mapInitializedRef.current = true;
      setMapReady(true);

      return () => {
        mapResizeObserver?.disconnect();
        if (layersRef.current.baseOsm && map.hasLayer(layersRef.current.baseOsm)) {
          map.removeLayer(layersRef.current.baseOsm);
        }
        if (layersRef.current.baseSatellite && map.hasLayer(layersRef.current.baseSatellite)) {
          map.removeLayer(layersRef.current.baseSatellite);
        }
        [
          layersRef.current.baseGoogleHybrid,
          layersRef.current.baseGoogleSatellite,
          layersRef.current.baseGooglePlan,
          layersRef.current.baseTopo,
        ].forEach((bl) => {
          if (bl && map.hasLayer(bl)) map.removeLayer(bl);
        });
        map.remove();
        mapRef.current = null;
        mapInitializedRef.current = false;
        initialViewAppliedRef.current = false;
        layersRef.current = {};
      };
    }, []);

    // Appliquer un recentrage UNE SEULE FOIS quand les props initiales arrivent.
    // On utilise un ref pour éviter le cycle zoom→dezoom→rezoom causé par
    // les re-renders quand initialCenter/initialZoom passent de null à une valeur.
    const initialViewAppliedRef = useRef(false);
    useEffect(() => {
      if (initialViewAppliedRef.current) return;
      const map = mapRef.current;
      if (!map) return;
      const center = (props as any).initialCenter as [number, number] | null | undefined;
      const zoomVal = (props as any).initialZoom as number | null | undefined;
      if (Array.isArray(center) && center.length === 2) {
        const z = Number(zoomVal ?? map.getZoom());
        map.setView(center, isFinite(z) ? z : map.getZoom(), { animate: false });
        initialViewAppliedRef.current = true;
      }
    }, [props.initialCenter, props.initialZoom]);

    // Rendu des zones protégées (Forêts) sans filtrage de type
    useEffect(() => {
      const map = mapRef.current;
      const data = (props as any).protectedZonesGeoJSON as GeoJSON.FeatureCollection | null | undefined;
      const show = !!(props as any).showProtectedZones;
      if (!map) return;

      // Supprimer l'ancien calque si présent
      if (layersRef.current.protectedZones) {
        layersRef.current.protectedZones.remove();
        layersRef.current.protectedZones = undefined as any;
      }

      if (!show || !data || !Array.isArray(data.features) || data.features.length === 0) {
        return;
      }

      const styleFn = (feature?: GeoJSON.Feature) => {
        const color = (feature?.properties as any)?.color || '#22c55e';
        return {
          color,
          weight: 2,
          opacity: 0.9,
          fillColor: color,
          fillOpacity: 0.25,
          pane: 'protectedZonesPane'
        } as L.PathOptions as any;
      };

      const onEach = (feature: GeoJSON.Feature, layer: L.Layer) => {
        const p: any = feature.properties || {};
        const name = p.name || 'N/A';
        const type = p.type || 'N/A';
        const areaHa = Number(p.surface_ha || p.area || 0);
        const areaTxt = areaHa > 0 ? `${areaHa.toFixed(2)} ha` : 'N/A';
        const perim = Number(p.perimetre_m || p.perimeter || 0);
        const html = `
          <div>
            <div style="font-weight:600">Zone protégée</div>
            <div style="font-size:12px;color:#374151">Nom: ${name}</div>
            <div style="font-size:12px;color:#374151">Type: ${type}</div>
            <div style="font-size:12px;color:#374151">Surface: ${areaTxt}</div>
            <div style="font-size:12px;color:#374151">Périmètre: ${perim > 0 ? perim.toFixed(0) + ' m' : 'N/A'}</div>
          </div>
        `;
        (layer as any).bindPopup(html);
      };

      const layer = L.geoJSON(data as any, {
        style: styleFn as any,
        onEachFeature: onEach as any,
        pane: 'protectedZonesPane' as any
      });

      layersRef.current.protectedZones = layer as any;
      layer.addTo(map);
      console.log('[MapComponent] ProtectedZones layer added', { features: (data as any).features.length });
      try {
        const b = (layersRef.current.protectedZones as any).getBounds?.();
        if (b && b.isValid && b.isValid()) {
          map.fitBounds(b, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (e) {
        console.warn('[MapComponent] fitBounds protected_zones failed:', e);
      }
    }, [props.showProtectedZones, props.protectedZonesGeoJSON]);

    // Rendu des ZICs depuis les données GeoJSON en props
    useEffect(() => {
      const map = mapRef.current;
      const data = (props as any).zicsGeoJSON as GeoJSON.FeatureCollection | null | undefined;
      const show = !!(props as any).showZics;
      if (!map) return;

      // Nettoyer l'ancien calque si présent
      if (layersRef.current.zics) {
        console.log('[MapComponent] Removing previous ZICs layer');
        layersRef.current.zics.remove();
        layersRef.current.zics = undefined as any;
      }

      if (!show || !data || !Array.isArray(data.features) || data.features.length === 0) {
        console.log('[MapComponent] ZICs not rendered', { show, hasData: !!data, features: Array.isArray((data as any)?.features) ? (data as any).features.length : 'n/a' });
        return;
      }

      const styleFn = (feature?: GeoJSON.Feature) => {
        const color = props.zoneTypeColors?.zic || (feature?.properties as any)?.color || '#3B82F6';
        return {
          color,
          weight: 2,
          opacity: 0.9,
          fillColor: color,
          fillOpacity: 0.25
        } as L.PathOptions;
      };

      const onEach = (feature: GeoJSON.Feature, layer: L.Layer) => {
        const p: any = feature.properties || {};
        const name = p.name || 'ZIC';
        const type = (p.type || 'zic').toString().toUpperCase();
        const region = p.region || 'N/A';
        const departement = p.departement || p.department || 'N/A';
        const area = Number(p.area_sq_km || 0);
        const areaTxt = area > 0 ? `${area.toFixed(2)} km²` : 'N/A';
        const status = p.status || 'active';
        const html = `
          <div>
            <div style="font-weight:600">${name}</div>
            <div style="font-size:12px;color:#374151">Type: ${type}</div>
            <div style="font-size:12px;color:#374151">Région: ${region}</div>
            <div style="font-size:12px;color:#374151">Département: ${departement}</div>
            <div style="font-size:12px;color:#374151">Superficie: ${areaTxt}</div>
            <div style="font-size:12px;color:#374151">Statut: ${status}</div>
          </div>
        `;
        (layer as any).bindPopup(html);
      };

      layersRef.current.zics = L.geoJSON(data as any, {
        style: styleFn as any,
        pane: 'zicsPane',
        onEachFeature: onEach as any
      } as any);
      layersRef.current.zics.addTo(map);
      console.log('[MapComponent] ZICs layer added', { features: (data as any).features.length });
      try {
        const b = (layersRef.current.zics as any).getBounds?.();
        if (b && b.isValid && b.isValid()) {
          map.fitBounds(b, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }, [(props as any).zicsGeoJSON, (props as any).showZics, props.zoneTypeColors?.zic]);

    // Rendu des zones Amodiées depuis les données GeoJSON en props
    useEffect(() => {
      const map = mapRef.current;
      const data = (props as any).amodieesGeoJSON as GeoJSON.FeatureCollection | null | undefined;
      const show = !!(props as any).showAmodiees;
      if (!map) return;

      // Nettoyer l'ancien calque si présent
      if (layersRef.current.amodiees) {
        console.log('[MapComponent] Removing previous Amodiées layer');
        layersRef.current.amodiees.remove();
        layersRef.current.amodiees = undefined as any;
      }

      if (!show || !data || !Array.isArray(data.features) || data.features.length === 0) {
        return;
      }

      const styleFn = (feature?: GeoJSON.Feature) => {
        const color = props.zoneTypeColors?.amodiee || (feature?.properties as any)?.color || '#F472B6';
        return {
          color,
          weight: 2,
          opacity: 0.9,
          fillColor: color,
          fillOpacity: 0.25
        } as L.PathOptions;
      };

      const onEach = (feature: GeoJSON.Feature, layer: L.Layer) => {
        const p: any = feature.properties || {};
        const name = p.name || 'Zone Amodiée';
        const type = (p.type || 'amodiee').toString().toUpperCase();
        const region = p.region || 'N/A';
        const departement = p.departement || p.department || 'N/A';
        const area = Number(p.area_sq_km || 0);
        const areaTxt = area > 0 ? `${area.toFixed(2)} km²` : 'N/A';
        const status = p.status || 'active';
        const html = `
          <div>
            <div style="font-weight:600">${name}</div>
            <div style="font-size:12px;color:#374151">Type: ${type}</div>
            <div style="font-size:12px;color:#374151">Région: ${region}</div>
            <div style="font-size:12px;color:#374151">Département: ${departement}</div>
            <div style="font-size:12px;color:#374151">Superficie: ${areaTxt}</div>
            <div style="font-size:12px;color:#374151">Statut: ${status}</div>
          </div>
        `;
        (layer as any).bindPopup(html);
      };

      layersRef.current.amodiees = L.geoJSON(data as any, {
        style: styleFn as any,
        pane: 'amodieesPane',
        onEachFeature: onEach as any
      } as any);
      layersRef.current.amodiees.addTo(map);
      console.log('[MapComponent] Amodiées layer added', { features: (data as any).features.length });
      try {
        const b = (layersRef.current.amodiees as any).getBounds?.();
        if (b && b.isValid && b.isValid()) {
          map.fitBounds(b, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }, [(props as any).amodieesGeoJSON, (props as any).showAmodiees, props.zoneTypeColors?.amodiee]);

    // Rendu des Parcs de visite depuis les données GeoJSON en props
    useEffect(() => {
      const map = mapRef.current;
      const data = (props as any).parcVisiteGeoJSON as GeoJSON.FeatureCollection | null | undefined;
      const show = !!(props as any).showParcVisite;
      if (!map) return;

      // Nettoyer l'ancien calque si présent
      if (layersRef.current.parcVisite) {
        console.log('[MapComponent] Removing previous Parc de visite layer');
        layersRef.current.parcVisite.remove();
        layersRef.current.parcVisite = undefined as any;
      }

      if (!show || !data || !Array.isArray(data.features) || data.features.length === 0) {
        console.log('[MapComponent] Parc de visite not rendered', { show, hasData: !!data, features: Array.isArray((data as any)?.features) ? (data as any).features.length : 'n/a' });
        return;
      }

      const zoneTypeColorParc = props.zoneTypeColors?.parc_visite;
      const styleFn = (feature?: GeoJSON.Feature) => {
        const fProps = feature?.properties || {};
        const isInactive = fProps.isInactive || fProps.status === 'inactive';

        // Utiliser les propriétés de style pour les zones inactives
        if (isInactive) {
          const baseStyle = {
            color: fProps.mapColor || '#9ca3af',
            fillColor: fProps.mapColor || '#9ca3af',
            weight: 2,
            opacity: fProps.mapOpacity || 0.5,
            fillOpacity: (fProps.mapOpacity || 0.5) * 0.5,
          } as L.PathOptions;

          // Ajouter le motif de croix si demandé
          if (fProps.showCrossPattern) {
            return {
              ...baseStyle,
              dashArray: '8,8',
              dashOffset: '4',
              className: 'inactive-zone-pattern'
            };
          }
          return baseStyle;
        }

        // Style normal pour les zones actives
        const color = zoneTypeColorParc || fProps.mapColor || fProps.color || '#f59e0b';
        return {
          color,
          weight: 2,
          opacity: fProps.mapOpacity || 0.9,
          fillColor: color,
          fillOpacity: (fProps.mapOpacity || 0.9) * 0.28,
        } as L.PathOptions;
      };

      const onEach = (feature: GeoJSON.Feature, layer: L.Layer) => {
        const p: any = feature.properties || {};
        const name = p.name || 'Parc de visite';
        const type = (p.type || 'parc_visite').toString().replace('_', ' ').toUpperCase();
        const region = p.region || 'N/A';
        const departement = p.departement || p.department || 'N/A';
        const area = Number(p.area_sq_km || 0);
        const areaTxt = area > 0 ? `${area.toFixed(2)} km²` : 'N/A';
        const status = p.status || 'active';
        const html = `
          <div>
            <div style="font-weight:600">${name}</div>
            <div style="font-size:12px;color:#374151">Type: ${type}</div>
            <div style="font-size:12px;color:#374151">Région: ${region}</div>
            <div style="font-size:12px;color:#374151">Département: ${departement}</div>
            <div style="font-size:12px;color:#374151">Superficie: ${areaTxt}</div>
            <div style="font-size:12px;color:#374151">Statut: ${status}</div>
          </div>
        `;
        (layer as any).bindPopup(html);
      };

      layersRef.current.parcVisite = L.geoJSON(data as any, {
        style: styleFn as any,
        pane: 'parcVisitePane',
        onEachFeature: onEach as any
      } as any);
      layersRef.current.parcVisite.addTo(map);
      console.log('[MapComponent] Parc de visite layer added', { features: (data as any).features.length });
      try {
        const b = (layersRef.current.parcVisite as any).getBounds?.();
        if (b && b.isValid && b.isValid()) {
          map.fitBounds(b, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }, [(props as any).parcVisiteGeoJSON, (props as any).showParcVisite, props.zoneTypeColors?.parc_visite]);

    // Rendu des zones de Régulation depuis les données GeoJSON en props
    useEffect(() => {
      const map = mapRef.current;
      const data = (props as any).regulationGeoJSON as GeoJSON.FeatureCollection | null | undefined;
      const show = !!(props as any).showRegulation;
      if (!map) return;

      // Nettoyer l'ancien calque si présent
      if (layersRef.current.regulation) {
        console.log('[MapComponent] Removing previous Régulation layer');
        layersRef.current.regulation.remove();
        layersRef.current.regulation = undefined as any;
      }

      if (!show || !data || !Array.isArray(data.features) || data.features.length === 0) {
        console.log('[MapComponent] Régulation not rendered', { show, hasData: !!data, features: Array.isArray((data as any)?.features) ? (data as any).features.length : 'n/a' });
        return;
      }

      const zoneTypeColorReg = props.zoneTypeColors?.regulation;
      const styleFn = (feature?: GeoJSON.Feature) => {
        const fProps = feature?.properties || {};
        const isInactive = fProps.isInactive || fProps.status === 'inactive';

        // Utiliser les propriétés de style pour les zones inactives
        if (isInactive) {
          const baseStyle = {
            color: fProps.mapColor || '#9ca3af',
            fillColor: fProps.mapColor || '#9ca3af',
            weight: 2,
            opacity: fProps.mapOpacity || 0.5,
            fillOpacity: (fProps.mapOpacity || 0.5) * 0.5,
          } as L.PathOptions;

          // Ajouter le motif de croix si demandé
          if (fProps.showCrossPattern) {
            return {
              ...baseStyle,
              dashArray: '8,8',
              dashOffset: '4',
              className: 'inactive-zone-pattern'
            };
          }
          return baseStyle;
        }

        // Style normal pour les zones actives
        const color = zoneTypeColorReg || fProps.mapColor || fProps.color || '#dc2626';
        return {
          color,
          weight: 2,
          opacity: fProps.mapOpacity || 0.9,
          fillColor: color,
          fillOpacity: (fProps.mapOpacity || 0.9) * 0.28,
        } as L.PathOptions;
      };

      const onEach = (feature: GeoJSON.Feature, layer: L.Layer) => {
        const p: any = feature.properties || {};
        const name = p.name || 'Zone de Régulation';
        const type = (p.type || 'regulation').toString().toUpperCase();
        const region = p.region || 'N/A';
        const departement = p.departement || p.department || 'N/A';
        const area = Number(p.area_sq_km || 0);
        const areaTxt = area > 0 ? `${area.toFixed(2)} km²` : 'N/A';
        const status = p.status || 'active';
        const html = `
          <div>
            <div style="font-weight:600">${name}</div>
            <div style="font-size:12px;color:#374151">Type: ${type}</div>
            <div style="font-size:12px;color:#374151">Région: ${region}</div>
            <div style="font-size:12px;color:#374151">Département: ${departement}</div>
            <div style="font-size:12px;color:#374151">Superficie: ${areaTxt}</div>
            <div style="font-size:12px;color:#374151">Statut: ${status}</div>
          </div>
        `;
        (layer as any).bindPopup(html);
      };

      layersRef.current.regulation = L.geoJSON(data as any, {
        style: styleFn as any,
        pane: 'regulationPane',
        onEachFeature: onEach as any
      } as any);
      layersRef.current.regulation.addTo(map);
      console.log('[MapComponent] Régulation layer added', { features: (data as any).features.length });
      try {
        const b = (layersRef.current.regulation as any).getBounds?.();
        if (b && b.isValid && b.isValid()) {
          map.fitBounds(b, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    }, [(props as any).regulationGeoJSON, (props as any).showRegulation, props.zoneTypeColors?.regulation]);

    // Rendu unifié des couches modulaires dynamiques (zones protégées & types de zones de chasse personnalisés)
    const dynamicLayersRef = useRef<Map<string, L.GeoJSON>>(new Map());
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      // Nettoyer les anciennes couches dynamiques
      dynamicLayersRef.current.forEach((layer) => {
        try {
          map.removeLayer(layer);
        } catch {}
      });
      dynamicLayersRef.current.clear();

      const specs = props.dynamicZoneLayers || [];
      if (!specs.length) return;

      if (!map.getPane('dynamicZonesPane')) {
        map.createPane('dynamicZonesPane');
        const paneEl = map.getPane('dynamicZonesPane');
        if (paneEl) paneEl.style.zIndex = '629';
      }

      for (const spec of specs) {
        if (!spec.visible || !spec.geoJSON || !Array.isArray(spec.geoJSON.features)) continue;
        const valid = spec.geoJSON.features.filter(
          (f: any) => f?.geometry && typeof f.geometry === 'object' && f.geometry.type
        );
        if (valid.length === 0) continue;

        const layerColor = spec.color || '#065f46';
        try {
          const geoLayer = L.geoJSON(
            { ...spec.geoJSON, features: valid } as GeoJSON.FeatureCollection,
            {
              style: () => ({
                color: layerColor,
                weight: spec.isProtected ? 3 : 2,
                opacity: 0.9,
                fillColor: layerColor,
                fillOpacity: spec.isProtected ? 0.3 : 0.25,
              }),
              pane: 'dynamicZonesPane',
              onEachFeature: (feature, layer) => {
                const p: any = feature.properties || {};
                const area = Number(p.area_sq_km || 0);
                const html = `
                  <div>
                    <strong>${p.name || spec.label}</strong><br/>
                    <span style="font-size:12px;color:#374151">Type : ${spec.label}</span><br/>
                    ${p.region ? `<span style="font-size:12px;color:#374151">Région : ${p.region}</span><br/>` : ''}
                    ${p.departement ? `<span style="font-size:12px;color:#374151">Département : ${p.departement}</span><br/>` : ''}
                    ${p.surface_ha ? `<span style="font-size:12px;color:#374151">Surface (ha) : ${Number(p.surface_ha).toFixed(2)}</span><br/>` : area > 0 ? `<span style="font-size:12px;color:#374151">Superficie : ${area.toFixed(2)} km²</span><br/>` : ''}
                    ${p.perimetre_m ? `<span style="font-size:12px;color:#374151">Périmètre (m) : ${p.perimetre_m}</span>` : ''}
                  </div>`;
                (layer as any).bindPopup(html);
              },
            }
          ).addTo(map);
          dynamicLayersRef.current.set(spec.key, geoLayer);
        } catch (e) {
          console.error(`[MapComponent] Erreur couche dynamique ${spec.key}:`, e);
        }
      }
    }, [props.dynamicZoneLayers]);

    // État pour filtrer les alertes par type
    const [alertTypeFilters, setAlertTypeFilters] = useState({
      feux_de_brousse: true,
      'trafic-bois': true,
      braconnage: true,
    });

    // --- Panneau filtre alertes déplaçable (GPU translate3d fluide 120fps, zéro re-render pendant le glisser) ---
    const [alertFilterPos, setAlertFilterPos] = useState<{ left: number; top: number } | null>(null);
    const alertFilterDragRef = useRef<{
      startX: number;
      startY: number;
      origLeft: number;
      origTop: number;
      maxLeft: number;
      maxTop: number;
      finalLeft: number;
      finalTop: number;
      moved: boolean;
      dragging: boolean;
    }>({
      startX: 0,
      startY: 0,
      origLeft: 0,
      origTop: 0,
      maxLeft: 1000,
      maxTop: 600,
      finalLeft: 0,
      finalTop: 0,
      moved: false,
      dragging: false,
    });
    const alertFilterRef = useRef<HTMLDivElement>(null);

    const onAlertFilterPointerDown = (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.alert-filter-drag-handle')) return;
      const el = alertFilterRef.current;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const parent = (el.offsetParent as HTMLElement | null) || mapRef.current?.getContainer() || null;
      const containerW = parent?.clientWidth || window.innerWidth || 1200;
      const containerH = parent?.clientHeight || window.innerHeight || 720;
      const rightSafe = Math.max(76, props.rightControlsReservePx ?? 76);
      const origLeft = el.offsetLeft;
      const origTop = el.offsetTop;
      const maxLeft = Math.max(8, containerW - rightSafe - el.offsetWidth - 8);
      const maxTop = Math.max(8, containerH - el.offsetHeight - 8);
      alertFilterDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft,
        origTop,
        maxLeft,
        maxTop,
        finalLeft: origLeft,
        finalTop: origTop,
        moved: false,
        dragging: true,
      };
      el.style.transition = 'none';
      el.style.willChange = 'transform';
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onAlertFilterPointerMove = (e: React.PointerEvent) => {
      const st = alertFilterDragRef.current;
      const el = alertFilterRef.current;
      if (!st.dragging || !el) return;
      const nextLeft = Math.round(Math.min(st.maxLeft, Math.max(8, st.origLeft + (e.clientX - st.startX))));
      const nextTop = Math.round(Math.min(st.maxTop, Math.max(8, st.origTop + (e.clientY - st.startY))));
      st.finalLeft = nextLeft;
      st.finalTop = nextTop;
      st.moved = true;
      el.style.transform = `translate3d(${nextLeft - st.origLeft}px, ${nextTop - st.origTop}px, 0)`;
    };
    const onAlertFilterPointerUp = () => {
      const st = alertFilterDragRef.current;
      const el = alertFilterRef.current;
      if (!st.dragging) return;
      st.dragging = false;
      if (el) {
        el.style.transform = '';
        el.style.willChange = '';
        if (st.moved) {
          el.style.left = `${st.finalLeft}px`;
          el.style.top = `${st.finalTop}px`;
        }
        window.requestAnimationFrame(() => {
          if (el) el.style.transition = 'left 160ms ease, top 160ms ease';
        });
      }
      if (st.moved) {
        setAlertFilterPos({ left: st.finalLeft, top: st.finalTop });
      }
    };

    // Rendu des alertes en tant que marqueurs
    // Ref pour stocker les cluster groups par région
    const alertsClustersRef = useRef<Map<string, any>>(new Map());

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const show = !!props.showAlerts;
      const allData = props.alerts || [];

      // Filtrer les alertes selon les types sélectionnés (fallback sur le titre si nature='autre')
      const getAlertLookupText = (alert: { nature?: string | null; title?: string | null }) => {
        const n = (alert.nature || '').toLowerCase();
        const t = (alert.title || '').toLowerCase();
        return (!n || n === 'autre') ? `${n} ${t}` : n;
      };
      const data = allData.filter(alert => {
        const n = getAlertLookupText(alert);
        if (n.includes('feu') || n.includes('brousse')) return alertTypeFilters.feux_de_brousse;
        if (n.includes('trafic') || n.includes('bois') || n.includes('coupe')) return alertTypeFilters['trafic-bois'];
        if (n.includes('braconn')) return alertTypeFilters.braconnage;
        return false;
      });

      // Nettoyer les anciens clusters
      alertsClustersRef.current.forEach((clusterGroup) => {
        if (map.hasLayer(clusterGroup)) {
          map.removeLayer(clusterGroup);
        }
        clusterGroup.clearLayers();
      });
      alertsClustersRef.current.clear();

      // Nettoyer l'ancien contenu
      if (layersRef.current.alerts) {
        layersRef.current.alerts.clearLayers();
      }

      if (!show || !Array.isArray(data) || !data.length) return;

      type AlertKind = 'feux_de_brousse' | 'braconnage' | 'trafic-bois' | 'other';
      const classifyAlertKind = (nature?: string | null, title?: string | null): AlertKind => {
        const rawN = (nature || '').toLowerCase();
        const n = (!rawN || rawN === 'autre') ? `${rawN} ${(title || '').toLowerCase()}` : rawN;
        if (n.includes('feu') || n.includes('incendi') || n.includes('fire') || n.includes('brousse')) return 'feux_de_brousse';
        if (n.includes('braconn') || n.includes('poach')) return 'braconnage';
        if (n.includes('trafic') || n.includes('traffic') || n.includes('bois') || n.includes('coupe') || n.includes('wood')) return 'trafic-bois';
        return 'other';
      };

      const ALERT_STYLE: Record<AlertKind, {
        color: string;
        halo: string;
        label: string;
        miniSvg: string;
      }> = {
        feux_de_brousse: {
          color: '#ea580c',
          halo: 'rgba(234, 88, 12, 0.24)',
          label: 'Feux de brousse',
          miniSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
        },
        braconnage: {
          color: '#dc2626',
          halo: 'rgba(220, 38, 38, 0.24)',
          label: 'Braconnage',
          miniSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="12" cy="12" r="8"/><line x1="12" y1="2" x2="12" y2="5.5"/><line x1="12" y1="18.5" x2="12" y2="22"/><line x1="2" y1="12" x2="5.5" y2="12"/><line x1="18.5" y1="12" x2="22" y2="12"/><line x1="6.3" y1="6.3" x2="17.7" y2="17.7"/></svg>',
        },
        'trafic-bois': {
          color: '#8B5A2B',
          halo: 'rgba(139, 90, 43, 0.24)',
          label: 'Coupe de bois',
          miniSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/></svg>',
        },
        other: {
          color: '#3b82f6',
          halo: 'rgba(59, 130, 246, 0.24)',
          label: 'Alerte',
          miniSvg: '',
        },
      };

      // Petits points colorés (même principe que Localités & Abattage : point net + halo discret si actif <24h, gris si >24h)
      const getAlertIcon = (nature?: string | null, isOld: boolean = false, title?: string | null) => {
        const kind = classifyAlertKind(nature, title);
        const cfg = ALERT_STYLE[kind];
        const dotColor = isOld ? '#9ca3af' : cfg.color;
        if (isOld) {
          return L.divIcon({
            className: `alert-dot-icon alert-dot-${kind}`,
            html: `<div style="width:11px;height:11px;border-radius:9999px;background:${dotColor};border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.4);"></div>`,
            iconSize: L.point(11, 11),
            iconAnchor: L.point(5.5, 5.5),
            popupAnchor: [0, -8],
          });
        }
        return L.divIcon({
          className: `alert-dot-icon alert-dot-${kind} alert-dot-active`,
          html: `<div style="position:relative;width:13px;height:13px;display:flex;align-items:center;justify-content:center;"><div class="alert-sonar-ring" style="position:absolute;inset:-3px;border-radius:9999px;background:${cfg.halo};"></div><div style="position:relative;width:11px;height:11px;border-radius:9999px;background:${dotColor};border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.45);"></div></div>`,
          iconSize: L.point(13, 13),
          iconAnchor: L.point(6.5, 6.5),
          popupAnchor: [0, -9],
        });
      };

      const markersByKind = new Map<AlertKind, L.Marker[]>();

      const now = Date.now();
      const twentyFourH = 24 * 60 * 60 * 1000;
      const ensureLayerOnTop = (layer: any) => {
        if (!layer) return;
        if (typeof layer.setZIndexOffset === 'function') {
          try { layer.setZIndexOffset(2000); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
        }
        const el = layer.getElement?.();
        if (el) {
          el.style.zIndex = '2000';
        }
      };

      const alertCoordSlots = new Map<string, number>();

      data.forEach(a => {
        if (a.lat === null || a.lat === undefined || a.lon === null || a.lon === undefined) {
          return;
        }
        const lat = Number(a.lat);
        const lon = Number(a.lon);
        if (isNaN(lat) || isNaN(lon) || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) {
          return;
        }
        // Micro-décalage propre si plusieurs alertes partagent exactement la même coordonnée GPS (évite l'effet de grappe spiderfy)
        const coordKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
        const slot = alertCoordSlots.get(coordKey) ?? 0;
        alertCoordSlots.set(coordKey, slot + 1);
        let plotLat = lat;
        let plotLon = lon;
        if (slot > 0) {
          const angle = ((slot - 1) * 60) * (Math.PI / 180);
          const ring = Math.floor((slot - 1) / 6) + 1;
          const radius = 0.00009 * ring;
          plotLat = lat + Math.sin(angle) * radius;
          plotLon = lon + Math.cos(angle) * radius;
        }
        const isOld = (now - new Date(a.created_at).getTime()) >= twentyFourH;
        // Place alert markers into the dedicated alerts pane (z-index élevé, prioritaire au-dessus des régions)
        const m = L.marker([plotLat, plotLon], {
          icon: getAlertIcon(a.nature, isOld, a.title),
          pane: 'alertsPane',
          zIndexOffset: 2000,
        } as any);

        let title = a.title || 'Alerte';
        if (title === 'ALERTE FEUX_DE_BROUSSE') title = 'Alerte Feux de Brousse';
        else if (title === 'ALERTE TRAFIC_BOIS' || title === 'ALERTE TRAFIC-BOIS') title = 'Alerte Coupe de Bois';
        else if (title === 'ALERTE BRACONNAGE') title = 'Alerte Braconnage';
        else if (title === 'ALERTE DEFRICHEMENT') title = 'Alerte Défrichement';
        else if (title === 'ALERTE EMPIETEMENT') title = 'Alerte Empiètement';
        else if (title === 'ALERTE SPOTREP') title = 'Rapport SPOTREP';
        const msg = a.message || '';
        const when = new Date(a.created_at).toLocaleString();
        const region = a.region || 'N/A';
        const departement = (a as any).departement || '';
        const s = a.sender || undefined;
        // Pour les agents: afficher Grade + Nom au lieu de Prénom + Nom
        const isAgent = (s?.role || '').toLowerCase().replace(/[_\s-]+/g, '-') === 'agent';
        const senderName = isAgent && s?.grade 
          ? [s.grade, s.last_name].filter(Boolean).join(' ')
          : s ? [s.first_name, s.last_name].filter(Boolean).join(' ') : '';
        const senderPhone = s?.phone || '';
        const role = (s?.role || '').toLowerCase().replace(/[_\s-]+/g, '-');
        const dep = (s?.departement || '').toUpperCase();
        // Label de localisation du service (IREF, Secteur, etc.)
        let roleLabel = '';
        if (role === 'sub-agent') {
          roleLabel = `Agent secteur${dep ? `, ${dep}` : ''}`;
        } else if (role === 'agent') {
          roleLabel = s?.departement ? `IREF, ${dep}` : 'IREF';
        } else if (role === 'hunter') {
          roleLabel = 'Chasseur';
        } else if (role === 'hunting-guide') {
          roleLabel = 'Guide de chasse';
        } else if (role === 'admin') {
          roleLabel = 'Administrateur';
        } else if (role) {
          roleLabel = role.replace(/-/g, ' ');
        }
        // Rôle métier de l'agent (pour la dernière ligne)
        const roleMetierLabel = isAgent && (s as any)?.roleMetier ? (s as any).roleMetier : '';
        const latStr = typeof a.lat === 'number' ? a.lat.toFixed(5) : String(a.lat);
        const lonStr = typeof a.lon === 'number' ? a.lon.toFixed(5) : String(a.lon);
        const senderLine = senderName || roleLabel ? `${senderName} ${roleLabel ? `(${roleLabel}${s?.region ? `, ${s.region}` : ''})` : ''}` : '';
        // Pour les agents: la dernière ligne affiche le rôle métier au lieu du message d'alerte
        const lastLineContent = isAgent && roleMetierLabel ? roleMetierLabel : msg;
        // Format de la nature pour un affichage propre
        let displayNature = a.nature || '';
        if (displayNature === 'feux_de_brousse') displayNature = 'Feux de brousse';
        else if (displayNature === 'trafic-bois' || displayNature === 'trafic_bois') displayNature = 'Coupe de bois';
        else if (displayNature === 'braconnage') displayNature = 'Braconnage';
        else if (displayNature === 'defrichement') displayNature = 'Défrichement';
        else if (displayNature === 'empietement') displayNature = 'Empiètement';
        else if (displayNature === 'spotrep') displayNature = 'SPOTREP';
        else if (displayNature === 'autre') displayNature = 'Autre / Information';
        else if (displayNature) displayNature = displayNature.charAt(0).toUpperCase() + displayNature.slice(1);

        const html = `
          <div class="custom-alert-popup-content">
            <div class="popup-header">
              <span class="popup-title">${title}</span>
            </div>
            <div class="popup-body">
              ${displayNature ? `
              <div class="popup-row">
                <span class="popup-icon">⚠️</span>
                <span class="popup-label">Nature :</span>
                <span class="popup-value">${displayNature}</span>
              </div>
              ` : ''}
              <div class="popup-row">
                <span class="popup-icon">📍</span>
                <span class="popup-label">Lieu :</span>
                <span class="popup-value">${region}${departement ? `, ${departement}` : ''}</span>
              </div>
              <div class="popup-row">
                <span class="popup-icon">📅</span>
                <span class="popup-label">Date :</span>
                <span class="popup-value">${when}</span>
              </div>
              <div class="popup-row highlight-coords">
                <div style="display:flex; align-items:center;">
                  <span class="popup-icon">🌐</span>
                  <span class="popup-label">Coords :</span>
                  <span class="popup-value" style="font-family:monospace; font-size:10px;">${latStr}, ${lonStr}</span>
                </div>
                <button id="copy-btn-${Number(a.id) || 0}" class="popup-copy-btn" data-copy-coords="${latStr}, ${lonStr}" title="Copier les coordonnées">
                  📋
                </button>
              </div>
              ${senderLine ? `
              <div class="popup-row sender-info">
                <span class="popup-icon">👤</span>
                <span class="popup-label">Auteur :</span>
                <span class="popup-value">${String(senderLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</span>
              </div>
              ` : ''}
              ${senderPhone ? `
              <div class="popup-row phone-info" style="align-items: center;">
                <span class="popup-icon">📱</span>
                <span class="popup-label">Tél :</span>
                <span class="popup-value" style="display: flex; gap: 8px; align-items: center;">
                  <span style="font-weight: 600; color: #0284c7;">${String(senderPhone).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</span>
                  <a href="tel:${String(senderPhone).replace(/[^\d+]/g, '')}" title="Appeler" style="background: #dcfce7; color: #166534; padding: 3px 6px; border-radius: 4px; text-decoration: none; font-size: 12px; display: inline-flex; align-items: center;">📞</a>
                  <button type="button" class="popup-quick-sms-btn" data-sms-id="${String((s as any)?.id || (a as any).sender_id || senderPhone || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" data-sms-name="${String(senderName || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" data-sms-phone="${String(senderPhone || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" title="Message interne" style="background: #e0f2fe; color: #075985; padding: 3px 6px; border-radius: 4px; text-decoration: none; font-size: 12px; display: inline-flex; align-items: center; border: none; cursor: pointer;">💬</button>
                </span>
              </div>
              ` : ''}
              ${lastLineContent ? `
              <div class="popup-message">
                ${isAgent && roleMetierLabel ? `<strong style="color:#3b82f6;">🏷️ ${String(lastLineContent).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</strong>` : String(lastLineContent).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}
              </div>
              ` : ''}
              ${(a as any).imagePath ? `
              <div class="popup-image" style="margin-top: 8px; width: 100%; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0; background: #f8fafc;">
                <a href="/api/alerts/attachment/${encodeURIComponent(String((a as any).imagePath))}" target="_blank" rel="noopener noreferrer" style="display: block; width: 100%;">
                  <img src="/api/alerts/attachment/${encodeURIComponent(String((a as any).imagePath))}" alt="Photo alerte" loading="lazy" style="width: 100%; height: auto; max-height: 200px; object-fit: cover; display: block;" />
                </a>
              </div>
              ` : ''}
              ${(a as any).audioPath ? `
              <div class="popup-audio" style="margin-top: 8px; background: #f8fafc; border-radius: 6px; padding: 4px; border: 1px solid #e2e8f0;">
                <audio src="/api/alerts/attachment/${encodeURIComponent(String((a as any).audioPath))}" controls style="width: 100%; height: 26px;" />
              </div>
              ` : ''}
            </div>
          </div>
        `;

        const kind = classifyAlertKind(a.nature, a.title);
        const cfg = ALERT_STYLE[kind];
        const tooltipText = `${displayNature || cfg.label}${departement ? ` · ${departement}` : region && region !== 'N/A' ? ` · ${region}` : ''}`;
        m.bindTooltip(tooltipText, { direction: 'top', offset: [0, -7] });
        m.bindPopup(html, {
          maxWidth: 250,
          minWidth: 200,
          className: 'custom-alert-popup'
        });
        m.on('popupopen', (ev: any) => {
          const popupEl: HTMLElement | null = ev?.popup?.getElement?.() ?? null;
          if (!popupEl) return;
          const copyBtn = popupEl.querySelector('.popup-copy-btn') as HTMLButtonElement | null;
          if (copyBtn) {
            copyBtn.onclick = () => {
              const coords = copyBtn.getAttribute('data-copy-coords') || '';
              (window as any).copyToClipboard?.(coords, copyBtn.id);
            };
          }
          const smsBtn = popupEl.querySelector('.popup-quick-sms-btn') as HTMLButtonElement | null;
          if (smsBtn) {
            smsBtn.onclick = () => {
              window.dispatchEvent(
                new CustomEvent('open-quick-sms', {
                  detail: {
                    id: smsBtn.getAttribute('data-sms-id') || '',
                    name: smsBtn.getAttribute('data-sms-name') || '',
                    phone: smsBtn.getAttribute('data-sms-phone') || '',
                  },
                })
              );
            };
          }
        });

        if (!markersByKind.has(kind)) markersByKind.set(kind, []);
        markersByKind.get(kind)!.push(m);
      });

      // Créer un cluster group par catégorie d'alerte (Feux de brousse, Braconnage, Coupe de bois) avec style cohérent et distinct
      markersByKind.forEach((markers, kind) => {
        if (!markers.length) return;
        const cfg = ALERT_STYLE[kind];
        const clusterGroup = (L as any).markerClusterGroup({
          chunkedLoading: true,
          chunkInterval: 120,
          chunkDelay: 25,
          maxClusterRadius: 44,
          disableClusteringAtZoom: 14,
          zoomToBoundsOnClick: true,
          spiderfyOnMaxZoom: false,
          showCoverageOnHover: false,
          clusterPane: 'alertsPane',
          iconCreateFunction: (cluster: any) => {
            const count = cluster.getChildCount();
            const label = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
            const hasMiniIcon = Boolean(cfg.miniSvg);
            const height = count >= 100 ? 30 : 28;
            const width = hasMiniIcon ? Math.max(40, 24 + label.length * 8) : (count >= 1000 ? 38 : count >= 100 ? 34 : 28);
            return L.divIcon({
              html: `<div title="${count} ${cfg.label.toLowerCase()} - cliquer pour zoomer" style="height:${height}px;min-width:${width}px;padding:0 ${hasMiniIcon ? '8px' : '6px'};border-radius:9999px;background:${cfg.color};color:#fff;border:2px solid #fff;box-shadow:0 0 0 3px ${cfg.halo},0 2px 6px rgba(0,0,0,0.3);display:inline-flex;align-items:center;justify-content:center;gap:4px;font-size:11px;font-weight:700;line-height:1;box-sizing:border-box;">${cfg.miniSvg}<span>${label}</span></div>`,
              className: `alert-cluster-icon alert-cluster-${kind}`,
              iconSize: L.point(width, height),
            });
          },
        });

        clusterGroup.on('layeradd', (e: any) => ensureLayerOnTop(e?.layer));
        clusterGroup.on('animationend', () => clusterGroup.eachLayer((layer: any) => ensureLayerOnTop(layer)));
        clusterGroup.on('spiderfied unspiderfied', () => clusterGroup.eachLayer((layer: any) => ensureLayerOnTop(layer)));

        clusterGroup.addLayers(markers);
        alertsClustersRef.current.set(kind, clusterGroup);
        map.addLayer(clusterGroup);
      });

      // Cleanup: retirer tous les clusters au démontage
      return () => {
        alertsClustersRef.current.forEach((clusterGroup) => {
          if (map.hasLayer(clusterGroup)) {
            map.removeLayer(clusterGroup);
          }
        });
      };
    }, [props.showAlerts, props.alerts, mapReady, alertTypeFilters]);

    // Forcer périodiquement le z-index des alertes pour maintenir la priorité
    useEffect(() => {
      const map = mapRef.current;
      if (!map || props.minimal) return;

      const enforceAlertsPriority = () => {
        ensureAlertsPaneZIndex();
      };

      // Forcer immédiatement
      enforceAlertsPriority();

      // Forcer toutes les 2 secondes pour contrer les bringToFront()
      const interval = setInterval(enforceAlertsPriority, 2000);

      return () => clearInterval(interval);
    }, [props.minimal, mapReady]);

    // Rendu des pépinières (Division Reboisement)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.nurseries && map.hasLayer(layersRef.current.nurseries)) {
        layersRef.current.nurseries.clearLayers();
        map.removeLayer(layersRef.current.nurseries);
      }
      layersRef.current.nurseries = undefined as any;

      if (!props.showNurseries || !Array.isArray(props.nurseries) || !props.nurseries.length) return;

      const group = L.layerGroup();

      const icon = L.divIcon({
        className: 'custom-marker',
        html: `
          <div class="marker-container">
            <svg viewBox="0 0 24 24" class="marker-icon">
              <path fill="#16a34a" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
              <path fill="#bbf7d0" d="M12 6c-1.66 0-3 1.57-3 3.5S10.34 13 12 13s3-1.57 3-3.5S13.66 6 12 6z"/>
            </svg>
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 28],
        popupAnchor: [0, -28],
      });

      props.nurseries.forEach((n) => {
        const lat = Number(n.latitude);
        const lon = Number(n.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const surface = n.surfaceHa != null ? Number(n.surfaceHa) : NaN;
        const surfaceTxt = Number.isFinite(surface) && surface > 0 ? `${surface.toFixed(2)} ha` : 'N/A';
        const locationTxt = [n.commune, n.arrondissement, n.departement, n.region]
          .filter(Boolean)
          .join(', ') || 'N/A';

        const html = `
          <div class="custom-popup">
            <h3>${n.nom || 'Pépinière'}</h3>
            ${n.type ? `<div><b>Type :</b> ${n.type}</div>` : ''}
            <div><b>Surface :</b> ${surfaceTxt}</div>
            <div><b>Localisation :</b> ${locationTxt}</div>
            <div><b>Coordonnées :</b> ${lat.toFixed(5)}, ${lon.toFixed(5)}</div>
          </div>
        `;

        const m = L.marker([lat, lon], { icon });
        m.bindPopup(html, { maxWidth: 320, minWidth: 220, className: 'custom-popup-container' });
        group.addLayer(m);
      });

      if ((group as any).getLayers().length > 0) {
        group.addTo(map);
        layersRef.current.nurseries = group;
      }

      return () => {
        if (layersRef.current.nurseries && map.hasLayer(layersRef.current.nurseries)) {
          map.removeLayer(layersRef.current.nurseries);
        }
        layersRef.current.nurseries = undefined as any;
      };
    }, [props.showNurseries, props.nurseries]);

    // Rendu des zones reboisées (Division Reboisement)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.reforestationZones && map.hasLayer(layersRef.current.reforestationZones)) {
        layersRef.current.reforestationZones.clearLayers();
        map.removeLayer(layersRef.current.reforestationZones);
      }
      layersRef.current.reforestationZones = undefined as any;

      if (!props.showReforestationZones || !Array.isArray(props.reforestationZones) || !props.reforestationZones.length) return;

      const group = L.layerGroup();

      const icon = L.divIcon({
        className: 'custom-marker',
        html: `
          <div class="marker-container">
            <svg viewBox="0 0 24 24" class="marker-icon">
              <path fill="#15803d" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
              <path fill="#facc15" d="M9 13c0-1.66 1.34-3 3-3s3 1.34 3 3-1.34 3-3 3-3-1.34-3-3z"/>
            </svg>
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 28],
        popupAnchor: [0, -28],
      });

      props.reforestationZones.forEach((z) => {
        const lat = Number(z.latitude);
        const lon = Number(z.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const area = z.areaHa != null ? Number(z.areaHa) : NaN;
        const areaTxt = Number.isFinite(area) && area > 0 ? `${area.toFixed(2)} ha` : 'N/A';
        const yearTxt = z.plantingYear != null ? String(z.plantingYear) : 'N/A';
        const locationTxt = [z.commune, z.arrondissement, z.departement, z.region]
          .filter(Boolean)
          .join(', ') || 'N/A';

        const html = `
          <div class="custom-popup">
            <h3>${z.name || 'Zone reboisée'}</h3>
            <div><b>Programme :</b> ${z.program || 'N/A'}</div>
            <div><b>Espèces :</b> ${z.species || 'N/A'}</div>
            <div><b>Année de plantation :</b> ${yearTxt}</div>
            <div><b>Surface :</b> ${areaTxt}</div>
            <div><b>Localisation :</b> ${locationTxt}</div>
            <div><b>Coordonnées :</b> ${lat.toFixed(5)}, ${lon.toFixed(5)}</div>
          </div>
        `;

        const m = L.marker([lat, lon], { icon });
        m.bindPopup(html, { maxWidth: 320, minWidth: 220, className: 'custom-popup-container' });
        group.addLayer(m);
      });

      if ((group as any).getLayers().length > 0) {
        group.addTo(map);
        layersRef.current.reforestationZones = group;
      }

      return () => {
        if (layersRef.current.reforestationZones && map.hasLayer(layersRef.current.reforestationZones)) {
          map.removeLayer(layersRef.current.reforestationZones);
        }
        layersRef.current.reforestationZones = undefined as any;
      };
    }, [props.showReforestationZones, props.reforestationZones]);

    // Rendu des infractions par région en style cluster ambre (cohérent avec Localités & Abattage)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const show = !!props.showInfractionsCounts;
      const counts = props.infractionsCountsByRegion || {};
      // Nettoyer
      if (layersRef.current.infractionsCounts && map.hasLayer(layersRef.current.infractionsCounts)) {
        map.removeLayer(layersRef.current.infractionsCounts);
      }
      layersRef.current.infractionsCounts = undefined as any;
      if (!show || !props.regionsGeoJSON || !props.regionsGeoJSON.features?.length) return;

      // pane dédié pour contrôle du zIndex
      const paneName = 'infractionsCountsPane';
      if (!map.getPane(paneName)) {
        map.createPane(paneName);
      }
      const pane = map.getPane(paneName)!;
      pane.style.zIndex = '850';

      const getRegionName = (props: Record<string, any>): string => {
        return (
          props?.nom || props?.NOM_REGION || props?.nom_region || props?.name || props?.region || ''
        );
      };

      const featureCenter = (geom: any): L.LatLng | null => {
        try {
          const gj = L.geoJSON({ type: 'Feature', properties: {}, geometry: geom } as any);
          const b = gj.getBounds();
          const c = b.getCenter();
          (gj as any).remove();
          return c;
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); return null; }
      };

      const buildInfractionClusterHtml = (total: number, titleAttr: string) => {
        const size = 34;
        const label = total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(total);
        return {
          size,
          html: `<div title="${titleAttr}" style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;cursor:pointer;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));">
            <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" fill="#d97706" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
              <line x1="12" y1="9" x2="12" y2="13.5" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
              <circle cx="12" cy="17" r="1.25" fill="#ffffff"/>
            </svg>
            <span style="position:absolute;top:-4px;right:-6px;min-width:18px;height:18px;padding:0 4px;border-radius:9999px;background:#b45309;color:#ffffff;border:1.5px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.3);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;line-height:1;box-sizing:border-box;">${label}</span>
          </div>`,
        };
      };

      const clusterGroup = (L as any).markerClusterGroup({
        maxClusterRadius: 34,
        disableClusteringAtZoom: 7,
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: false,
        clusterPane: paneName,
        iconCreateFunction: (cluster: any) => {
          const total = cluster
            .getAllChildMarkers()
            .reduce((sum: number, child: any) => sum + Number(child?.options?.infractionCount || 0), 0);
          const { size, html } = buildInfractionClusterHtml(
            total,
            `${total} infraction${total > 1 ? 's' : ''} - cliquer pour zoomer`
          );
          return L.divIcon({
            html,
            className: 'infraction-cluster-icon',
            iconSize: L.point(size, size),
          });
        },
      });

      const markers: L.Marker[] = [];
      for (const f of (props.regionsGeoJSON.features as any[])) {
        const originalName = String(getRegionName(f.properties) || '').trim();
        const name = originalName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        if (!name) continue;
        const count = counts[name] ?? counts[originalName] ?? 0;
        if (!count || count <= 0) continue;
        const center = featureCenter(f.geometry);
        if (!center) continue;

        const { size, html } = buildInfractionClusterHtml(
          count,
          `${originalName} : ${count} infraction${count > 1 ? 's' : ''} - cliquer pour les détails`
        );
        const icon = L.divIcon({
          html,
          className: 'infraction-cluster-icon',
          iconSize: L.point(size, size),
        });
        const m = L.marker(center, { icon, pane: paneName, infractionCount: count } as any);
        m.bindTooltip(`${originalName} : ${count} infraction${count > 1 ? 's' : ''}`, {
          direction: 'top',
          offset: [0, -Math.round(size / 2)],
        });
        if (props.onInfractionsRegionClick) {
          m.on('click', () => props.onInfractionsRegionClick!(originalName));
        }
        markers.push(m);
      }

      if (markers.length > 0) {
        clusterGroup.addLayers(markers);
        clusterGroup.addTo(map);
        layersRef.current.infractionsCounts = clusterGroup;
      }

      return () => {
        if (layersRef.current.infractionsCounts && map.hasLayer(layersRef.current.infractionsCounts)) {
          map.removeLayer(layersRef.current.infractionsCounts);
        }
        layersRef.current.infractionsCounts = undefined as any;
      };
    }, [props.showInfractionsCounts, props.infractionsCountsByRegion, props.regionsGeoJSON, mapReady]);

    // Rendu des abattages / prélèvements en petits points + clusters dynamiques selon le zoom (style Localités, différencié en bordeaux)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const show = !!(props.showHuntingReports || (props.enableHuntingReportsToggle && reportsVisible));
      const data = (props.huntingReports && props.huntingReports.length ? props.huntingReports : internalHuntingReports) || [];

      if (layersRef.current.huntingReports) {
        try {
          map.removeLayer(layersRef.current.huntingReports);
        } catch (e) {
          if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
        }
        layersRef.current.huntingReports = undefined;
      }

      // Gestion de la bannière "Aucune déclaration": ne pas l'afficher avant rendu/fitBounds pour éviter le flicker
      const showNoReportsBanner = (message: string) => {
        if (!noReportsControlRef.current) {
          const NoReportsControl = L.Control.extend({
            onAdd: () => {
              const div = L.DomUtil.create('div', 'info legend leaflet-control leaflet-bar');
              div.style.backgroundColor = 'rgba(255,255,255,0.95)';
              div.style.padding = '8px 12px';
              div.style.border = '1px solid #d1d5db';
              div.style.borderRadius = '8px';
              div.style.boxShadow = '0 1px 5px rgba(0,0,0,0.2)';
              div.style.fontSize = '13px';
              div.style.color = '#374151';
              div.innerHTML = `<strong>Aucune déclaration</strong><br/><span style="font-size:12px;color:#6b7280;">${message}</span>`;
              noReportsElRef.current = div;
              L.DomEvent.disableClickPropagation(div);
              L.DomEvent.disableScrollPropagation(div);
              return div;
            },
            onRemove: function() {}
          });
          noReportsControlRef.current = new NoReportsControl({ position: 'topright' });
          noReportsControlRef.current.addTo(map);
        }
      };
      const hideNoReportsBanner = () => {
        if (noReportsControlRef.current) {
          try { (noReportsControlRef.current as any).remove(); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
          noReportsControlRef.current = null;
          noReportsElRef.current = null;
        }
      };

      let bannerTimer: any;
      const updateNoReportsBanner = () => {
        if (!show) { hideNoReportsBanner(); return; }
        const hasData = data.length > 0;
        if (!hasData) { showNoReportsBanner('Aucun abattage disponible pour ce périmètre'); return; }
        try {
          const bounds = map.getBounds();
          const visibleCount = data.reduce((acc, r) => {
            const lat = Number((r as any).lat);
            const lon = Number((r as any).lon);
            return acc + (Number.isFinite(lat) && Number.isFinite(lon) && bounds.contains([lat, lon]) ? 1 : 0);
          }, 0);
          if (visibleCount === 0) {
            showNoReportsBanner('Aucun prélèvement visible dans la vue actuelle');
          } else {
            hideNoReportsBanner();
          }
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
      };

      if (!show) {
        hideNoReportsBanner();
        return;
      }
      if (!data.length) {
        hideNoReportsBanner();
        return;
      }

      const escapeHtmlReport = (val: unknown): string =>
        String(val ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

      // Petits points bordeaux (distincts des points bleu-vert des localités)
      const abattageDotIcon = L.divIcon({
        html: '<div style="width:11px;height:11px;border-radius:9999px;background:#be123c;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.45);"></div>',
        className: 'abattage-dot-icon',
        iconSize: L.point(11, 11),
        iconAnchor: L.point(5.5, 5.5),
        popupAnchor: [0, -8],
      });

      const abattageRecentDotIcon = L.divIcon({
        html: '<div style="position:relative;width:13px;height:13px;display:flex;align-items:center;justify-content:center;"><div style="position:absolute;inset:-3px;border-radius:9999px;background:rgba(190,18,60,0.28);"></div><div style="position:relative;width:11px;height:11px;border-radius:9999px;background:#be123c;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.45);"></div></div>',
        className: 'abattage-dot-icon abattage-dot-recent',
        iconSize: L.point(13, 13),
        iconAnchor: L.point(6.5, 6.5),
        popupAnchor: [0, -9],
      });

      // Type des éléments de prélèvement utilisés pour les popups
      type ReportItem = NonNullable<typeof props.huntingReports>[number];

      const mkPopup = (r: ReportItem, lat: number, lon: number) => {
        const role = (props.userRole || '').toLowerCase();
        const isHunter = role === 'hunter' || role === 'hunting-guide';
        const species = escapeHtmlReport(r.species || '');
        const scientificName = escapeHtmlReport((r as any).scientificName || '');
        const qty = escapeHtmlReport(r.quantity ?? '');
        const iso = (r.date || '').toString();
        const dt = iso ? new Date(iso) : null;
        const heure = dt && !Number.isNaN(dt.getTime()) ? escapeHtmlReport(dt.toLocaleTimeString()) : '';
        const dateStr = dt && !Number.isNaN(dt.getTime()) ? escapeHtmlReport(dt.toLocaleDateString()) : '';
        const commune = escapeHtmlReport(r.commune || '');
        const permit = escapeHtmlReport(r.permitNumber || '');
        const niceCoords = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        const photoHtml = r.photoUrl
          ? `<div class="scodi-report-photo" style="margin:8px 0 6px; width:100%; border-radius:8px; overflow:hidden; border:1px solid #e2e8f0; background:#f8fafc;"><a href="${escapeHtmlReport(r.photoUrl)}" target="_blank" rel="noopener noreferrer" style="display:block; width:100%;"><img src="${escapeHtmlReport(r.photoUrl)}" alt="photo" onerror="var w=this.closest('.scodi-report-photo');if(w)w.style.display='none';" style="width:100%; height:auto; max-height:260px; object-fit:cover; display:block;"/></a></div>`
          : '';

        if (isHunter) {
          return `
            <div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Helvetica Neue, Arial, sans-serif; font-size:12px; line-height:1.45;">
              <div style="font-weight:700; font-size:13px; color:#9f1239; margin-bottom:6px; display:flex; align-items:center; gap:6px;">
                <span style="width:8px;height:8px;border-radius:9999px;background:#be123c;display:inline-block;"></span>
                <span>Abattage</span>
                ${heure ? `<span style="color:#475569; font-weight:600;">• ${heure}</span>` : ''}
              </div>
              <div><strong>Espèce :</strong> ${species || '-'}</div>
              <div><strong>Quantité :</strong> ${qty || '-'}${dateStr ? ` · <strong>Date :</strong> <span style="color:#be123c;">${dateStr}</span>` : ''}</div>
              ${photoHtml}
            </div>
          `;
        }

        return `
          <div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Helvetica Neue, Arial, sans-serif; font-size:12px; line-height:1.45;">
            <div style="font-weight:700; font-size:13px; color:#9f1239; margin-bottom:6px; display:flex; align-items:center; gap:6px;">
              <span style="width:8px;height:8px;border-radius:9999px;background:#be123c;display:inline-block;"></span>
              <span>Abattage</span>
              ${heure ? `<span style="color:#475569; font-weight:600;">• ${heure}</span>` : ''}
            </div>
            <div><strong>Espèce :</strong> ${species || '-'}</div>
            ${scientificName ? `<div style="color:#6b7280; margin-top:2px; font-style:italic;">${scientificName}</div>` : ''}
            ${photoHtml}
            <div style="margin-top:4px;"><strong>Quantité :</strong> ${qty || '-'}${dateStr ? ` · <strong>Date :</strong> <span style="color:#be123c;">${dateStr}</span>` : ''}</div>
            <div><strong>Commune :</strong> ${commune || '-'}</div>
            <div><strong>Numéro de permis :</strong> ${permit || '-'}</div>
            <div style="margin-top:4px;color:#475569;font-family:monospace;font-size:11px;">GPS : ${niceCoords}</div>
          </div>
        `;
      };

      const clusterGroup = (L as any).markerClusterGroup({
        chunkedLoading: true,
        chunkInterval: 120,
        chunkDelay: 25,
        maxClusterRadius: 44,
        disableClusteringAtZoom: 14,
        zoomToBoundsOnClick: true,
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: false,
        clusterPane: 'huntingReportsPane',
        iconCreateFunction: (cluster: any) => {
          const count = cluster.getChildCount();
          const size = count >= 1000 ? 38 : count >= 100 ? 34 : 28;
          const label = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
          return L.divIcon({
            html: `<div title="${count} abattage${count > 1 ? 's' : ''} - cliquer pour zoomer" style="width:${size}px;height:${size}px;border-radius:9999px;background:#be123c;color:#fff;border:2px solid #fff;box-shadow:0 0 0 3px rgba(190,18,60,0.22),0 2px 6px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${label}</div>`,
            className: 'abattage-cluster-icon',
            iconSize: L.point(size, size),
          });
        },
      });

      const markers: L.Marker[] = [];
      const reportCoordSlots = new Map<string, number>();
      const now = Date.now();
      for (const r of data) {
        const lat = Number(r.lat);
        const lon = Number(r.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const coordKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
        const slot = reportCoordSlots.get(coordKey) ?? 0;
        reportCoordSlots.set(coordKey, slot + 1);
        let plotLat = lat;
        let plotLon = lon;
        if (slot > 0) {
          const angle = ((slot - 1) * 60) * (Math.PI / 180);
          const ring = Math.floor((slot - 1) / 6) + 1;
          const radius = 0.00009 * ring;
          plotLat = lat + Math.sin(angle) * radius;
          plotLon = lon + Math.cos(angle) * radius;
        }
        const t = r.date ? new Date(String(r.date)).getTime() : 0;
        const recent = !!t && (now - t) <= 2 * 60 * 60 * 1000;
        const marker = L.marker([plotLat, plotLon], {
          icon: recent ? abattageRecentDotIcon : abattageDotIcon,
          pane: 'huntingReportsPane' as any,
        });
        const spLabel = r.species ? String(r.species) : 'Abattage';
        const qtyVal = Number(r.quantity);
        const tooltipLabel = Number.isFinite(qtyVal) && qtyVal > 0 ? `${spLabel} (×${qtyVal})` : spLabel;
        marker.bindTooltip(escapeHtmlReport(tooltipLabel), { direction: 'top', offset: [0, -7] });
        marker.bindPopup(mkPopup(r, lat, lon), { maxWidth: 320, minWidth: 220, className: 'custom-popup-container' });
        markers.push(marker);
      }

      if (markers.length > 0) {
        clusterGroup.addLayers(markers);
        clusterGroup.addTo(map);
        layersRef.current.huntingReports = clusterGroup;

        try {
          const bounds = clusterGroup.getBounds();
          if (bounds && bounds.isValid()) {
            map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
            hideNoReportsBanner();
          }
        } catch (err) {
          console.warn('[MapComponent] fitBounds abattages failed:', err);
        }
      }

      bannerTimer = setTimeout(() => updateNoReportsBanner(), 50);
      map.once('moveend', updateNoReportsBanner);

      return () => {
        try { if (bannerTimer) clearTimeout(bannerTimer); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
        try { map.off('moveend', updateNoReportsBanner as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
        hideNoReportsBanner();
        if (layersRef.current.huntingReports && mapRef.current) {
          try { mapRef.current.removeLayer(layersRef.current.huntingReports); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e); }
          layersRef.current.huntingReports = undefined;
        }
      };
    }, [props.showHuntingReports, props.huntingReports, internalHuntingReports, reportsVisible, props.userRole]);

    const updateTotalAlertsControl = () => {
      if (!totalAlertsElRef.current) return;
      const progressText = computeProgressText(loadProgress);
      totalAlertsElRef.current.innerHTML = `
        <span class="map-total-alerts-progress" style="color:#0f766e;font-weight:600;white-space:nowrap;${progressText ? '' : 'display:none;'}">
          ${progressText}
        </span>
        <span class="map-total-alerts-count" style="white-space:nowrap;">
          <strong>SCoDi_00491/</strong>
        </span>
      `;
    };

    useEffect(() => {
      updateTotalAlertsControl();
    }, [props.alerts, loadProgress]);

    useEffect(() => {
      if (mapRef.current && regionsGeoJSON && mapRef.current.getContainer()) {
        const map = mapRef.current;
        const container = map.getContainer();
        if (!container || !document.body.contains(container)) {
          console.warn('Map container DOM absent, skip regions add/remove');
          return;
        }
        if (layersRef.current.regions) {
          map.removeLayer(layersRef.current.regions);
          layersRef.current.regions = undefined;
        }
        if (showRegions && Array.isArray(regionsGeoJSON?.features)) {
          // Filtrer les features strictement valides
          const validFeatures = regionsGeoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && f.geometry.type
          );
          console.log('Régions features valides:', validFeatures.length, validFeatures);
          if (validFeatures.length > 0) {
            const geoJsonData = { ...regionsGeoJSON, features: validFeatures };

            // Ensure regions pane exists (below departements)
            if (!map.getPane('regionsPane')) {
              map.createPane('regionsPane');
              const paneEl = map.getPane('regionsPane');
              if (paneEl) paneEl.style.zIndex = '400';
            }

            layersRef.current.regions = L.geoJSON(geoJsonData, {
              style: getRegionStyle,
              onEachFeature: onEachRegionFeature,
              pane: 'regionsPane',
            }).addTo(map);

            // Assurer la visibilité: cadrer sur les régions chargées
            try {
              const b = layersRef.current.regions.getBounds();
              if (b && b.isValid()) {
                map.fitBounds(b, { padding: [30, 30] });
              }
            } catch (e) {
              console.warn('[REGIONS] fitBounds failed:', e);
            }

            // Diagnostics: liste des régions sans correspondance de statut
            try {
              const statuses = regionStatuses || {};
              const statusKeys = Object.keys(statuses);
              const normalizedStatusKeys = new Set(statusKeys.map(k => normalizeRegionName(k)));
              const unmatched: string[] = [];
              validFeatures.forEach((f: any) => {
                const p: any = f.properties || {};
                const name: string | undefined = p?.nom || p?.NOM_REGION;
                if (!name) { unmatched.push('(sans nom)'); return; }
                const norm = normalizeRegionName(name);
                if (!normalizedStatusKeys.has(norm)) unmatched.push(name);
              });
              if (unmatched.length) {
                console.warn('[REGIONS][DIAG] Noms de régions sans statut correspondant:', unmatched);
              }
            } catch (e) {
              console.warn('[REGIONS][DIAG] Échec du diagnostic des correspondances de statut:', e);
            }
          }
        }
      }
    }, [showRegions, regionsGeoJSON, regionStatuses, props.colorizeRegionsByStatus]);

    useEffect(() => {
      if (mapRef.current && departementsGeoJSON && mapRef.current.getContainer()) {
        const map = mapRef.current;
        const container = map.getContainer();
        console.log('[DEBUG] mapRef.current:', map);
        console.log('[DEBUG] mapRef.current.getContainer():', container);
        console.log('[DEBUG] container in DOM:', !!container && document.body.contains(container));
        if (!container || !document.body.contains(container)) {
          console.warn('Map container DOM absent, skip departements add/remove');
          return;
        }
        // Remove existing layer if any
        if (layersRef.current.departements) {
          map.removeLayer(layersRef.current.departements);
          layersRef.current.departements = undefined;
        }

        if (showDepartements) {
          const features = Array.isArray(departementsGeoJSON.features) ? departementsGeoJSON.features : [];
          const validFeatures = features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && f.geometry.type
          );
          if (validFeatures.length > 0) {
            const geoJsonData = { ...departementsGeoJSON, features: validFeatures };

            // Ensure pane exists
            if (!map.getPane('departementsPane')) {
              map.createPane('departementsPane');
              const paneEl = map.getPane('departementsPane');
              if (paneEl) paneEl.style.zIndex = '610'; // toujours au-dessus des régions (400)
            }

            try {
              const statusColor = (s?: string): string | undefined => {
                switch ((s || '').toLowerCase()) {
                  case 'open':
                  case 'ouverte':
                    return '#34D399'; // vert
                  case 'partial':
                  case 'partielle':
                  case 'partiellement ouverte':
                    return '#FBBF24'; // jaune
                  case 'closed':
                  case 'fermee':
                  case 'fermée':
                    return '#EF4444'; // rouge
                  default:
                    return undefined; // inconnu -> laisser fallback
                }
              };

              layersRef.current.departements = L.geoJSON(geoJsonData, {
                style: (feature) => {
                  const p: any = feature?.properties || {};
                  // Si le bouton Statuts est OFF, neutraliser la coloration (fond quasi transparent)
                  if (!props.colorizeRegionsByStatus) {
                    return {
                      color: '#334155',
                      weight: 2,
                      opacity: 1,
                      fillColor: 'transparent',
                      fillOpacity: 0,
                    };
                  }
                  // Sinon, appliquer la couleur par statut/couleur du département exclusivement
                  const fill: string | undefined = p.color || p.couleur || statusColor(p.statut || p.status || p.statut_chasse || p.statuts_chasse);
                  // Si pas d'info de statut/couleur au niveau du département, pas de remplissage
                  if (!fill) {
                    return {
                      color: '#334155',
                      weight: 2,
                      opacity: 1,
                      fillColor: 'transparent',
                      fillOpacity: 0,
                    };
                  }
                  return {
                    color: '#334155',
                    weight: 2,
                    opacity: 1,
                    fillColor: fill,
                    fillOpacity: 0.6, // couleurs pleines (non transparentes) pour les départements
                  };
                },
                pane: 'departementsPane',
                onEachFeature: (feature, layer) => {
                  const p: any = feature.properties || {};
                  const name = p.nom_dep || p.nom || p.name;
                  if (!props.colorizeRegionsByStatus) {
                    const content = name ? `<div style="background:#d1fae5;padding:6px 8px;border-radius:6px;"><b>${name}</b></div>` : '';
                    if (content) (layer as any).bindPopup(content);
                  } else {
                    const s = (p.statut || p.status || p.statut_chasse || p.statuts_chasse || '').toString();
                    const label = s.toLowerCase() === 'open' ? 'Ouvert'
                      : s.toLowerCase() === 'partial' ? 'Partiel'
                      : s.toLowerCase() === 'closed' ? 'Fermé'
                      : s || '';
                    const lines = [name ? `<b>${name}</b>` : '', label ? `<div>Statut: ${label}</div>` : ''].filter(Boolean).join('');
                    if (lines) (layer as any).bindPopup(lines);
                  }

                  // Interactions comme pour les régions: survol + clic
                  layer.on({
                    mouseover: (e: any) => {
                      const l = e.target;
                      l.setStyle({
                        weight: 3,
                        color: '#111827',
                        fillOpacity: 0.65
                      });
                      if ((l as any).bringToFront) (l as any).bringToFront();
                      ensureAlertsPaneZIndex();
                    },
                    mouseout: (e: any) => {
                      // Préserver la sélection en mode statut OFF
                      if (!props.colorizeRegionsByStatus && selectedDepartementLayerRef.current === e.target) {
                        return;
                      }
                      layersRef.current.departements?.resetStyle(e.target);
                    },
                    click: (e: any) => {
                      const map = mapRef.current;
                      if (map && (e.target as any).getBounds) {
                        map.fitBounds((e.target as any).getBounds());
                      }
                      // Surlignage jaune persistant quand contrôle statut OFF
                      if (!props.colorizeRegionsByStatus) {
                        // Toggle: re-click to deselect
                        if (selectedDepartementLayerRef.current === (e.target as any)) {
                          if (layersRef.current.departements) {
                            try { (layersRef.current.departements as any).resetStyle(selectedDepartementLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                          }
                          selectedDepartementLayerRef.current = null;
                        } else {
                          if (selectedDepartementLayerRef.current && layersRef.current.departements) {
                            try { (layersRef.current.departements as any).resetStyle(selectedDepartementLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                          }
                          selectedDepartementLayerRef.current = e.target as any;
                          (e.target as any).setStyle({ color: '#FFD700', weight: 3 });
                          if ((e.target as any).bringToFront) (e.target as any).bringToFront();
                          // Forcer les alertes à rester prioritaires après bringToFront
                          ensureAlertsPaneZIndex();
                        }
                      }
                    }
                  });
                }
              }).addTo(map);

              // Assurer la visibilité: cadrer sur les départements chargés si couche activée
              try {
                const b = layersRef.current.departements.getBounds();
                if (b && b.isValid()) {
                  map.fitBounds(b, { padding: [30, 30] });
                }
              } catch (e) {
                console.warn('[DEPARTEMENTS] fitBounds failed:', e);
              }
            } catch (e) {
              console.error('[DEBUG] Erreur lors de addTo(map) pour departements:', e);
            }
          }
        }
      }
    }, [departementsGeoJSON, showDepartements, props.colorizeRegionsByStatus]);

    // Communes layer from props/toggle
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.communes) {
        map.removeLayer(layersRef.current.communes);
        layersRef.current.communes = undefined;
      }
      selectedCommuneLayerRef.current = null;

      if (!showCommunes || !communesGeoJSON || !Array.isArray(communesGeoJSON.features) || communesGeoJSON.features.length === 0) {
        return;
      }

      if (!map.getPane('communesPane')) {
        map.createPane('communesPane');
        const paneEl = map.getPane('communesPane');
        if (paneEl) paneEl.style.zIndex = '615';
      }

      const statusColor = (statusRaw: any): string | undefined => {
        const val = typeof statusRaw === 'string' ? statusRaw.toLowerCase() : statusRaw;
        if (val === true || val === 'open' || val === 'ouverte') return '#34D399';
        if (val === false || val === 'closed' || val === 'fermee' || val === 'fermée') return '#EF4444';
        if (val === 'partial' || val === 'partielle' || val === 'partiellement ouverte') return '#FBBF24';
        return undefined;
      };

      const geoJsonData: GeoJSON.FeatureCollection = {
        ...communesGeoJSON,
        features: communesGeoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && (f.geometry as any).type)
      } as any;

      const layer = L.geoJSON(geoJsonData as any, {
        pane: 'communesPane' as any,
        style: (feature: GeoJSON.Feature) => {
          const p: any = feature?.properties || {};
          if (!colorizeRegionsByStatus) {
            return {
              color: '#475569',
              weight: 1.3,
              opacity: 1,
              fillColor: '#cbd5f5',
              fillOpacity: 0.25,
            };
          }
          const color = p.color || p.couleur || statusColor(p.statut ?? p.status ?? p.statut_chasse ?? p.statuts_chasse);
          if (!color) {
            return {
              color: '#475569',
              weight: 1.5,
              opacity: 1,
              fillColor: 'transparent',
              fillOpacity: 0,
            };
          }
          return {
            color: '#1f2937',
            weight: 1.5,
            opacity: 1,
            fillColor: color,
            fillOpacity: 0.55,
          };
        },
        onEachFeature: (feature: GeoJSON.Feature, layer: L.Layer) => {
          const p: any = feature?.properties || {};
          const name = p.nom || p.name || p.libelle || p.commune || p.code || 'Commune';
          const statusRaw = p.statut ?? p.status ?? p.statut_chasse ?? p.statuts_chasse;
          const statusLabel = (() => {
            if (statusRaw === true) return 'Ouverte';
            if (statusRaw === false) return 'Fermée';
            const val = typeof statusRaw === 'string' ? statusRaw.toLowerCase() : '';
            if (val === 'open' || val === 'ouverte') return 'Ouverte';
            if (val === 'closed' || val === 'fermee' || val === 'fermée') return 'Fermée';
            if (val === 'partial' || val === 'partielle') return 'Partielle';
            return statusRaw ?? '';
          })();

          if (!colorizeRegionsByStatus) {
            const content = `<div style="padding:6px 8px;">${name ? `<div style="font-weight:600;">${name}</div>` : ''}</div>`;
            if (content) (layer as any).bindPopup(content);
          } else {
            const html = `
              <div style="font-weight:600;">${name}</div>
              ${statusLabel ? `<div style="font-size:12px;color:#374151;">Statut: ${statusLabel}</div>` : ''}
            `;
            (layer as any).bindPopup(html);
          }

          layer.on({
            mouseover: (e: any) => {
              const l = e.target;
              l.setStyle({ weight: 2.2, color: '#1d4ed8', fillOpacity: Math.max(0.6, (l.options.fillOpacity ?? 0.4)) });
              if ((l as any).bringToFront) (l as any).bringToFront();
              ensureAlertsPaneZIndex();
            },
            mouseout: (e: any) => {
              if (!colorizeRegionsByStatus && selectedCommuneLayerRef.current === e.target) {
                return;
              }
              layersRef.current.communes?.resetStyle(e.target);
            },
            click: (e: any) => {
              if ((e.target as any).getBounds) {
                try { map.fitBounds((e.target as any).getBounds()); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
              }
              if (!colorizeRegionsByStatus) {
                if (selectedCommuneLayerRef.current === (e.target as any)) {
                  if (layersRef.current.communes) {
                    try { (layersRef.current.communes as any).resetStyle(selectedCommuneLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  }
                  selectedCommuneLayerRef.current = null;
                } else {
                  if (selectedCommuneLayerRef.current && layersRef.current.communes) {
                    try { (layersRef.current.communes as any).resetStyle(selectedCommuneLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  }
                  selectedCommuneLayerRef.current = e.target as any;
                  (e.target as any).setStyle({ color: '#f59e0b', weight: 2.4 });
                  if ((e.target as any).bringToFront) (e.target as any).bringToFront();
                  ensureAlertsPaneZIndex();
                }
              }
            }
          });
        }
      } as any);

      layersRef.current.communes = layer as any;
      layer.addTo(map);
      try {
        const bounds = (layer as any).getBounds?.();
        if (bounds && bounds.isValid && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (error) {
        console.warn('[MapComponent] fitBounds communes failed:', error);
      }
    }, [communesGeoJSON, showCommunes, colorizeRegionsByStatus]);

    // Arrondissements layer from props/toggle
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.arrondissements) {
        map.removeLayer(layersRef.current.arrondissements);
        layersRef.current.arrondissements = undefined;
      }
      selectedArrondissementLayerRef.current = null;

      if (!showArrondissements || !arrondissementsGeoJSON || !Array.isArray(arrondissementsGeoJSON.features) || arrondissementsGeoJSON.features.length === 0) {
        return;
      }

      if (!map.getPane('arrondissementsPane')) {
        map.createPane('arrondissementsPane');
        const paneEl = map.getPane('arrondissementsPane');
        if (paneEl) paneEl.style.zIndex = '618';
      }

      const statusColor = (statusRaw: any): string | undefined => {
        const val = typeof statusRaw === 'string' ? statusRaw.toLowerCase() : statusRaw;
        if (val === 'open' || val === 'ouverte') return '#4ade80';
        if (val === 'closed' || val === 'fermee' || val === 'fermée') return '#f87171';
        if (val === 'partial' || val === 'partielle') return '#facc15';
        return undefined;
      };

      const geoJsonData: GeoJSON.FeatureCollection = {
        ...arrondissementsGeoJSON,
        features: arrondissementsGeoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && (f.geometry as any).type)
      } as any;

      const layer = L.geoJSON(geoJsonData as any, {
        pane: 'arrondissementsPane' as any,
        style: (feature: GeoJSON.Feature) => {
          const p: any = feature?.properties || {};
          if (!colorizeRegionsByStatus) {
            return {
              color: '#0f172a',
              weight: 1.4,
              opacity: 1,
              fillColor: '#fde68a',
              fillOpacity: 0.22,
              dashArray: '4 3'
            };
          }
          const color = p.color || p.couleur || statusColor(p.statut ?? p.status ?? p.statut_chasse ?? p.statuts_chasse);
          if (!color) {
            return {
              color: '#0f172a',
              weight: 1.4,
              opacity: 1,
              fillColor: 'transparent',
              fillOpacity: 0,
              dashArray: '4 3'
            };
          }
          return {
            color: '#111827',
            weight: 1.4,
            opacity: 1,
            fillColor: color,
            fillOpacity: 0.5,
            dashArray: '4 3'
          };
        },
        onEachFeature: (feature: GeoJSON.Feature, layer: L.Layer) => {
          const p: any = feature?.properties || {};
          const name = p.nom || p.name || p.libelle || p.arrondissement || p.code || 'Arrondissement';
          const statusRaw = p.statut ?? p.status ?? p.statut_chasse ?? p.statuts_chasse;
          const statusLabel = (() => {
            if (!statusRaw && statusRaw !== false) return '';
            const val = typeof statusRaw === 'string' ? statusRaw.toLowerCase() : statusRaw;
            if (val === 'open' || val === 'ouverte') return 'Ouvert';
            if (val === 'closed' || val === 'fermee' || val === 'fermée') return 'Fermé';
            if (val === 'partial' || val === 'partielle') return 'Partiel';
            return statusRaw ?? '';
          })();

          const html = colorizeRegionsByStatus
            ? `
              <div style="font-weight:600;">${name}</div>
              ${statusLabel ? `<div style="font-size:12px;color:#374151;">Statut: ${statusLabel}</div>` : ''}
            `
            : `<div style="padding:6px 8px;"><div style="font-weight:600;">${name}</div></div>`;
          (layer as any).bindPopup(html);

          layer.on({
            mouseover: (e: any) => {
              const l = e.target;
              l.setStyle({ weight: 2, color: '#2563eb', fillOpacity: Math.max(0.6, (l.options.fillOpacity ?? 0.4)) });
              if ((l as any).bringToFront) (l as any).bringToFront();
              ensureAlertsPaneZIndex();
            },
            mouseout: (e: any) => {
              if (!colorizeRegionsByStatus && selectedArrondissementLayerRef.current === e.target) {
                return;
              }
              layersRef.current.arrondissements?.resetStyle(e.target);
            },
            click: (e: any) => {
              if ((e.target as any).getBounds) {
                try { map.fitBounds((e.target as any).getBounds()); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
              }
              if (!colorizeRegionsByStatus) {
                if (selectedArrondissementLayerRef.current === (e.target as any)) {
                  if (layersRef.current.arrondissements) {
                    try { (layersRef.current.arrondissements as any).resetStyle(selectedArrondissementLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  }
                  selectedArrondissementLayerRef.current = null;
                } else {
                  if (selectedArrondissementLayerRef.current && layersRef.current.arrondissements) {
                    try { (layersRef.current.arrondissements as any).resetStyle(selectedArrondissementLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
                  }
                  selectedArrondissementLayerRef.current = e.target as any;
                  (e.target as any).setStyle({ color: '#a855f7', weight: 2.1 });
                  if ((e.target as any).bringToFront) (e.target as any).bringToFront();
                  ensureAlertsPaneZIndex();
                }
              }
            }
          });
        }
      } as any);

      layersRef.current.arrondissements = layer as any;
      layer.addTo(map);
      try {
        const bounds = (layer as any).getBounds?.();
        if (bounds && bounds.isValid && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [24, 24], maxZoom: 11 });
        }
      } catch (error) {
        console.warn('[MapComponent] fitBounds arrondissements failed:', error);
      }
    }, [arrondissementsGeoJSON, showArrondissements, colorizeRegionsByStatus]);

    // Localités layer from props/toggle (clustering haute performance filtré selon l'utilisateur connecté)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.localites) {
        map.removeLayer(layersRef.current.localites);
        layersRef.current.localites = undefined;
      }

      if (!showLocalites || !localitesGeoJSON || !Array.isArray(localitesGeoJSON.features) || localitesGeoJSON.features.length === 0) {
        return;
      }

      const escapeHtmlLocalite = (val: unknown): string =>
        String(val ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

      const clusterGroup = (L as any).markerClusterGroup({
        chunkedLoading: true,
        chunkInterval: 120,
        chunkDelay: 25,
        removeOutsideVisibleBounds: true,
        maxClusterRadius: 44,
        disableClusteringAtZoom: 13,
        zoomToBoundsOnClick: true,
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: false,
        iconCreateFunction: (cluster: any) => {
          const count = cluster.getChildCount();
          const size = count >= 1000 ? 38 : count >= 100 ? 34 : 28;
          const label = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
          return L.divIcon({
            html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:#0f766e;color:#fff;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${label}</div>`,
            className: 'localite-cluster-icon',
            iconSize: L.point(size, size),
          });
        },
      });

      const dotIcon = L.divIcon({
        html: '<div style="width:10px;height:10px;border-radius:9999px;background:#0d9488;border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.4);"></div>',
        className: 'localite-dot-icon',
        iconSize: L.point(10, 10),
        iconAnchor: L.point(5, 5),
      });

      const markers: L.Marker[] = [];
      for (const f of localitesGeoJSON.features) {
        const geom: any = f?.geometry;
        if (!geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates) || geom.coordinates.length < 2) continue;
        const lon = Number(geom.coordinates[0]);
        const lat = Number(geom.coordinates[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

        const p: any = f.properties || {};
        const nom = escapeHtmlLocalite(p.nom || p.name || 'Localité');
        const commune = p.commune ? escapeHtmlLocalite(p.commune) : '';
        const arrondissement = p.arrondissement ? escapeHtmlLocalite(p.arrondissement) : '';
        const departement = p.departement ? escapeHtmlLocalite(p.departement) : '';
        const region = p.region ? escapeHtmlLocalite(p.region) : '';

        const marker = L.marker([lat, lon], { icon: dotIcon });
        marker.bindTooltip(nom, { direction: 'top', offset: [0, -6] });

        const rows: string[] = [];
        if (commune) rows.push(`<div><strong>Commune :</strong> ${commune}</div>`);
        if (arrondissement) rows.push(`<div><strong>Arrondissement :</strong> ${arrondissement}</div>`);
        if (departement) rows.push(`<div><strong>Département :</strong> ${departement}</div>`);
        if (region) rows.push(`<div><strong>Région :</strong> ${region}</div>`);
        rows.push(`<div style="margin-top:4px;color:#475569;font-family:monospace;font-size:11px;">GPS : ${lat.toFixed(5)}, ${lon.toFixed(5)}</div>`);

        marker.bindPopup(
          `<div style="min-width:180px;font-size:12px;line-height:1.45;">
            <div style="font-weight:700;font-size:13px;color:#0f766e;margin-bottom:4px;">${nom}</div>
            ${rows.join('')}
          </div>`
        );
        markers.push(marker);
      }

      if (markers.length > 0) {
        clusterGroup.addLayers(markers);
        clusterGroup.addTo(map);
        layersRef.current.localites = clusterGroup;

        // Centrer automatiquement sur les localités si le périmètre est restreint (non national)
        try {
          const scopeLevel = (localitesGeoJSON as any)?.scope?.level;
          if (scopeLevel && scopeLevel !== 'national') {
            const bounds = clusterGroup.getBounds();
            if (bounds && bounds.isValid()) {
              map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
            }
          }
        } catch (err) {
          console.warn('[MapComponent] fitBounds localites failed:', err);
        }
      }

      return () => {
        if (layersRef.current.localites && mapRef.current) {
          mapRef.current.removeLayer(layersRef.current.localites);
          layersRef.current.localites = undefined;
        }
      };
    }, [localitesGeoJSON, showLocalites]);

    // Eco-zones layer from props/toggle
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.ecoZones) {
        map.removeLayer(layersRef.current.ecoZones);
        layersRef.current.ecoZones = undefined;
      }

      if (props.showEcoZones && props.ecoZonesGeoJSON && Array.isArray(props.ecoZonesGeoJSON.features)) {
        const valid = props.ecoZonesGeoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && f.geometry.type
        );
        if (valid.length > 0) {
          if (!map.getPane('ecoZonesPane')) {
            map.createPane('ecoZonesPane');
            const paneEl = map.getPane('ecoZonesPane');
            if (paneEl) paneEl.style.zIndex = '415';
          }
          const data = { ...props.ecoZonesGeoJSON, features: valid } as GeoJSON.FeatureCollection;
          try {
            // Variable pour stocker la couche sélectionnée
            let selectedLayer: any = null;

            layersRef.current.ecoZones = L.geoJSON(data, {
              style: () => ({
                color: '#2E7D32',
                weight: 1,
                fillOpacity: 0.25,
                fillColor: '#2E7D32'
              }),
              pane: 'ecoZonesPane',
              onEachFeature: (feature, layer) => {
                const p: any = feature.properties || {};
                const name = p.nom || p.name || p.NAME;
                if (name) (layer as any).bindPopup(String(name));

                // Ajouter l'effet de sélection au clic
                layer.on('click', function(e: any) {
                  // Réinitialiser le style de la couche précédemment sélectionnée
                  if (selectedLayer && selectedLayer !== e.target) {
                    selectedLayer.setStyle({
                      fillColor: '#2E7D32',
                      fillOpacity: 0.25,
                      color: '#2E7D32',
                      weight: 1
                    });
                  }

                  // Appliquer le style de sélection (jaune transparent)
                  e.target.setStyle({
                    fillColor: '#FFFF00',  // Jaune
                    fillOpacity: 0.5,       // Transparent (50%)
                    color: '#FFD700',       // Contour jaune doré
                    weight: 3               // Contour plus épais
                  });

                  // Forcer les alertes à rester prioritaires après sélection
                  if (map) {
                    const alertsPane = map.getPane('alertsPane');
                    if (alertsPane) alertsPane.style.zIndex = '800';
                  }

                  // Mettre à jour la référence de la couche sélectionnée
                  selectedLayer = e.target;

                  // Empêcher la propagation du clic à la carte
                  L.DomEvent.stopPropagation(e);
                });

                // Réinitialiser au survol (optionnel)
                layer.on('mouseover', function(e: any) {
                  if (e.target !== selectedLayer) {
                    e.target.setStyle({
                      fillOpacity: 0.4,
                      weight: 2
                    });
                  }
                });

                layer.on('mouseout', function(e: any) {
                  if (e.target !== selectedLayer) {
                    e.target.setStyle({
                      fillOpacity: 0.25,
                      weight: 1
                    });
                  }
                });
              }
            }).addTo(map);
          } catch (e) {
            console.error('[DEBUG] EcoZones: Error adding layer:', e);
          }
        }
      }
    }, [props.ecoZonesGeoJSON, props.showEcoZones]);

    // Protected zones layer (Forêts)
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.protectedZones) {
        map.removeLayer(layersRef.current.protectedZones);
        layersRef.current.protectedZones = undefined;
      }

      if (props.showProtectedZones && props.protectedZonesGeoJSON && Array.isArray(props.protectedZonesGeoJSON.features)) {
        const valid = props.protectedZonesGeoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && f.geometry.type
        );
        if (valid.length > 0) {
          if (!map.getPane('protectedZonesPane')) {
            map.createPane('protectedZonesPane');
            const paneEl = map.getPane('protectedZonesPane');
            // Above regions (600), departements (610), ecoZones (415/620), but below amodiees/zics (630)
            if (paneEl) paneEl.style.zIndex = '625';
          }
          const data = { ...props.protectedZonesGeoJSON, features: valid } as GeoJSON.FeatureCollection;
          try {
            layersRef.current.protectedZones = L.geoJSON(data, {
              style: () => ({ color: '#065f46', weight: 1, fillOpacity: 0.2 }),
              pane: 'protectedZonesPane',
              onEachFeature: (feature, layer) => {
                const p: any = feature.properties || {};
                const html = `
                  <div>
                    <strong>Zone protégée</strong><br/>
                    ${p.name ? `Nom: ${p.name}<br/>` : ''}
                    ${p.type ? `Type: ${p.type}<br/>` : ''}
                    ${p.surface_ha ? `Surface (ha): ${p.surface_ha}<br/>` : ''}
                    ${p.perimetre_m ? `Périmètre (m): ${p.perimetre_m}<br/>` : ''}
                  </div>`;
                (layer as any).bindPopup(html);
              }
            }).addTo(map);
          } catch (e) {
            console.error('[DEBUG] ProtectedZones: Error adding layer:', e);
          }
        }
      }
    }, [protectedZonesGeoJSON, showProtectedZones]);

    // Helper pour rendre les zones protégées par type
    const renderProtectedZoneType = (
      layerKey: string,
      geoJSON: GeoJSON.FeatureCollection | null | undefined,
      show: boolean,
      color: string,
      zIndex: string,
      typeLabel: string,
      borderColor?: string // Couleur du contour optionnelle
    ) => {
      const map = mapRef.current;
      if (!map) return;

      // Nettoyer la couche existante
      if ((layersRef.current as any)[layerKey]) {
        map.removeLayer((layersRef.current as any)[layerKey]);
        (layersRef.current as any)[layerKey] = undefined;
      }

      if (show && geoJSON && Array.isArray(geoJSON.features)) {
        const valid = geoJSON.features.filter((f: any) => f.geometry && typeof f.geometry === 'object' && f.geometry.type
        );
        if (valid.length > 0) {
          const paneName = `${layerKey}Pane`;
          if (!map.getPane(paneName)) {
            map.createPane(paneName);
            const paneEl = map.getPane(paneName);
            if (paneEl) paneEl.style.zIndex = zIndex;
          }
          const data = { ...geoJSON, features: valid } as GeoJSON.FeatureCollection;
          try {
            (layersRef.current as any)[layerKey] = L.geoJSON(data, {
              style: () => ({
                color: borderColor || color, // Utiliser borderColor si fourni, sinon color
                weight: 3, // Augmenté à 3 pour meilleure visibilité
                fillColor: color, // Couleur de remplissage
                fillOpacity: 0.3
              }),
              pane: paneName,
              onEachFeature: (feature, layer) => {
                const p: any = feature.properties || {};
                const html = `
                  <div>
                    <strong>${typeLabel}</strong><br/>
                    ${p.name ? `Nom: ${p.name}<br/>` : ''}
                    ${p.type ? `Type: ${p.type}<br/>` : ''}
                    ${p.surface_ha ? `Surface (ha): ${p.surface_ha}<br/>` : ''}
                    ${p.perimetre_m ? `Périmètre (m): ${p.perimetre_m}<br/>` : ''}
                  </div>`;
                (layer as any).bindPopup(html);
              }
            }).addTo(map);
          } catch (e) {
            console.error(`[DEBUG] ${layerKey}: Error adding layer:`, e);
          }
        }
      }
    };

    // Rendu Forêt classée
    useEffect(() => {
      renderProtectedZoneType(
        'foretClassee',
        foretClasseeGeoJSON,
        showForetClassee || false,
        '#22c55e', // vert moyen comme dans l'image
        '626',
        'Forêt classée'
      );
    }, [foretClasseeGeoJSON, showForetClassee]);

    // Rendu Réserve
    useEffect(() => {
      renderProtectedZoneType(
        'reserve',
        reserveGeoJSON,
        showReserve || false,
        '#16a34a', // vert moyen-clair comme dans l'image
        '627',
        'Réserve',
        '#FFFFFF' // Contour blanc
      );
    }, [reserveGeoJSON, showReserve]);

    // Rendu Parc national
    useEffect(() => {
      renderProtectedZoneType(
        'parcNational',
        parcNationalGeoJSON,
        showParcNational || false,
        '#059669', // vert clair
        '628',
        'Parc national'
      );
    }, [parcNationalGeoJSON, showParcNational]);

    // Rendu Aire communautaire
    useEffect(() => {
      renderProtectedZoneType(
        'aireCommunautaire',
        aireCommunautaireGeoJSON,
        showAireCommunautaire || false,
        '#10b981', // vert émeraude
        '629',
        'Aire communautaire'
      );
    }, [aireCommunautaireGeoJSON, showAireCommunautaire]);

    // Rendu Zone tampon
    useEffect(() => {
      renderProtectedZoneType(
        'zoneTampon',
        zoneTamponGeoJSON,
        showZoneTampon || false,
        '#34d399', // vert menthe
        '630',
        'Zone tampon'
      );
    }, [zoneTamponGeoJSON, showZoneTampon]);

    // Rendu AMP
    useEffect(() => {
      renderProtectedZoneType(
        'amp',
        ampGeoJSON,
        showAMP || false,
        '#0891b2', // cyan
        '631',
        'Aire marine protégée (AMP)'
      );
    }, [ampGeoJSON, showAMP]);

    // Rendu Exploitations forestières
    useEffect(() => {
      renderProtectedZoneType(
        'exploitationForestiere',
        exploitationForestiereGeoJSON,
        showExploitationForestiere || false,
        '#1f2937',
        '6325',
        'Exploitation forestière',
        '#d97706'
      );
    }, [exploitationForestiereGeoJSON, showExploitationForestiere]);

    // Rendu Empiétement
    useEffect(() => {
      renderProtectedZoneType(
        'empietement',
        empietementGeoJSON,
        showEmpietement || false,
        '#f59e0b', // orange
        '632',
        'Empiétement'
      );
    }, [empietementGeoJSON, showEmpietement]);

    // Rendu Feux de brousse
    useEffect(() => {
      renderProtectedZoneType(
        'feuxBrousse',
        feuxBrousseGeoJSON,
        showFeuxBrousse || false,
        '#dc2626', // rouge
        '633',
        'Feux de brousse'
      );
    }, [feuxBrousseGeoJSON, showFeuxBrousse]);

    // Rendu Carrière
    useEffect(() => {
      renderProtectedZoneType(
        'carriere',
        carriereGeoJSON,
        showCarriere || false,
        '#7c3aed', // violet
        '634',
        'Carrière'
      );
    }, [carriereGeoJSON, showCarriere]);

    // Rendu Concession minière
    useEffect(() => {
      renderProtectedZoneType(
        'concessionMiniere',
        concessionMiniereGeoJSON,
        showConcessionMiniere || false,
        '#9333ea', // violet foncé
        '635',
        'Concession'
      );
    }, [concessionMiniereGeoJSON, showConcessionMiniere]);

    // Rendu Autre
    useEffect(() => {
      renderProtectedZoneType(
        'autre',
        autreGeoJSON,
        showAutre || false,
        '#6b7280', // gris
        '636',
        'Autre'
      );
    }, [autreGeoJSON, showAutre]);

    // Helper function to convert ZicsCollection to GeoJSON FeatureCollection
    function convertZicsToGeoJSON(data: any /* ZicsCollection */): GeoJSON.FeatureCollection {
      const features: GeoJSON.Feature[] = Object.entries(data).map(([name, zicInfo]: [string, any]) => {
        return {
          type: 'Feature' as 'Feature',
          properties: {
            name: name,
            region: zicInfo.region,
            department: zicInfo.department,
            status: zicInfo.status,
            dates: zicInfo.dates,
            color: zicInfo.color,
          },
          geometry: {
            type: 'Polygon' as 'Polygon',
            coordinates: [zicInfo.coords.map((coord: number[]) => [coord[1], coord[0]])],
          },
        };
      });
      return {
        type: 'FeatureCollection' as 'FeatureCollection',
        features: features,
      };
    }

    // Helper function to convert AmodieeData[] to GeoJSON FeatureCollection
    function convertAmodieesToGeoJSON(data: any[] /* AmodieeData[] */): GeoJSON.FeatureCollection {
      const features: GeoJSON.Feature[] = data.map((amodiee: any) => {
        return {
          type: 'Feature' as 'Feature',
          properties: {
            name: amodiee.name,
            region: amodiee.region,
            department: amodiee.department,
            status: amodiee.status,
            color: amodiee.color,
          },
          geometry: {
            type: 'Polygon' as 'Polygon',
            coordinates: [amodiee.coords.map((coord: number[]) => [coord[1], coord[0]])],
          },
        };
      });
      return {
        type: 'FeatureCollection' as 'FeatureCollection',
        features: features,
      };
    }

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.zics) {
        map.removeLayer(layersRef.current.zics);
        layersRef.current.zics = undefined;
      }

      if (showZics) {
        const fc = props.zicsGeoJSON || (zicsData ? convertZicsToGeoJSON(zicsData) : null);
        if (!fc) return;
        layersRef.current.zics = L.geoJSON(fc as any, {
          style: (feature) => {
            const props = (feature as any)?.properties || {};
            const isInactive = props.isInactive || props.status === 'inactive';

            // Utiliser les propriétés de style pour les zones inactives
            if (isInactive) {
              const baseStyle = {
                color: props.mapColor || '#9ca3af',
                fillColor: props.mapColor || '#9ca3af',
                weight: 2,
                opacity: props.mapOpacity || 0.5,
                fillOpacity: (props.mapOpacity || 0.5) * 0.7, // Réduire encore la transparence du fill
              } as L.PathOptions;

              // Ajouter le motif de croix si demandé
              if (props.showCrossPattern) {
                return {
                  ...baseStyle,
                  dashArray: '8,8', // Lignes discontinues pour simuler des croix
                  dashOffset: '4',
                  className: 'inactive-zone-pattern'
                };
              }
              return baseStyle;
            }

            // Style normal pour les zones actives
            const c = props.mapColor || props.color || '#3B82F6';
            return {
              color: c,
              fillColor: c,
              weight: 2,
              opacity: props.mapOpacity || 1,
              fillOpacity: (props.mapOpacity || 1) * 0.35,
            } as L.PathOptions;
          },
          pane: 'zicsPane',
          onEachFeature: (feature, layer) => {
            if (feature.properties && feature.properties.name) {
              let popupContent = `
                <div class="zone-popup-content">
                  <div class="zone-popup-header">
                    <span class="zone-dot" style="background:#3B82F6"></span>
                    <h3>${feature.properties.name}</h3>
                  </div>
                  <div class="zone-popup-body">
              `;
              if (feature.properties.dates) {
                popupContent += `<div class="zone-info-row"><span class="label">Dates:</span> <strong>${feature.properties.dates}</strong></div>`;
              }
              if (feature.properties.status) {
                popupContent += `<div class="zone-info-row"><span class="label">Statut:</span> <strong>${feature.properties.status}</strong></div>`;
              }
              popupContent += `</div></div>`;
              layer.bindPopup(popupContent, { className: 'zone-popup-container' });
            }
          }
        }).addTo(map);
      }
    }, [showZics, props.zicsGeoJSON]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (layersRef.current.amodiees) {
        map.removeLayer(layersRef.current.amodiees);
        layersRef.current.amodiees = undefined;
      }

      if (showAmodiees) {
        const fc = props.amodieesGeoJSON || (amodieesData ? convertAmodieesToGeoJSON(amodieesData) : null);
        if (!fc) return;
        layersRef.current.amodiees = L.geoJSON(fc as any, {
          style: (feature) => {
            const props = (feature as any)?.properties || {};
            const isInactive = props.isInactive || props.status === 'inactive';

            // Utiliser les propriétés de style pour les zones inactives
            if (isInactive) {
              const baseStyle = {
                color: props.mapColor || '#9ca3af',
                fillColor: props.mapColor || '#9ca3af',
                weight: 2,
                opacity: props.mapOpacity || 0.5,
                fillOpacity: (props.mapOpacity || 0.5) * 0.7,
              } as L.PathOptions;

              // Ajouter le motif de croix si demandé
              if (props.showCrossPattern) {
                return {
                  ...baseStyle,
                  dashArray: '8,8',
                  dashOffset: '4',
                  className: 'inactive-zone-pattern'
                };
              }
              return baseStyle;
            }

            // Style normal pour les zones actives
            const c = props.mapColor || props.color || '#F472B6';
            return {
              color: c,
              fillColor: c,
              weight: 2,
              opacity: props.mapOpacity || 1,
              fillOpacity: (props.mapOpacity || 1) * 0.35,
            } as L.PathOptions;
          },
          pane: 'amodieesPane',
          onEachFeature: (feature, layer) => {
            if (feature.properties && feature.properties.name) {
              let popupContent = `
                <div class="zone-popup-content">
                  <div class="zone-popup-header">
                    <span class="zone-dot" style="background:#F472B6"></span>
                    <h3>${feature.properties.name}</h3>
                  </div>
                  <div class="zone-popup-body">
              `;
               if (feature.properties.status) {
                popupContent += `<div class="zone-info-row"><span class="label">Statut:</span> <strong>${feature.properties.status}</strong></div>`;
              }
              popupContent += `</div></div>`;
              layer.bindPopup(popupContent, { className: 'zone-popup-container' });
              try {
                (layer as any).bringToFront && (layer as any).bringToFront();
                ensureAlertsPaneZIndex();
              } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
            }
          }
        }).addTo(map);
      }
    }, [showAmodiees, props.amodieesGeoJSON]);

    // --- Agents (régionaux et de secteur) ---
    // Icône agent: cercle vert avec personne
    const getAgentIcon = (): L.DivIcon => {
      return L.divIcon({
        className: 'custom-marker',
        html: `
          <div style="width:30px; height:30px; display:flex; align-items:center; justify-content:center;">
            <svg viewBox="0 0 40 40" width="24" height="24" aria-hidden="true">
              <circle cx="14" cy="13.5" r="7" fill="#047857" />
              <path d="M5 30.5c0-6.9 5.4-12.5 12-12.5s12 5.6 12 12.5v2H5v-2z" fill="#047857" />
              <path d="M24 14l8-2.7 8 2.7v6.5c0 5-3.7 10.5-8 12-4.3-1.5-8-7-8-12z" fill="#0f766e" stroke="#047857" stroke-width="1.2" stroke-linejoin="round" />
              <path d="M32 16.8l4 1.3v3.1c0 2.3-1.3 4.9-4 6.1-2.7-1.2-4-3.8-4-6.1v-3.1z" fill="#d1fae5" />
            </svg>
          </div>
        `,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -15],
      });
    };

    const findRegionCenter = (name?: string): L.LatLng | null => {
      if (!name || !regionsGeoJSON) return null;
      const target = normalizeRegionName(name);
      const f = regionsGeoJSON.features.find((feat: any) => {
        const p: any = feat.properties || {};
        const n: string | undefined = p?.nom || p?.NOM_REGION;
        return n ? normalizeRegionName(n) === target : false;
      });
      if (!f) return null;
      try {
        const gj = L.geoJSON(f as any);
        const center = gj.getBounds().getCenter();
        gj.remove();
        return center;
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
        return null;
       }
    };

    const findDepartementCenter = (name?: string): L.LatLng | null => {
      if (!name || !departementsGeoJSON) return null;
      const target = normalizeRegionName(name);
      const f = departementsGeoJSON.features.find((feat: any) => {
        const p: any = feat.properties || {};
        const n: string | undefined = p?.nom_dep || p?.nom || p?.name;
        return n ? normalizeRegionName(n) === target : false;
      });
      if (!f) return null;
      try {
        const gj = L.geoJSON(f as any);
        const center = gj.getBounds().getCenter();
        gj.remove();
        return center;
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  return null;  }
    };

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      // Remove previous layer
      if (layersRef.current.regionalAgents) {
        map.removeLayer(layersRef.current.regionalAgents);
        layersRef.current.regionalAgents = undefined;
      }

      if (!showRegionalAgents || !Array.isArray(agents) || agents.length === 0) return;

      // Ensure pane exists (created during init, but safe-check)
      if (!map.getPane('regionalAgentsPane')) {
        map.createPane('regionalAgentsPane');
        const paneEl = map.getPane('regionalAgentsPane');
        if (paneEl) paneEl.style.zIndex = '640';
      }

      const group = L.layerGroup([], { pane: 'regionalAgentsPane' as any });
      const icon = getAgentIcon();

      agents.forEach(a => {
        // Prefer precise coordinates if available
        const hasCoords = typeof a.agentLat === 'number' && typeof a.agentLon === 'number' && isFinite(a.agentLat!) && isFinite(a.agentLon!);
        let position: L.LatLngExpression | null = null;
        if (hasCoords) {
          position = [a.agentLat as number, a.agentLon as number];
        } else {
          // Fallback: departement centroid then region centroid
          const depCenter = findDepartementCenter(a.departement || undefined);
          const regCenter = depCenter || findRegionCenter(a.region || undefined);
          position = regCenter;
        }
        if (!position) return; // skip if not locatable

        const m = L.marker(position, { icon, pane: 'regionalAgentsPane' });
        const fullName = [a.firstName, a.lastName].filter(Boolean).join(' ') || a.username || 'Agent';
        const role = (a.role || '').toLowerCase();
        const roleLabel = role === 'sub-agent' ? 'Agent de secteur' : role === 'agent' ? 'Agent régional' : a.role || '';
        const region = a.region || 'N/A';
        const dep = a.departement || '';
        const phone = a.phone || '';
        const coordLine = hasCoords ? `<div><b>Coordonnées:</b> ${(a.agentLat as number).toFixed(5)}, ${(a.agentLon as number).toFixed(5)}</div>` : '';
        m.bindPopup(`
          <div class="custom-popup">
            <h3>${fullName}</h3>
            ${roleLabel ? `<div><b>Rôle:</b> ${roleLabel}</div>` : ''}
            <div><b>Région:</b> ${region}${dep ? `, <b>Département:</b> ${dep}` : ''}</div>
            ${phone ? `<div><b>Téléphone:</b> ${phone}</div>` : ''}
            ${coordLine}
          </div>
        `);
        group.addLayer(m);
      });

      layersRef.current.regionalAgents = group.addTo(map);
    }, [showRegionalAgents, agents, regionsGeoJSON, departementsGeoJSON]);

    // useEffect pour afficher les marqueurs centroïdes des zones
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;

      // Supprimer la couche précédente
      if (layersRef.current.zoneCentroids) {
        map.removeLayer(layersRef.current.zoneCentroids);
        layersRef.current.zoneCentroids = undefined;
      }

      // Créer le pane si nécessaire (z-index 650 pour être au-dessus de tout)
      if (!map.getPane('zoneCentroidsPane')) {
        map.createPane('zoneCentroidsPane');
        const paneEl = map.getPane('zoneCentroidsPane');
        if (paneEl) paneEl.style.zIndex = '650';
      }

      const group = L.layerGroup([], { pane: 'zoneCentroidsPane' as any });

      // Calcul de superficie géodésique (en hectares) si non fournie dans les propriétés de la zone
      const computeRingAreaSqMeters = (ring: number[][]): number => {
        if (!Array.isArray(ring) || ring.length < 3) return 0;
        const R = 6378137;
        const rad = Math.PI / 180;
        let area = 0;
        for (let i = 0, len = ring.length; i < len; i++) {
          const p1 = ring[i];
          const p2 = ring[(i + 1) % len];
          if (!Array.isArray(p1) || !Array.isArray(p2)) continue;
          const lon1 = Number(p1[0]);
          const lat1 = Number(p1[1]);
          const lon2 = Number(p2[0]);
          const lat2 = Number(p2[1]);
          if (!Number.isFinite(lon1) || !Number.isFinite(lat1) || !Number.isFinite(lon2) || !Number.isFinite(lat2)) continue;
          area += (lon2 - lon1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad));
        }
        return Math.abs((area * R * R) / 2);
      };

      const computeGeometryAreaHa = (geometry: any): number | null => {
        if (!geometry || !geometry.type || !geometry.coordinates) return null;
        let totalSqM = 0;
        if (geometry.type === 'Polygon') {
          const rings = geometry.coordinates as number[][][];
          if (Array.isArray(rings) && rings.length > 0) {
            totalSqM += computeRingAreaSqMeters(rings[0]);
            for (let i = 1; i < rings.length; i++) {
              totalSqM -= computeRingAreaSqMeters(rings[i]);
            }
          }
        } else if (geometry.type === 'MultiPolygon') {
          for (const poly of geometry.coordinates as number[][][][]) {
            if (!Array.isArray(poly) || poly.length === 0) continue;
            totalSqM += computeRingAreaSqMeters(poly[0]);
            for (let i = 1; i < poly.length; i++) {
              totalSqM -= computeRingAreaSqMeters(poly[i]);
            }
          }
        }
        return totalSqM > 0 ? totalSqM / 10_000 : null;
      };

      const resolveZoneAreaHa = (feature: any): number | null => {
        const p = feature?.properties || {};
        const directHa = Number(p.surface_ha ?? p.area_ha ?? p.superficie_ha);
        if (Number.isFinite(directHa) && directHa > 0) return directHa;
        const sqKm = Number(p.area_sq_km ?? p.superficie_km2);
        if (Number.isFinite(sqKm) && sqKm > 0) return sqKm * 100;
        const sqM = Number(p.area_m2 ?? p.surface_m2);
        if (Number.isFinite(sqM) && sqM > 0) return sqM / 10_000;
        return computeGeometryAreaHa(feature?.geometry);
      };

      // Fonction helper pour ajouter les centroïdes d'un GeoJSON
      const addCentroidsFromGeoJSON = (geoJson: GeoJSON.FeatureCollection | null, show: boolean) => {
        if (!geoJson || !show || !Array.isArray(geoJson.features)) return;

        geoJson.features.forEach((feature: any) => {
          const props = feature.properties;
          if (!props) return;

          const lat = props.centroid_lat;
          const lon = props.centroid_lon;
          const color = props.color || '#0ea5e9';
          const name = props.name || 'Zone';
          const type = props.type || 'zone';
          const areaHa = resolveZoneAreaHa(feature);
          const areaHaTxt =
            areaHa != null && Number.isFinite(areaHa) && areaHa > 0
              ? `${areaHa.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ha`
              : null;

          if (typeof lat === 'number' && typeof lon === 'number' && isFinite(lat) && isFinite(lon)) {
            const marker = L.marker([lat, lon], {
              icon: createZoneCentroidIcon(color),
              pane: 'zoneCentroidsPane'
            });

            marker.bindPopup(`
              <div class="zone-popup-content">
                <div class="zone-popup-header">
                  <span class="zone-dot" style="background:${color}"></span>
                  <h3>${name}</h3>
                </div>
                <div class="zone-popup-body">
                  <div class="zone-info-row"><span class="label">Type:</span> <strong>${type}${areaHaTxt ? ` ; ${areaHaTxt}` : ''}</strong></div>
                  <div class="zone-info-row"><span class="label">Centre:</span> <strong>${lat.toFixed(5)}, ${lon.toFixed(5)}</strong></div>
                </div>
              </div>
            `, { className: 'zone-popup-container' });

            group.addLayer(marker);
          }
        });
      };

      // Ajouter les centroïdes pour chaque type de zone
      addCentroidsFromGeoJSON(props.zicsGeoJSON || null, showZics);
      addCentroidsFromGeoJSON(props.amodieesGeoJSON || null, showAmodiees);
      addCentroidsFromGeoJSON(props.parcVisiteGeoJSON || null, props.showParcVisite || false);
      addCentroidsFromGeoJSON(props.regulationGeoJSON || null, props.showRegulation || false);

      if (group.getLayers().length > 0) {
        layersRef.current.zoneCentroids = group.addTo(map);
      }
    }, [mapReady, showZics, showAmodiees, props.showParcVisite, props.showRegulation, props.zicsGeoJSON, props.amodieesGeoJSON, props.parcVisiteGeoJSON, props.regulationGeoJSON]);

    // Position GPS temps réel de l'agent sur APK mobiles uniquement (halo pulsant bleu discret)
    useEffect(() => {
      if (!mapReady || !mapRef.current || !isCapacitorNative()) return;
      const map = mapRef.current;
      let watchId: string | null = null;
      let gpsMarker: L.Marker | null = null;
      let cancelled = false;

      const gpsIcon = L.divIcon({
        className: 'scodi-apk-gps-marker',
        html: '<div class="scodi-apk-gps-wrap"><span class="scodi-apk-gps-sonar"></span><span class="scodi-apk-gps-dot"></span></div>',
        iconSize: L.point(22, 22),
        iconAnchor: L.point(11, 11),
      });

      const updatePosition = (lat: number, lon: number) => {
        if (cancelled || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
        if (!gpsMarker) {
          gpsMarker = L.marker([lat, lon], {
            icon: gpsIcon,
            interactive: false,
            zIndexOffset: 1500,
          }).addTo(map);
        } else {
          gpsMarker.setLatLng([lat, lon]);
        }
      };

      (async () => {
        try {
          const perm = await Geolocation.checkPermissions();
          if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') return;
          watchId = await Geolocation.watchPosition(
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
            (pos) => {
              if (pos?.coords) {
                updatePosition(pos.coords.latitude, pos.coords.longitude);
              }
            }
          );
        } catch {
          // GPS optionnel et silencieux si refusé ou indisponible
        }
      })();

      return () => {
        cancelled = true;
        if (watchId) {
          void Geolocation.clearWatch({ id: watchId }).catch(() => {});
        }
        if (gpsMarker) {
          try {
            map.removeLayer(gpsMarker);
          } catch {}
          gpsMarker = null;
        }
      };
    }, [mapReady]);

    // Fonction pour obtenir l'icône du marqueur en fonction du type
    const getMarkerIcon = (type: string): L.DivIcon => {
      const iconSize = 32;
      const html = `
        <div class="marker-container" title="${getMarkerName(type)}">
          <div class="marker-pulse"></div>
          <div class="marker-icon" style="color: ${getMarkerColor(type)}">
            ${getMarkerSvg(type)}
          </div>
        </div>
      `;

      return L.divIcon({
        html,
        className: 'custom-marker',
        iconSize: [iconSize, iconSize],
        iconAnchor: [iconSize / 2, iconSize],
        popupAnchor: [0, -iconSize / 2]
      });
    };



    // Fonction utilitaire pour obtenir la couleur du marqueur
    const getMarkerColor = (type: string): string => {
      const colors: Record<string, string> = {
        'village': '#4CAF50',
        'city': '#2196F3',
        'water': '#00BCD4',
        'forest': '#4CAF50',
        'field': '#8BC34A',
        'livestock': '#795548',
        'sight': '#F44336',
      };
      return colors[type] || '#3388FF';
    };

    // Style des régions (coloration par statut si disponible)
    // Fonction de normalisation pour les noms de régions
    const normalizeRegionName = (name: string): string => {
      return name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') // Supprimer les accents
        .replace(/[-\s]+/g, ' ') // Remplacer tirets et espaces multiples par un espace
        .trim();
    };

    const getStatusInfoByName = (name?: string): { status: string; color: string } | undefined => {
      if (!name || !regionStatuses) return undefined;

      // Essayer d'abord avec le nom exact
      let candidate = regionStatuses[name];
      if (candidate) return candidate;

      // Si pas trouvé, essayer avec normalisation
      const normalizedName = normalizeRegionName(name);
      const normalizedKeys = Object.keys(regionStatuses).map(key => ({
        original: key,
        normalized: normalizeRegionName(key)
      }));

      const match = normalizedKeys.find(item => item.normalized === normalizedName);
      if (match) {
        candidate = regionStatuses[match.original];
        if (candidate) return candidate;
      }

      return undefined;
    };

    const resolveRegionName = (propsObj: any): string | undefined => {
      if (!propsObj) return undefined;
      const candidates = [
        propsObj.nom,
        propsObj.NOM_REGION,
        propsObj.nom_region,
        propsObj.NOM,
        propsObj.name,
        propsObj.region,
      ];
      return candidates.find((v) => typeof v === 'string' && v.trim().length > 0);
    };

    const getRegionStyle = (feature?: GeoJSON.Feature): L.PathOptions => {
      const base: L.PathOptions = {
        weight: 2,
        opacity: 1,
        color: '#495057',
        fillOpacity: props.minimal ? 0 : 0.3, // valeur par défaut quand la coloration par statut est active
        dashArray: '3'
      };

      if (props.minimal) {
        // Bordure uniquement, pas de remplissage
        return { ...base, fillOpacity: 0, fillColor: 'transparent' };
      }

      // Quand le bouton Statuts est OFF, on neutralise le remplissage pour garder seulement les contours
      if (!props.colorizeRegionsByStatus) {
        return { ...base, fillOpacity: 0, fillColor: 'transparent' };
      }

      if (!feature || !feature.properties) {
        return { ...base, fillColor: '#e5e7eb', color: '#6b7280' };
      }

      const p: any = feature.properties;
      const name: string | undefined = resolveRegionName(p);

      // Priorité 1: couleur de la table (regionStatuses)
      const info = props.colorizeRegionsByStatus ? getStatusInfoByName(name) : undefined;
      const tableColor = info?.color;

      // Priorité 2: couleur portée par la feature (si on alimente depuis la DB en GeoJSON)
      const featureColor: string | undefined = p?.color || p?.COLOR;

      const fillColor = tableColor || featureColor || '#e5e7eb';

      return {
        ...base,
        fillColor,
        color: '#3f3f46' // bordure neutre sombre pour démarcation nette
      };
    };

    // Gestion des interactions avec les régions (popup nom + statut)
    const onEachRegionFeature = (feature: GeoJSON.Feature, layer: L.Layer): void => {
      if (!feature.properties) return;

      const p: any = feature.properties;
      const name: string | undefined = resolveRegionName(p);

      if (!props.colorizeRegionsByStatus) {
        const popupContent = `${name ? `<div style="background:#d1fae5;padding:6px 8px;border-radius:6px;"><strong>${name}</strong></div>` : ''}`;
        if (popupContent) (layer as any).bindPopup(popupContent);
      } else {
        const statuses = regionStatuses || {};
        const info = name ? statuses[name] : undefined;

        const statusLabel = info?.status === 'open'
          ? 'Ouverte'
          : info?.status === 'partial'
          ? 'Partiellement ouverte'
          : info?.status === 'closed'
          ? 'Fermée'
          : 'Inconnue';

        const popupContent = `
          <div class="zone-popup-content">
            <div class="zone-popup-header">
              <span class="zone-dot" style="background:${info?.color || '#0ea5e9'}"></span>
              <h3>${name || 'Région'}</h3>
            </div>
            <div class="zone-popup-body">
              <div class="zone-info-row"><span class="label">Statut:</span> <strong>${statusLabel}</strong></div>
            </div>
          </div>
        `;
        (layer as any).bindPopup(popupContent, { className: 'zone-popup-container' });
      }

      // Gestion des événements de survol
      layer.on({
        mouseover: (e) => {
          const layer = e.target;
          layer.setStyle({
            weight: 3,
            color: '#212529',
            fillOpacity: 0.55
          });
          if ((layer as any).bringToFront) (layer as any).bringToFront();
          ensureAlertsPaneZIndex();
        },
        mouseout: (e) => {
          // Ne pas réinitialiser le style si cette couche est la sélection courante en mode statut OFF
          if (!props.colorizeRegionsByStatus && selectedRegionLayerRef.current === e.target) {
            return;
          }
          layersRef.current.regions?.resetStyle(e.target);
        },
        click: (e) => {
          const map = mapRef.current;
          if (map && (e.target as any).getBounds) {
            map.fitBounds((e.target as any).getBounds());
          }
          // Mettre en surbrillance jaune si contrôle statut OFF
          if (!props.colorizeRegionsByStatus) {
            // Toggle: si on re-clique la même couche, on désélectionne
            if (selectedRegionLayerRef.current === (e.target as any)) {
              if (layersRef.current.regions) {
                try { (layersRef.current.regions as any).resetStyle(selectedRegionLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
              }
              selectedRegionLayerRef.current = null;
            } else {
              // Réinitialiser l'ancienne sélection
              if (selectedRegionLayerRef.current && layersRef.current.regions) {
                try { (layersRef.current.regions as any).resetStyle(selectedRegionLayerRef.current as any); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
              }
              selectedRegionLayerRef.current = e.target as any;
              (e.target as any).setStyle({ color: '#FFD700', weight: 3 });
              if ((e.target as any).bringToFront) (e.target as any).bringToFront();
              // Forcer les alertes à rester prioritaires après bringToFront
              ensureAlertsPaneZIndex();
            }
          }
        }
      });
    };



    // Gestionnaire pour supprimer tous les marqueurs
    const handleDeleteMarkers = () => {
      console.log('handleDeleteMarkers called');
      if (confirm('Êtes-vous sûr de vouloir supprimer tous les marqueurs ?')) {
        console.log('Confirmation received. Attempting to clear layers.');
        if (markersRef.current) {
          console.log('markersRef.current exists. Number of layers before clear:', markersRef.current.getLayers().length);
          markersRef.current.clearLayers();
          console.log('markersRef.current.clearLayers() called. Number of layers after clear:', markersRef.current.getLayers().length);
        } else {
          console.error('markersRef.current is null or undefined.');
        }
      } else {
        console.log('Deletion cancelled by user.');
      }
    };

    // Gestionnaire pour sélectionner un type de marqueur
    const handleSelectMarker = (type: string) => {
      // Si le même type de marqueur est cliqué, cela signifie une désélection.
      // Sinon, c'est une nouvelle sélection.
      const newSelectedType = props.selectedMarkerType === type ? null : type;
      props.onMarkerTypeSelected(newSelectedType); // Notifier le parent

      // Gérer l'affichage de la popup d'information
      if (mapRef.current) {
        mapRef.current.closePopup(); // Fermer les popups précédentes

        if (newSelectedType) {
          L.popup({ closeButton: false, autoClose: true, closeOnClick: false, className: 'custom-popup-container' })
            .setLatLng(mapRef.current.getCenter())
            .setContent(`<div class="custom-popup">
              <h3>Mode ajout de marqueurs</h3>
              <p>Cliquez sur la carte pour ajouter un marqueur de type <strong>${getMarkerName(newSelectedType)}</strong>.</p>
              <small>Cliquez à nouveau sur l'icône de ce marqueur pour annuler.</small>
            </div>`)
            .openOn(mapRef.current);
        } else {
          // Optionnel: si on veut s'assurer que toutes les popups "Mode ajout" sont fermées lors de la désélection
          mapRef.current.eachLayer((layer: any) => {
            if (layer instanceof L.Popup) {
              const content = layer.getContent();
              if (typeof content === 'string' && content.includes("Mode ajout de marqueurs")) {
                mapRef.current?.closePopup(layer);
              }
            }
          });
        }
      }
    };

    // Déduire la présence réelle des couches à partir des layers ajoutés à la carte (plus fiable que les seuls props)
    const mapObj = mapRef.current;
    const hasRegionsLayer = !!layersRef.current.regions && !!(mapObj && mapObj.hasLayer(layersRef.current.regions as any));
    const hasDepartementsLayer = !!layersRef.current.departements && !!(mapObj && mapObj.hasLayer(layersRef.current.departements as any));
    const hasCommunesLayer = !!layersRef.current.communes && !!(mapObj && mapObj.hasLayer(layersRef.current.communes as any));
    const hasArrondissementsLayer = !!layersRef.current.arrondissements && !!(mapObj && mapObj.hasLayer(layersRef.current.arrondissements as any));

    // Fallback aux props si la map n'est pas encore initialisée
    const anyRegionOrDeptActive = hasRegionsLayer || hasDepartementsLayer || hasCommunesLayer || hasArrondissementsLayer;
    const showLegendStatuses = !props.minimal && !props.hideLegendForHunterGuide && !!props.colorizeRegionsByStatus && anyRegionOrDeptActive;
    // Lier directement la légende ZICs/Amodiées/Parcs/Régulation aux toggles pour un affichage immédiat
    const showLegendZics = !props.minimal && !props.hideLegendForHunterGuide && !!props.showZics;
    const showLegendAmodiees = !props.minimal && !props.hideLegendForHunterGuide && !!props.showAmodiees;
    const showLegendParcVisite = !props.minimal && !props.hideLegendForHunterGuide && !!props.showParcVisite;
    const showLegendRegulation = !props.minimal && !props.hideLegendForHunterGuide && !!props.showRegulation;

    // --- Position dynamique de la légende (mode PC): près du nez de Dakar sur la mer ---
    const [legendPos, setLegendPos] = useState<{ left: number; top: number } | null>(null);

    const findDakarCenter = (): L.LatLng | null => {
      try {
        // 1) Chercher dans les données régions si disponibles
        const feats = (props.regionsGeoJSON?.features || []) as any[];
        const f = feats.find((ft: any) => {
          const p = ft?.properties || {};
          const name = (p.nom || p.NOM_REGION || p.name || '').toString().toLowerCase();
          return name.includes('dakar');
        });
        if (f && f.geometry) {
          const b = L.geoJSON(f as any).getBounds();
          const c = b.getCenter();
          return c;
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      // 2) Fallback: coordonnées approximatives de Dakar (Cap-Vert)
      return new L.LatLng(14.7167, -17.4677);
    };

    const updateLegendPosition = () => {
      const map = mapRef.current;
      if (!map) return;
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
      if (!isDesktop) {
        setLegendPos(null);
        return;
      }
      const center = findDakarCenter();
      if (!center) { setLegendPos(null); return; }
      const pt = map.latLngToContainerPoint(center);
      // Décaler vers la gauche (mer) et descendre d'environ 1.6cm supplémentaires (~61px) par rapport à la position initiale
      const EXTRA_UP_PX = -80; // déplacement net vers le BAS (~1.6cm) par rapport à l'offset de base
      const left = Math.max(10, pt.x - 180);
      const top = Math.max(10, pt.y - 30 - EXTRA_UP_PX);
      setLegendPos({ left, top });
    };

    // Mettre à jour la position de la légende lors des mouvements/zoom et des changements d'état pertinents
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const handler = () => updateLegendPosition();
      map.on('moveend zoomend resize', handler);
      updateLegendPosition();
      return () => { map.off('moveend zoomend resize', handler); };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.showRegions, props.showDepartements, props.colorizeRegionsByStatus, props.regionsGeoJSON]);


    return (
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <div id="map" style={{ width: '100%', height: '100%' }} />

        {/* Contrôle de rayon et recherche */}
        {props.showRadiusControl && !props.minimal && (
          <div style={{
            position: isMobile ? 'fixed' : 'absolute',
            top: isMobile ? 'calc(var(--fixed-top, 52px) + 52px)' : 39,
            left: isMobile ? 'calc(50% - 32px)' : 20,
            transform: isMobile ? 'translateX(-50%)' : 'none',
            zIndex: isMobile ? 1050 : 1100
          }}>
            <RadiusControl
              onRadiusChange={handleRadiusChange}
              onSearch={handleLocationSearch}
              compact={isMobile}
              className="map-radius-control"
            />
          </div>
        )}

        {props.showAlerts && !props.minimal && (() => {
          const allAlerts = props.alerts || [];
          // Compter les alertes par type (fallback sur le titre si nature='autre')
          const alertText = (a: { nature?: string | null; title?: string | null }) => {
            const n = (a.nature || '').toLowerCase();
            return (!n || n === 'autre') ? `${n} ${(a.title || '').toLowerCase()}` : n;
          };
          const counts = {
            feux_de_brousse: allAlerts.filter(a => {
              const n = alertText(a);
              return n.includes('feu') || n.includes('brousse');
            }).length,
            'trafic-bois': allAlerts.filter(a => {
              const n = alertText(a);
              return n.includes('trafic') || n.includes('bois') || n.includes('coupe');
            }).length,
            braconnage: allAlerts.filter(a => {
              const n = alertText(a);
              return n.includes('braconn');
            }).length,
          };

          return isMobile ? (
            <div
              style={{
                position: 'fixed', // FIXED pour sortir du stacking context de la carte (z-index: 0) et flotter au-dessus de la carte
                top: 'calc(var(--fixed-top, 52px) + 6px)', // Juste en dessous de l'en-tête, dynamique
                left: 4,
                right: 68, // Laisse un dégagement net à droite pour le panneau de contrôle de la carte
                zIndex: 1050,
                display: 'flex',
                justifyContent: 'center',
                padding: '2px 4px',
                overflowX: 'auto',
                WebkitOverflowScrolling: 'touch',
                pointerEvents: 'none' // Laisser passer les clics à travers le conteneur vide
              }}
              className="no-scrollbar"
            >
              <div style={{ display: 'flex', width: 'max-content', gap: '6px', margin: '0 auto', padding: '0 2px', pointerEvents: 'auto' }}>
                {[
                  { key: 'feux_de_brousse', label: 'Feux', color: '#ea580c', icon: <FeuxBrousseIcon size={15} /> },
                  { key: 'trafic-bois', label: 'Bois', color: '#8B5A2B', icon: <CoupeBoisIcon size={15} /> },
                  { key: 'braconnage', label: 'Braconn.', color: '#dc2626', icon: <BraconnageIcon size={15} /> },
                ].map(({ key, label, color, icon }) => {
                  const count = counts[key as keyof typeof counts];
                  const isActive = alertTypeFilters[key as keyof typeof alertTypeFilters];
                  return (
                    <button
                      key={key}
                      onClick={() => setAlertTypeFilters(prev => ({ ...prev, [key]: !prev[key as keyof typeof prev] }))}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '5px 10px',
                        borderRadius: '20px',
                        border: `1.5px solid ${color}`,
                        background: 'white',
                        color,
                        opacity: isActive ? 1 : 0.65,
                        boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                        transition: 'all 0.2s',
                        cursor: 'pointer'
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', color, lineHeight: 1 }}>{icon}</span>
                      <span style={{
                        background: color,
                        color: 'white',
                        fontSize: '12px',
                        fontWeight: '800',
                        borderRadius: '11px',
                        minWidth: '22px',
                        height: '22px',
                        padding: '0 6px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        lineHeight: 1,
                        boxSizing: 'border-box',
                        letterSpacing: '0.5px'
                      }}>
                        {new Intl.NumberFormat('fr-FR').format(count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              ref={alertFilterRef}
              onPointerDown={onAlertFilterPointerDown}
              onPointerMove={onAlertFilterPointerMove}
              onPointerUp={onAlertFilterPointerUp}
              onPointerCancel={onAlertFilterPointerUp}
              style={{
              position: 'absolute',
              ...(alertFilterPos
                ? {
                    left: Math.min(
                      Math.max(8, alertFilterPos.left),
                      Math.max(8, (mapRef.current?.getContainer()?.clientWidth || 1200) - Math.max(76, props.rightControlsReservePx ?? 76) - 220)
                    ),
                    top: Math.max(8, alertFilterPos.top),
                  }
                : { top: props.infractionsOpen ? 16 : (props.showRadiusControl ? 175 : 125), left: 48 }),
              zIndex: 1100,
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              background: 'rgba(255, 255, 255, 0.95)',
              padding: '10px',
              borderRadius: '8px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
              transition: 'left 160ms ease, top 160ms ease',
            }}>
              <div className="alert-filter-drag-handle" style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '4px', color: '#374151', cursor: 'grab', touchAction: 'none', userSelect: 'none' }}>
                ⠿ Filtrer alertes
              </div>
              {[
                { key: 'feux_de_brousse', label: 'Feux de brousse', color: '#ea580c', icon: <FeuxBrousseIcon size={15} /> },
                { key: 'trafic-bois', label: 'Coupe de bois', color: '#8B5A2B', icon: <CoupeBoisIcon size={15} /> },
                { key: 'braconnage', label: 'Braconnage', color: '#dc2626', icon: <BraconnageIcon size={15} /> },
              ].map(({ key, label, color, icon }) => {
                const count = counts[key as keyof typeof counts];
                const isActive = alertTypeFilters[key as keyof typeof alertTypeFilters];
                return (
                  <button
                    key={key}
                    onClick={() => setAlertTypeFilters(prev => ({ ...prev, [key]: !prev[key as keyof typeof prev] }))}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      border: `1.5px solid ${color}`,
                      borderRadius: '8px',
                      background: isActive ? '#f8fafc' : 'white',
                      color: '#0f172a',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      opacity: isActive ? 1 : 0.55,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', color }}>{icon}</span>
                    <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
                    <span style={{
                      background: color,
                      color: '#ffffff',
                      padding: '2px 7px',
                      borderRadius: '9999px',
                      fontSize: '11px',
                      fontWeight: '700',
                      minWidth: '22px',
                      textAlign: 'center',
                    }}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })()}

        {(showLegendStatuses ||
          (Array.isArray(props.dynamicLegendItems)
            ? props.dynamicLegendItems.length > 0
            : (showLegendZics || showLegendAmodiees || showLegendParcVisite || showLegendRegulation))) && (() => {
          const avoid = (props as any).sigAvoidRect as { left: number; top: number; width: number; height: number } | null | undefined;
          const mapEl = mapRef.current?.getContainer();
          const containerW = mapEl?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200);
          const containerH = mapEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720);
          const rightSafe = Math.max(76, props.rightControlsReservePx ?? 76);
          const isSmallScreen = typeof window !== 'undefined' && window.innerWidth < 768;
          const legW = 215;
          const legH = 148;
          const maxLegLeft = Math.max(12, containerW - rightSafe - legW - 10);
          const maxLegTop = Math.max(12, containerH - legH - (isSmallScreen ? 80 : 62));

          type RectBox = { left: number; top: number; width: number; height: number };
          const obstacles: RectBox[] = [];
          if (avoid && avoid.width > 0 && avoid.height > 0) {
            obstacles.push(avoid);
          }
          if (props.infractionsAvoidRect && props.infractionsAvoidRect.width > 0 && props.infractionsAvoidRect.height > 0) {
            obstacles.push(props.infractionsAvoidRect);
          } else if (props.infractionsOpen) {
            const infH = 265;
            obstacles.push({
              left: 16,
              top: Math.max(12, containerH - infH - (isSmallScreen ? 80 : 16)),
              width: 340,
              height: infH,
            });
          }
          if (props.showAlerts && !isSmallScreen) {
            obstacles.push({
              left: alertFilterPos ? alertFilterPos.left : 48,
              top: alertFilterPos ? alertFilterPos.top : (props.infractionsOpen ? 16 : (props.showRadiusControl ? 175 : 125)),
              width: 220,
              height: 185,
            });
          }

          const hitsAnyObstacle = (candLeft: number, candTop: number) =>
            obstacles.some(
              (ob) =>
                candLeft < ob.left + ob.width + 10 &&
                candLeft + legW > ob.left - 10 &&
                candTop < ob.top + ob.height + 10 &&
                candTop + legH > ob.top - 10
            );

          const defaultLeft = legendPos ? Math.min(maxLegLeft, Math.max(12, legendPos.left)) : 16;
          const defaultTop = legendPos ? Math.min(maxLegTop, Math.max(12, legendPos.top)) : maxLegTop;

          const candidates: Array<{ left: number; top: number }> = [
            { left: defaultLeft, top: defaultTop },
            ...(avoid && avoid.width > 0
              ? [
                  { left: avoid.left + avoid.width + 14, top: maxLegTop },
                  { left: avoid.left + avoid.width + 14, top: 16 },
                  { left: avoid.left - legW - 14, top: maxLegTop },
                ]
              : []),
            { left: 352, top: maxLegTop },
            { left: maxLegLeft, top: maxLegTop },
            { left: maxLegLeft, top: 16 },
            { left: 16, top: 215 },
          ];

          let chosen = candidates.find(
            (c) =>
              c.left >= 12 &&
              c.left <= maxLegLeft &&
              c.top >= 12 &&
              c.top <= maxLegTop &&
              !hitsAnyObstacle(c.left, c.top)
          );

          if (!chosen) {
            chosen = {
              left: Math.min(maxLegLeft, Math.max(12, defaultLeft)),
              top: Math.min(maxLegTop, Math.max(12, defaultTop)),
            };
          }

          const posStyle: React.CSSProperties = { left: chosen.left, top: chosen.top };

          return (
            <div style={{ position: 'absolute', zIndex: 1030, transition: 'left 160ms ease, top 160ms ease', ...posStyle }}>
              <Legend
                showStatuses={showLegendStatuses}
                showZics={showLegendZics}
                showAmodiees={showLegendAmodiees}
                showParcVisite={showLegendParcVisite}
                showRegulation={showLegendRegulation}
                statusColors={{ open: '#34D399', partial: '#FBBF24', closed: '#EF4444' }}
                zicsColor={props.zoneTypeColors?.zic || "#3B82F6"}
                amodieesColor={props.zoneTypeColors?.amodiee || "#F472B6"}
                parcVisiteColor={props.zoneTypeColors?.parc_visite || "#f59e0b"}
                regulationColor={props.zoneTypeColors?.regulation || "#dc2626"}
                dynamicItems={
                  Array.isArray(props.dynamicLegendItems) && !props.minimal && !props.hideLegendForHunterGuide
                    ? props.dynamicLegendItems
                    : undefined
                }
              />
            </div>
          );
        })()}
      </div>
    );
  }
);

MapComponent.displayName = 'MapComponent';
export default MapComponent;
