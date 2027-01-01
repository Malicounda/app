import { loadEcoZones } from '@/components/data/data';
import { AbattageIcon, FeuxBrousseIcon } from '@/components/icons/CustomIcons';
import AmodiataireMapView from '@/components/map/AmodiataireMapView';
import { MapMenuIcon } from '@/components/map/MapMenuIcon';
import { SigWorkbenchBar, type SigDrawSession, type SigWorkLayer } from '@/components/map/SigWorkbenchBar';
import { GpsScaleControl } from '@/components/map/GpsScaleControl';
import MapComponent from '@/components/MapComponent';
import { useAuth } from '@/contexts/AuthContext';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import {
  DEFAULT_MAP_SYSTEM_MENU_ITEMS,
  DEFAULT_PROTECTED_ZONE_TYPES,
  MAP_BASEMAP_OPTIONS,
  mergeMapSystemMenuItems,
  type MapBasemapId,
  type MapIconType,
  type MapMenuSystemItem,
  type ProtectedZonePlacement,
} from '../../../shared/mapMenuConfig';
import {
    DepartementProperties,
    GeoJSONProperties,
    RegionProperties,
    RegionStatusData
} from '@/lib/geoData';
import { mapCache } from '@/lib/mapCache';
import { apiRequest } from '@/lib/queryClient';
import { filterAlertsForSupervisor } from '@/utils/alertZoneScope';
import { resolveApiUrl } from '@/utils/environment';
import { isUserSuperAdmin } from '@/utils/navigation';
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ArrowRight, ChevronUp, Layers as LucideLayers, MapPin as LucideMapPin, X as LucideX } from 'lucide-react';

import {
    FaBullseye,
    FaCrosshairs,
    FaDrawPolygon,
    FaExclamationTriangle,
    FaFire,
    FaGlobeEurope,
    FaIndustry,
    FaLeaf,
    FaMapMarkedAlt,
    FaMapMarkerAlt,
    FaPalette,
    FaPaw,
    FaSatellite,
    FaShieldAlt,
    FaTree,
    FaWater
} from 'react-icons/fa';
import { GiWoodPile } from 'react-icons/gi';
import './MapPage.css';

const FullMapPage: React.FC = () => {
  const isAlerteMapMode =
    typeof window !== 'undefined' &&
    (localStorage.getItem('domain') || '').trim().toUpperCase() === 'ALERTE';
  const [showRegions, setShowRegions] = useState(!isAlerteMapMode);
  const [showDepartements, setShowDepartements] = useState(false);
  const [showCommunes, setShowCommunes] = useState(false);
  const [showLocalites, setShowLocalites] = useState(false);
  const [showArrondissements, setShowArrondissements] = useState(false);
  const [showZics, setShowZics] = useState(false);
  const [showAmodiees, setShowAmodiees] = useState(false);
  const [showParcVisite, setShowParcVisite] = useState(false);
  const [showRegulation, setShowRegulation] = useState(false);
  const [useSatellite, setUseSatellite] = useState(false);
  const [basemap, setBasemap] = useState<MapBasemapId>('osm');
  const [basemapExpanded, setBasemapExpanded] = useState(false);
  const [alertsOptionsExpanded, setAlertsOptionsExpanded] = useState(false);
  const [sigWorkLayers, setSigWorkLayers] = useState<SigWorkLayer[]>([]);
  const [sigHighlight, setSigHighlight] = useState<{ layerId: number; featureIndices: number[]; shouldZoom?: boolean } | null>(null);
  const [sigSelectMode, setSigSelectMode] = useState(false);
  const [sigDrawSession, setSigDrawSession] = useState<SigDrawSession | null>(null);
  const [sigActiveLayerId, setSigActiveLayerId] = useState<number | null>(null);
  const [sigDrawerOpen, setSigDrawerOpen] = useState(false);
  const [sigDrawerMinimized, setSigDrawerMinimized] = useState(false);
  const [sigAvoidRect, setSigAvoidRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const mapContentRef = useRef<HTMLDivElement | null>(null);
  const [mapBoxSize, setMapBoxSize] = useState<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? Math.max(520, window.innerHeight - 64) : 720,
  });
  const [infractionsDetailOpen, setInfractionsDetailOpen] = useState(false);
  const [infractionsHoverIdx, setInfractionsHoverIdx] = useState<number | null>(null);
  const [infractionsDragPos, setInfractionsDragPos] = useState<{ left: number; top: number } | null>(null);
  const infractionsCardWrapRef = useRef<HTMLDivElement | null>(null);
  const infractionsDragStateRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);
  const { user } = useAuth();
  const { isMenuPageVisible } = useNavMenuPolicy();
  const canUseSigWorkbench =
    !isAlerteMapMode &&
    user?.role !== 'hunter' &&
    user?.role !== 'hunting-guide' &&
    isMenuPageVisible('sig-workbench');
  
  const { data: unreadData } = useUnreadNotificationsCount();
  const unreadAlertsCount = unreadData?.count ?? 0;

  // --- Toolbar drag state ---
  const [toolbarPos, setToolbarPos] = useState<{ y: number } | null>(null);
  const toolbarDragRef = useRef<{
    startY: number;
    origY: number;
    minY: number;
    maxY: number;
    finalY: number;
    moved: boolean;
    dragging: boolean;
  }>({ startY: 0, origY: 0, minY: 54, maxY: 600, finalY: 0, moved: false, dragging: false });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const scheduleBottomRightSyncRef = useRef<() => void>(() => {});

  const [quickSmsData, setQuickSmsData] = useState<{ id: string, name: string, phone: string } | null>(null);
  const [quickSmsText, setQuickSmsText] = useState("");
  const [sendingQuickSms, setSendingQuickSms] = useState(false);

  useEffect(() => {
    const handleOpenQuickSms = (e: any) => {
      const detail = e.detail;
      setQuickSmsData(detail);
      setQuickSmsText("");
    };
    window.addEventListener('open-quick-sms', handleOpenQuickSms);
    return () => window.removeEventListener('open-quick-sms', handleOpenQuickSms);
  }, []);

  const getHeaderOffset = () => {
    if (typeof window === 'undefined') return 52;
    const headerEl = document.getElementById('app-header');
    if (headerEl && headerEl.offsetHeight > 0) return headerEl.offsetHeight;
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--fixed-top').trim();
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 52;
  };

  useEffect(() => {
    const onResize = () => setToolbarPos(null);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onToolbarPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    const isDragHandle = target.closest('.map-controls-toggle') || target.closest('.toolbar-drag-handle');
    if (isDragHandle) {
      const el = toolbarRef.current;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const minY = getHeaderOffset() + 2;
      const maxY = Math.max(minY, window.innerHeight - 120);
      const origY = toolbarPos?.y ?? (rect?.top ?? minY);
      toolbarDragRef.current = {
        startY: e.clientY,
        origY,
        minY,
        maxY,
        finalY: origY,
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
    }
  };
  const onToolbarPointerMove = (e: React.PointerEvent) => {
    const st = toolbarDragRef.current;
    const el = toolbarRef.current;
    if (!st.dragging || !el) return;
    const nextY = Math.round(Math.min(st.maxY, Math.max(st.minY, st.origY + (e.clientY - st.startY))));
    st.finalY = nextY;
    st.moved = true;
    el.style.transform = `translate3d(0, ${nextY - st.origY}px, 0)`;
    scheduleBottomRightSyncRef.current();
  };
  const onToolbarPointerUp = () => {
    const st = toolbarDragRef.current;
    const el = toolbarRef.current;
    if (!st.dragging) return;
    st.dragging = false;
    if (el) {
      el.style.transform = '';
      el.style.willChange = '';
      if (st.moved) {
        el.style.top = `${st.finalY}px`;
      }
      window.requestAnimationFrame(() => {
        if (el) el.style.transition = '';
        scheduleBottomRightSyncRef.current();
      });
    }
    if (st.moved) {
      setToolbarPos({ y: st.finalY });
    }
  };

  // Récupérer les paramètres URL pour centrer la carte
  const [initialCenter, setInitialCenter] = useState<[number, number] | null>(null);
  const [initialZoom, setInitialZoom] = useState<number | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lat = params.get('lat');
    const lon = params.get('lon');
    const zoom = params.get('zoom');

    if (lat && lon) {
      const latNum = parseFloat(lat);
      const lonNum = parseFloat(lon);
      if (isFinite(latNum) && isFinite(lonNum)) {
        setInitialCenter([latNum, lonNum]);
        setInitialZoom(zoom ? parseInt(zoom) : 14);
      }
    }
  }, []);



  // Pour chasseurs et guides, toujours afficher toutes les zones
  const isHunterOrGuide = user?.role === 'hunter' || user?.role === 'hunting-guide';
  const finalShowZics = isHunterOrGuide || showZics;
  const finalShowAmodiees = isHunterOrGuide || showAmodiees;
  const finalShowParcVisite = isHunterOrGuide || showParcVisite;
  const finalShowRegulation = isHunterOrGuide || showRegulation;
  const [showAgents, setShowAgents] = useState(false);
  const [showEcoZones, setShowEcoZones] = useState(false);
  const [showProtectedZones, setShowProtectedZones] = useState(false);
  const [protectedZonesExpanded, setProtectedZonesExpanded] = useState(false);
  // États pour chaque type de zone protégée
  const [showForetClassee, setShowForetClassee] = useState(false);
  const [showReserve, setShowReserve] = useState(false);
  const [showParcNational, setShowParcNational] = useState(false);
  const [showAireCommunautaire, setShowAireCommunautaire] = useState(false);
  const [showZoneTampon, setShowZoneTampon] = useState(false);
  const [showAMP, setShowAMP] = useState(false);
  const [showExploitationForestiere, setShowExploitationForestiere] = useState(false);
  const [showEmpietement, setShowEmpietement] = useState(false);
  const [showFeuxBrousse, setShowFeuxBrousse] = useState(false);
  const [showCarriere, setShowCarriere] = useState(false);
  const [showConcessionMiniere, setShowConcessionMiniere] = useState(false);
  const [showAutre, setShowAutre] = useState(false);
  const [showAlerts, setShowAlerts] = useState(isAlerteMapMode);
  const [selectedMarkerType, setSelectedMarkerType] = useState<string | null>(null);
  const [agentsForMap, setAgentsForMap] = useState<Array<{ id: number; username?: string | null; firstName?: string | null; lastName?: string | null; phone?: string | null; role?: string | null; region?: string | null; departement?: string | null; agentLat?: number | null; agentLon?: number | null }>>([]);
  const [agentsCounts, setAgentsCounts] = useState<{ regional: number; sector: number; total: number }>({ regional: 0, sector: 0, total: 0 });
  const [controlsCollapsed, setControlsCollapsed] = useState(true);
  const [showInfractions, setShowInfractions] = useState(false);
  const [departementsExpanded, setDepartementsExpanded] = useState(false);
  const [regionsExpanded, setRegionsExpanded] = useState(false);
  const [infractionsForMap, setInfractionsForMap] = useState<any[]>([]);
  const [infractionsCountsByRegion, setInfractionsCountsByRegion] = useState<Record<string, number>>({});
  const [infractionsPanel, setInfractionsPanel] = useState<null | {
    region: string;
    totals: { infractions: number; contrevenants: number; recette: number };
    byCodeInfractions: Array<{ label: string; value: number; color: string }>;
    byCodeContrevenants: Array<{ label: string; value: number; color: string }>;
    byCodeRecette: Array<{ label: string; value: number; color: string }>;
  }>(null);

  const [currentRegionsGeoJson, setCurrentRegionsGeoJson] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, RegionProperties> | null>(null);
  const [currentDepartementsGeoJson, setCurrentDepartementsGeoJson] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties> | null>(null);
  const [currentCommunesGeoJson, setCurrentCommunesGeoJson] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties> | null>(null);
  const [currentLocalitesGeoJson, setCurrentLocalitesGeoJson] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties> | null>(null);
  const [loadingLocalites, setLoadingLocalites] = useState(false);
  const [currentArrondissementsGeoJson, setCurrentArrondissementsGeoJson] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties> | null>(null);
  const [currentEcoZonesGeoJson, setCurrentEcoZonesGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [currentProtectedZonesGeoJson, setCurrentProtectedZonesGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  // GeoJSON pour chaque type de zone protégée
  const [foretClasseeGeoJSON, setForetClasseeGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [reserveGeoJSON, setReserveGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [parcNationalGeoJSON, setParcNationalGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [aireCommunautaireGeoJSON, setAireCommunautaireGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [zoneTamponGeoJSON, setZoneTamponGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [ampGeoJSON, setAMPGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [empietementGeoJSON, setEmpietementGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [feuxBrousseGeoJSON, setFeuxBrousseGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [carriereGeoJSON, setCarriereGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [concessionMiniereGeoJSON, setConcessionMiniereGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [autreGeoJSON, setAutreGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [exploitationForestiereGeoJSON, setExploitationForestiereGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  const [currentZicsGeoJson, setCurrentZicsGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [currentAmodieesGeoJson, setCurrentAmodieesGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [currentParcVisiteGeoJson, setCurrentParcVisiteGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [currentRegulationGeoJson, setCurrentRegulationGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [allHuntingZonesGeoJson, setAllHuntingZonesGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);

  // Configuration modulaire (source unique : zone_types, protected_zone_types, map_control_menu_config)
  type DynamicHuntingType = {
    id: number;
    key: string;
    label: string;
    color: string;
    isActive: boolean;
    iconType: MapIconType;
    iconValue: string;
    sortOrder: number;
    showInMapMenu: boolean;
  };
  type DynamicProtectedType = {
    id?: number;
    key: string;
    label: string;
    color: string;
    isActive: boolean;
    iconType: MapIconType;
    iconValue: string;
    sortOrder: number;
    showInMapMenu: boolean;
    placement: ProtectedZonePlacement;
  };

  const [huntingZoneTypesConfig, setHuntingZoneTypesConfig] = useState<DynamicHuntingType[]>([
    { id: 1, key: 'zic', label: 'ZICs', color: '#3B82F6', isActive: true, iconType: 'builtin', iconValue: 'crosshairs', sortOrder: 1, showInMapMenu: true },
    { id: 2, key: 'amodiee', label: 'Amodiées', color: '#F472B6', isActive: true, iconType: 'builtin', iconValue: 'crosshairs', sortOrder: 2, showInMapMenu: true },
    { id: 3, key: 'parc_visite', label: 'Parcs', color: '#f59e0b', isActive: true, iconType: 'builtin', iconValue: 'paw', sortOrder: 3, showInMapMenu: true },
    { id: 4, key: 'regulation', label: 'Régulation', color: '#dc2626', isActive: true, iconType: 'builtin', iconValue: 'bullseye', sortOrder: 4, showInMapMenu: true },
  ]);
  const [protectedZoneTypesConfig, setProtectedZoneTypesConfig] = useState<DynamicProtectedType[]>(
    DEFAULT_PROTECTED_ZONE_TYPES.map((d) => ({ ...d, isActive: true, showInMapMenu: true }))
  );
  const [mapSystemMenuConfig, setMapSystemMenuConfig] = useState<MapMenuSystemItem[]>(DEFAULT_MAP_SYSTEM_MENU_ITEMS);
  const [activeDynamicProtected, setActiveDynamicProtected] = useState<Record<string, boolean>>({});
  const [activeDynamicHunting, setActiveDynamicHunting] = useState<Record<string, boolean>>({});

  const normZoneKey = (s?: string | null) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '_')
      .trim();

  // Charger les configurations modulaires depuis l'API (avec rafraîchissement live lors d'une modification dans Paramètres)
  useEffect(() => {
    let cancelled = false;
    const loadModularConfig = async () => {
      try {
        const [ztResp, pztResp, menuResp, allZonesResp] = await Promise.all([
          apiRequest<any>({ url: '/api/settings/zone-types', method: 'GET' }).catch(() => null),
          apiRequest<any>({ url: '/api/settings/protected-zone-types', method: 'GET' }).catch(() => null),
          apiRequest<any>({ url: '/api/settings/map-menu-config', method: 'GET' }).catch(() => null),
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones', method: 'GET' }).catch(() => null),
        ]);
        if (cancelled) return;

        const ztRows = Array.isArray(ztResp?.data) ? ztResp.data : Array.isArray(ztResp) ? ztResp : null;
        if (ztRows && ztRows.length > 0) {
          const mappedZt: DynamicHuntingType[] = ztRows.map((r: any, idx: number) => ({
            id: Number(r.id ?? idx + 1),
            key: String(r.key || ''),
            label: String(r.label || r.key || ''),
            color: String(r.color || '#0ea5e9'),
            isActive: Boolean(r.isActive ?? r.is_active ?? true),
            iconType: (r.iconType ?? r.icon_type ?? 'builtin') as MapIconType,
            iconValue: String(r.iconValue ?? r.icon_value ?? 'crosshairs'),
            sortOrder: Number(r.sortOrder ?? r.sort_order ?? idx + 1),
            showInMapMenu: (r.showInMapMenu ?? r.show_in_map_menu) !== false,
          }));
          mappedZt.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'fr'));
          setHuntingZoneTypesConfig(mappedZt);
        }

        const pztRows = Array.isArray(pztResp?.data) ? pztResp.data : Array.isArray(pztResp) ? pztResp : null;
        if (pztRows) {
          const mappedPzt: DynamicProtectedType[] = pztRows.map((r: any, idx: number) => ({
            id: Number(r.id ?? idx + 1),
            key: String(r.key || ''),
            label: String(r.label || r.key || ''),
            color: String(r.color || '#065f46'),
            isActive: Boolean(r.isActive ?? r.is_active ?? true),
            iconType: (r.iconType ?? r.icon_type ?? 'builtin') as MapIconType,
            iconValue: String(r.iconValue ?? r.icon_value ?? 'polygon'),
            sortOrder: Number(r.sortOrder ?? r.sort_order ?? idx + 1),
            showInMapMenu: (r.showInMapMenu ?? r.show_in_map_menu) !== false,
            placement: ((r.placement ?? 'submenu') === 'main' ? 'main' : 'submenu') as ProtectedZonePlacement,
          }));
          mappedPzt.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'fr'));
          setProtectedZoneTypesConfig(mappedPzt);
        }

        const menuRows = Array.isArray(menuResp?.data) ? menuResp.data : Array.isArray(menuResp) ? menuResp : null;
        if (menuRows) {
          setMapSystemMenuConfig(mergeMapSystemMenuItems(menuRows));
        }

        if (allZonesResp && Array.isArray(allZonesResp.features)) {
          setAllHuntingZonesGeoJson(allZonesResp);
        }
      } catch (e) {
        console.warn('[MapPage] Chargement config modulaire carte:', e);
      }
    };

    void loadModularConfig();
    const onUpdated = () => {
      void loadModularConfig();
    };
    window.addEventListener('scodi:map-config-updated', onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('scodi:map-config-updated', onUpdated);
    };
  }, []);

  const sysMenuByKey = useMemo(() => {
    const map = new Map<string, MapMenuSystemItem>();
    for (const item of mapSystemMenuConfig) map.set(item.key, item);
    return map;
  }, [mapSystemMenuConfig]);

  const getSysItem = (key: string): MapMenuSystemItem =>
    sysMenuByKey.get(key) ||
    DEFAULT_MAP_SYSTEM_MENU_ITEMS.find((d) => d.key === key) || {
      key,
      label: key,
      visible: true,
      iconType: 'builtin',
      iconValue: 'marker',
      color: '#111827',
      sortOrder: 99,
    };

  const getMenuOrder = (key: string, fallback: number): number => {
    const found = sysMenuByKey.get(key.toLowerCase());
    if (found && Number.isFinite(found.sortOrder)) return Math.round(found.sortOrder);
    return Math.round(fallback);
  };

  const isMenuEntryVisible = (key: string): boolean => {
    const found = sysMenuByKey.get(key.toLowerCase());
    return found ? found.visible !== false : true;
  };

  // Accordéon strict : un seul sous-volet déplié à la fois (évite tout chevauchement)
  const toggleFlyout = (panel: 'alerts' | 'regions' | 'departements' | 'protected' | 'basemap') => {
    if (panel === 'alerts') {
      const next = !alertsOptionsExpanded;
      setAlertsOptionsExpanded(next);
      if (next) {
        setRegionsExpanded(false);
        setDepartementsExpanded(false);
        setProtectedZonesExpanded(false);
        setBasemapExpanded(false);
      }
    } else if (panel === 'regions') {
      const next = !regionsExpanded;
      setRegionsExpanded(next);
      if (next) {
        setAlertsOptionsExpanded(false);
        setDepartementsExpanded(false);
        setProtectedZonesExpanded(false);
        setBasemapExpanded(false);
      }
    } else if (panel === 'departements') {
      const next = !departementsExpanded;
      setDepartementsExpanded(next);
      if (next) {
        setAlertsOptionsExpanded(false);
        setRegionsExpanded(false);
        setProtectedZonesExpanded(false);
        setBasemapExpanded(false);
      }
    } else if (panel === 'basemap') {
      const next = !basemapExpanded;
      setBasemapExpanded(next);
      if (next) {
        setAlertsOptionsExpanded(false);
        setRegionsExpanded(false);
        setDepartementsExpanded(false);
        setProtectedZonesExpanded(false);
      }
    } else {
      const next = !protectedZonesExpanded;
      setProtectedZonesExpanded(next);
      if (next) {
        setAlertsOptionsExpanded(false);
        setRegionsExpanded(false);
        setDepartementsExpanded(false);
        setBasemapExpanded(false);
      }
    }
  };

  // Bouton Retour Android : fermer d'abord le sous-volet / panneau SIG ouvert sur la carte
  useEffect(() => {
    const onCloseSigPanel = (event: Event) => {
      if (event.defaultPrevented) return;
      if (
        alertsOptionsExpanded ||
        regionsExpanded ||
        departementsExpanded ||
        protectedZonesExpanded ||
        basemapExpanded
      ) {
        setAlertsOptionsExpanded(false);
        setRegionsExpanded(false);
        setDepartementsExpanded(false);
        setProtectedZonesExpanded(false);
        setBasemapExpanded(false);
        event.preventDefault();
        return;
      }
      if (infractionsPanel) {
        setInfractionsPanel(null);
        event.preventDefault();
        return;
      }
      if (!controlsCollapsed) {
        setControlsCollapsed(true);
        event.preventDefault();
      }
    };
    window.addEventListener('scodi:close-sig-panel', onCloseSigPanel);
    return () => window.removeEventListener('scodi:close-sig-panel', onCloseSigPanel);
  }, [
    alertsOptionsExpanded,
    regionsExpanded,
    departementsExpanded,
    protectedZonesExpanded,
    basemapExpanded,
    infractionsPanel,
    controlsCollapsed,
  ]);

  const activeProtectedTypes = useMemo(
    () => protectedZoneTypesConfig.filter((t) => t.isActive && t.showInMapMenu !== false),
    [protectedZoneTypesConfig]
  );
  const submenuProtectedTypes = useMemo(
    () => activeProtectedTypes.filter((t) => t.placement !== 'main'),
    [activeProtectedTypes]
  );
  const mainProtectedTypes = useMemo(
    () => activeProtectedTypes.filter((t) => t.placement === 'main'),
    [activeProtectedTypes]
  );
  const activeHuntingTypes = useMemo(
    () => huntingZoneTypesConfig.filter((t) => t.isActive && t.showInMapMenu !== false),
    [huntingZoneTypesConfig]
  );

  const zoneTypeColors = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of huntingZoneTypesConfig) {
      map[normZoneKey(t.key)] = t.color || '#0ea5e9';
    }
    return map;
  }, [huntingZoneTypesConfig]);

  const protectedGeoByType = useMemo(() => {
    const byKey: Record<string, GeoJSON.FeatureCollection> = {};
    const features = currentProtectedZonesGeoJson?.features || [];
    for (const f of features) {
      const k = normZoneKey((f as any)?.properties?.type);
      if (!k) continue;
      if (!byKey[k]) byKey[k] = { type: 'FeatureCollection', features: [] };
      byKey[k].features.push(f);
    }
    return byKey;
  }, [currentProtectedZonesGeoJson]);

  const customHuntingGeoByType = useMemo(() => {
    const byKey: Record<string, GeoJSON.FeatureCollection> = {};
    const features = allHuntingZonesGeoJson?.features || [];
    for (const f of features) {
      const k = normZoneKey((f as any)?.properties?.type);
      if (!k) continue;
      if (!byKey[k]) byKey[k] = { type: 'FeatureCollection', features: [] };
      byKey[k].features.push(f);
    }
    return byKey;
  }, [allHuntingZonesGeoJson]);

  const isHuntingKeyActive = (rawKey: string): boolean => {
    const k = normZoneKey(rawKey);
    if (k === 'zic') return finalShowZics;
    if (k === 'amodiee') return finalShowAmodiees;
    if (k === 'parc_visite') return finalShowParcVisite;
    if (k === 'regulation') return finalShowRegulation;
    return !!activeDynamicHunting[k];
  };

  const toggleHuntingKey = (rawKey: string) => {
    const k = normZoneKey(rawKey);
    if (k === 'zic') { setShowZics((v) => !v); return; }
    if (k === 'amodiee') { setShowAmodiees((v) => !v); return; }
    if (k === 'parc_visite') { setShowParcVisite((v) => !v); return; }
    if (k === 'regulation') { setShowRegulation((v) => !v); return; }
    setActiveDynamicHunting((prev) => ({ ...prev, [k]: !prev[k] }));
  };

  const getHuntingKeyCount = (rawKey: string): number => {
    const k = normZoneKey(rawKey);
    if (k === 'zic') return currentZicsGeoJson?.features?.length || 0;
    if (k === 'amodiee') return currentAmodieesGeoJson?.features?.length || 0;
    if (k === 'parc_visite') return currentParcVisiteGeoJson?.features?.length || 0;
    if (k === 'regulation') return currentRegulationGeoJson?.features?.length || 0;
    return customHuntingGeoByType[k]?.features?.length || (zonesCounts as any)?.[k] || 0;
  };

  const dynamicZoneLayers = useMemo(() => {
    const layers: Array<{
      key: string;
      label: string;
      color: string;
      geoJSON: GeoJSON.FeatureCollection | null;
      visible: boolean;
      isProtected?: boolean;
    }> = [];

    // 1. Toutes les couches de zones protégées pilotées par protected_zone_types
    for (const pt of activeProtectedTypes) {
      const k = normZoneKey(pt.key);
      layers.push({
        key: `prot_${k}`,
        label: pt.label,
        color: pt.color || '#065f46',
        geoJSON: protectedGeoByType[k] || null,
        visible: !!activeDynamicProtected[k],
        isProtected: true,
      });
    }

    // 2. Tous les types de zones de chasse personnalisés (en dehors des 4 couches dédiées)
    const builtinHuntingKeys = new Set(['zic', 'amodiee', 'parc_visite', 'regulation']);
    for (const ht of activeHuntingTypes) {
      const k = normZoneKey(ht.key);
      if (builtinHuntingKeys.has(k)) continue;
      layers.push({
        key: `hunt_${k}`,
        label: ht.label,
        color: ht.color || '#0ea5e9',
        geoJSON: customHuntingGeoByType[k] || null,
        visible: !!activeDynamicHunting[k],
        isProtected: false,
      });
    }

    return layers;
  }, [
    activeProtectedTypes,
    protectedGeoByType,
    activeDynamicProtected,
    activeHuntingTypes,
    customHuntingGeoByType,
    activeDynamicHunting,
  ]);

  const dynamicLegendItems = useMemo(() => {
    const items: Array<{ key: string; label: string; color: string }> = [];
    for (const ht of activeHuntingTypes) {
      if (isAlerteMapMode && normZoneKey(ht.key) === 'regulation') continue;
      if (isHuntingKeyActive(ht.key)) {
        items.push({ key: `h_${ht.key}`, label: ht.label, color: ht.color || '#0ea5e9' });
      }
    }
    for (const pt of activeProtectedTypes) {
      const k = normZoneKey(pt.key);
      if (activeDynamicProtected[k]) {
        items.push({ key: `p_${pt.key}`, label: pt.label, color: pt.color || '#065f46' });
      }
    }
    return items;
  }, [
    activeHuntingTypes,
    activeProtectedTypes,
    activeDynamicProtected,
    activeDynamicHunting,
    finalShowZics,
    finalShowAmodiees,
    finalShowParcVisite,
    finalShowRegulation,
    isAlerteMapMode,
  ]);
  const [regionStatuses, setRegionStatuses] = useState<RegionStatusData>({});
  const [colorizeRegionsByStatus, setColorizeRegionsByStatus] = useState(false);
  const [regionStatusDataLoaded, setRegionStatusDataLoaded] = useState(false);
  const infractionsButtonRef = useRef<HTMLSpanElement | null>(null);

  const renderProtectedZoneCount = (geoJSON?: GeoJSON.FeatureCollection | null) => {
    const count = Array.isArray(geoJSON?.features) ? geoJSON!.features.length : 0;
    if (!count) return null;
    return (
      <span className="protected-badge" style={{ marginLeft: 'auto' }}>
        {count}
      </span>
    );
  };

  // Précharger les infractions au montage pour afficher le badge immédiatement
  useEffect(() => {
    try {
      const cached = mapCache.get();
      const hasCached = Array.isArray(cached.infractions) && cached.infractions.length > 0;
      if (!hasCached) {
        fetchInfractionsForMap().catch(() => {});
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, []);

  const [alertsForMap, setAlertsForMap] = useState<Array<{ id: number; title: string | null; message: string | null; nature: string | null; region: string | null; departement?: string | null; lat: number; lon: number; created_at: string; sender?: { first_name: string | null; last_name: string | null; phone: string | null; role?: string | null; region?: string | null; departement?: string | null } }>>([]);
  const [onlyActiveAlerts, setOnlyActiveAlerts] = useState(true);
  const [alertPeriodFilter, setAlertPeriodFilter] = useState<string>("24h");
  const [selectedMonthYear, setSelectedMonthYear] = useState<string>("all");

  const activeAlertsCount = useMemo(() => {
    const now = new Date().getTime();
    const twentyFourHours = 24 * 60 * 60 * 1000;
    return (alertsForMap || []).filter(alert => {
      const time = new Date(alert.created_at).getTime();
      return (now - time) < twentyFourHours;
    }).length;
  }, [alertsForMap]);

  const isCriticalAlertItem = (alert: { nature?: string | null; title?: string | null }) => {
    const n = (alert.nature || '').toLowerCase();
    const t = (alert.title || '').toLowerCase();
    const text = (!n || n === 'autre') ? `${n} ${t}` : n;
    return (
      text.includes('feu') ||
      text.includes('brousse') ||
      text.includes('braconn') ||
      text.includes('coupe') ||
      text.includes('bois') ||
      text.includes('trafic')
    );
  };

  const criticalAlertsCount = useMemo(() => {
    const now = new Date().getTime();
    const twentyFourHours = 24 * 60 * 60 * 1000;
    return (alertsForMap || []).filter(alert => {
      const time = new Date(alert.created_at).getTime();
      return isCriticalAlertItem(alert) && (now - time) < twentyFourHours;
    }).length;
  }, [alertsForMap]);

  const totalCriticalAlertsCount = useMemo(() => {
    return (alertsForMap || []).filter(alert => isCriticalAlertItem(alert)).length;
  }, [alertsForMap]);

  const threeDaysAlertsCount = useMemo(() => {
    const now = new Date().getTime();
    const threeDays = 3 * 24 * 60 * 60 * 1000;
    return (alertsForMap || []).filter(alert => {
      const time = new Date(alert.created_at).getTime();
      return isCriticalAlertItem(alert) && (now - time) < threeDays;
    }).length;
  }, [alertsForMap]);

  const oneWeekAlertsCount = useMemo(() => {
    const now = new Date().getTime();
    const oneWeek = 7 * 24 * 60 * 60 * 1000;
    return (alertsForMap || []).filter(alert => {
      const time = new Date(alert.created_at).getTime();
      return isCriticalAlertItem(alert) && (now - time) < oneWeek;
    }).length;
  }, [alertsForMap]);

  const currentMonthYear = useMemo(() => {
    const d = new Date();
    const frMonths = [
      "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
      "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"
    ];
    const month = d.getMonth();
    const year = d.getFullYear();
    
    // Count alerts in this month
    const count = (alertsForMap || []).filter(alert => {
      if (!alert.created_at) return false;
      const ad = new Date(alert.created_at);
      return isCriticalAlertItem(alert) && ad.getFullYear() === year && ad.getMonth() === month;
    }).length;

    return {
      value: `${year}-${month}`,
      label: `${frMonths[month]} ${year} (${count})`
    };
  }, [alertsForMap]);

  const previousMonthYear = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    
    const frMonths = [
      "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
      "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"
    ];
    const month = d.getMonth();
    const year = d.getFullYear();
    
    // Count alerts in this month
    const count = (alertsForMap || []).filter(alert => {
      if (!alert.created_at) return false;
      const ad = new Date(alert.created_at);
      return isCriticalAlertItem(alert) && ad.getFullYear() === year && ad.getMonth() === month;
    }).length;

    return {
      value: `${year}-${month}`,
      label: `${frMonths[month]} ${year} (${count})`
    };
  }, [alertsForMap]);

  const filteredAlertsForMap = useMemo(() => {
    let list = alertsForMap || [];

    // Ne garder que les alertes critiques (Feux de brousse, Braconnage, Coupe de bois, Trafic)
    list = list.filter(alert => isCriticalAlertItem(alert));

    const now = new Date().getTime();
    const twentyFourHours = 24 * 60 * 60 * 1000;
    const threeDays = 3 * twentyFourHours;
    const oneWeek = 7 * twentyFourHours;

    if (onlyActiveAlerts) {
      // Masquer les alertes désactivées (>24h)
      list = list.filter(alert => {
        const time = new Date(alert.created_at).getTime();
        return (now - time) < twentyFourHours;
      });
    } else {
      // Filtrer selon la période sélectionnée
      if (alertPeriodFilter === '24h') {
        list = list.filter(alert => {
          const time = new Date(alert.created_at).getTime();
          return (now - time) < twentyFourHours;
        });
      } else if (alertPeriodFilter === '3d') {
        list = list.filter(alert => {
          const time = new Date(alert.created_at).getTime();
          return (now - time) < threeDays;
        });
      } else if (alertPeriodFilter === '1w') {
        list = list.filter(alert => {
          const time = new Date(alert.created_at).getTime();
          return (now - time) < oneWeek;
        });
      } else if (alertPeriodFilter === 'all' && selectedMonthYear !== 'all') {
        const [yearStr, monthStr] = selectedMonthYear.split('-');
        const targetYear = parseInt(yearStr);
        const targetMonth = parseInt(monthStr);
        list = list.filter(alert => {
          const date = new Date(alert.created_at);
          return date.getFullYear() === targetYear && date.getMonth() === targetMonth;
        });
      }
    }

    return list;
  }, [alertsForMap, onlyActiveAlerts, alertPeriodFilter, selectedMonthYear]);
  const [showHuntingReports, setShowHuntingReports] = useState(false);
  const [huntingReportsData, setHuntingReportsData] = useState<Array<{ lat: number; lon: number; species?: string | null; quantity?: number | null; date?: string | null; location?: string | null; photoUrl?: string | null; region?: string | null; departement?: string | null }>>([]);
  const [huntingReportsCount, setHuntingReportsCount] = useState<number>(0);

  // États pour les compteurs rapides
  const [zonesCounts, setZonesCounts] = useState<{ zic: number; amodiee: number; parc_visite: number; regulation: number }>({ zic: 0, amodiee: 0, parc_visite: 0, regulation: 0 });
  const [protectedZonesCounts, setProtectedZonesCounts] = useState<Record<string, number>>({});

    const mapRef = useRef<any>(null);
  const [initialLoading, setInitialLoading] = useState<boolean>(() => {
    const c = mapCache.get();
    return !(c.regions || c.zics || c.protectedZones);
  });
  const [loadProgress, setLoadProgress] = useState<number>(() => {
    const c = mapCache.get();
    return (c.regions || c.zics || c.protectedZones) ? 100 : 0;
  });

  // Mettre à jour la progression de chargement en fonction des couches de base réellement chargées au montage
  useEffect(() => {
    if (!initialLoading) {
      if (loadProgress < 100) setLoadProgress(100);
      return;
    }
    const coreSteps = [
      !!currentRegionsGeoJson,
      !!currentDepartementsGeoJson,
      !!currentEcoZonesGeoJson,
      !!currentProtectedZonesGeoJson,
    ];
    const total = coreSteps.length;
    const loaded = coreSteps.filter(Boolean).length;
    const pct = Math.round((loaded / Math.max(1, total)) * 100);
    setLoadProgress((prev) => Math.max(prev, pct));
  }, [
    initialLoading,
    loadProgress,
    currentRegionsGeoJson,
    currentDepartementsGeoJson,
    currentEcoZonesGeoJson,
    currentProtectedZonesGeoJson,
  ]);

  // Fermer l'overlay initial dès que les couches de base sont prêtes ou après délai de sécurité (toujours à 100%)
  useEffect(() => {
    if (!initialLoading) return;
    const baseReady = !!currentRegionsGeoJson && !!currentDepartementsGeoJson;
    if (loadProgress >= 95 || baseReady) {
      const t = setTimeout(() => {
        setLoadProgress(100);
        setInitialLoading(false);
      }, 250);
      return () => clearTimeout(t);
    }
    const safety = setTimeout(() => {
      setLoadProgress(100);
      setInitialLoading(false);
    }, 6000);
    return () => clearTimeout(safety);
  }, [initialLoading, loadProgress, currentRegionsGeoJson, currentDepartementsGeoJson]);

  useEffect(() => {
    const cached = mapCache.get();
    if (cached.regions) setCurrentRegionsGeoJson(cached.regions as any);
    if (cached.departements) setCurrentDepartementsGeoJson(cached.departements as any);
    if (cached.communes) setCurrentCommunesGeoJson(cached.communes as any);
    if (cached.localites && cached.localitesUserId === (user?.id ?? null)) {
      setCurrentLocalitesGeoJson(cached.localites as any);
    }
    if (cached.arrondissements) setCurrentArrondissementsGeoJson(cached.arrondissements as any);
    if (cached.ecoZones) setCurrentEcoZonesGeoJson(cached.ecoZones as any);
    if (cached.zics) setCurrentZicsGeoJson(cached.zics as any);
    if (cached.amodiees) setCurrentAmodieesGeoJson(cached.amodiees as any);
    if (cached.parcVisite) setCurrentParcVisiteGeoJson(cached.parcVisite as any);
    if (cached.regulation) setCurrentRegulationGeoJson(cached.regulation as any);
    if (cached.protectedZones) setCurrentProtectedZonesGeoJson(cached.protectedZones as any);
    if (cached.foretClassee) setForetClasseeGeoJSON(cached.foretClassee as any);
    if (cached.reserve) setReserveGeoJSON(cached.reserve as any);
    if (cached.parcNational) setParcNationalGeoJSON(cached.parcNational as any);
    if (cached.aireCommunautaire) setAireCommunautaireGeoJSON(cached.aireCommunautaire as any);
    if (cached.zoneTampon) setZoneTamponGeoJSON(cached.zoneTampon as any);
    if (cached.amp) setAMPGeoJSON(cached.amp as any);
    if (cached.exploitationForestiere) setExploitationForestiereGeoJSON(cached.exploitationForestiere as any);
    if (cached.empietement) setEmpietementGeoJSON(cached.empietement as any);
    if (cached.feuxBrousse) setFeuxBrousseGeoJSON(cached.feuxBrousse as any);
    if (cached.carriere) setCarriereGeoJSON(cached.carriere as any);
    if (cached.concessionMiniere) setConcessionMiniereGeoJSON(cached.concessionMiniere as any);
    if (cached.autre) setAutreGeoJSON(cached.autre as any);
    if (cached.alerts) setAlertsForMap(cached.alerts as any);
    if (Array.isArray(cached.infractions) && cached.infractions.length) setInfractionsForMap(cached.infractions as any);
    if (cached.zonesCounts) setZonesCounts(cached.zonesCounts);
    if (cached.protectedCounts) setProtectedZonesCounts(cached.protectedCounts);
    if (cached.agents) setAgentsForMap(cached.agents);
    try {
      const storageKey = isAlerteMapMode ? 'mapPage.toggles.alerte' : 'mapPage.toggles';
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const t = JSON.parse(saved);
        if (!isAlerteMapMode && typeof t.showRegions === 'boolean') setShowRegions(t.showRegions);
        if (!isAlerteMapMode && typeof t.showDepartements === 'boolean') setShowDepartements(t.showDepartements);
        if (!isAlerteMapMode && typeof t.showCommunes === 'boolean') setShowCommunes(t.showCommunes);
        if (typeof t.showLocalites === 'boolean') setShowLocalites(t.showLocalites);
        if (!isAlerteMapMode && typeof t.showArrondissements === 'boolean') setShowArrondissements(t.showArrondissements);
        if (typeof t.showZics === 'boolean') setShowZics(t.showZics);
        if (typeof t.showAmodiees === 'boolean') setShowAmodiees(t.showAmodiees);
        if (typeof t.showParcVisite === 'boolean') setShowParcVisite(t.showParcVisite);
        if (!isAlerteMapMode && typeof t.showRegulation === 'boolean') setShowRegulation(t.showRegulation);
        if (typeof t.useSatellite === 'boolean') setUseSatellite(t.useSatellite);
        if (typeof t.basemap === 'string' && MAP_BASEMAP_OPTIONS.some((o) => o.id === t.basemap)) {
          const id = t.basemap as MapBasemapId;
          setBasemap(id);
          setUseSatellite(MAP_BASEMAP_OPTIONS.find((o) => o.id === id)?.isSatelliteLike ?? false);
        } else if (typeof t.useSatellite === 'boolean' && t.useSatellite) {
          setBasemap('satellite');
        }
        if (!isAlerteMapMode && typeof t.showEcoZones === 'boolean') setShowEcoZones(t.showEcoZones);
        if (typeof t.showProtectedZones === 'boolean') setShowProtectedZones(t.showProtectedZones);
        if (!isAlerteMapMode && typeof t.showAgents === 'boolean') setShowAgents(t.showAgents);
        if (!isAlerteMapMode && typeof t.colorizeRegionsByStatus === 'boolean') setColorizeRegionsByStatus(t.colorizeRegionsByStatus);
        if (typeof t.showInfractions === 'boolean') setShowInfractions(t.showInfractions);
        if (typeof t.showExploitationForestiere === 'boolean') setShowExploitationForestiere(t.showExploitationForestiere);
      }
      if (isAlerteMapMode) {
        setShowRegions(false);
        setShowDepartements(false);
        setShowCommunes(false);
        setShowArrondissements(false);
        setShowRegulation(false);
        setColorizeRegionsByStatus(false);
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, []);

  useEffect(() => {
    const storageKey = isAlerteMapMode ? 'mapPage.toggles.alerte' : 'mapPage.toggles';
    const t = {
      showRegions,
      showDepartements,
      showCommunes,
      showLocalites,
      showArrondissements,
      showZics,
      showAmodiees,
      showParcVisite,
      showRegulation,
      showEcoZones,
      showProtectedZones,
      showAgents,
      colorizeRegionsByStatus,
      showInfractions,
      showExploitationForestiere,
      useSatellite,
      basemap,
    };
    try { localStorage.setItem(storageKey, JSON.stringify(t)); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
  }, [isAlerteMapMode, showRegions, showDepartements, showCommunes, showLocalites, showArrondissements, showZics, showAmodiees, showParcVisite, showRegulation, showEcoZones, showProtectedZones, showAgents, colorizeRegionsByStatus, showInfractions, showExploitationForestiere, useSatellite, basemap]);

  useEffect(() => {
    if (controlsCollapsed) {
      if (departementsExpanded) setDepartementsExpanded(false);
      if (regionsExpanded) setRegionsExpanded(false);
    }
  }, [controlsCollapsed, departementsExpanded, regionsExpanded]);

  // Helpers de normalisation + filtrage selon le rôle agent
  const normalize = (s?: string | null) => String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const userRegion = normalize((user as any)?.region);
  const userDep = normalize((user as any)?.departement || (user as any)?.zone);
  const isSuperAdminFlag = isUserSuperAdmin(user);
  const isAdmin = user?.role === 'admin' || isSuperAdminFlag;
  const isRegionalAgent = user?.role === 'agent' && (user as any)?.type !== 'secteur' && !!userRegion;
  const isSectorAgent = (user?.role === 'agent' && (user as any)?.type === 'secteur' && !!userDep) || (user?.role === 'sub-agent' && !!userDep);
  const isSupervisor = !!(user as any)?.isSupervisorRole;

  const filterAlertsForMap = (data: any[]): any[] => {
    const list = Array.isArray(data) ? data : [];
    if (isAdmin || isHunterOrGuide) return list;
    if (isSupervisor) {
      return filterAlertsForSupervisor(list, {
        region: (user as any)?.region ?? null,
        departement: (user as any)?.departement ?? (user as any)?.zone ?? null,
        commune: (user as any)?.commune ?? null,
        arrondissement: (user as any)?.arrondissement ?? null,
      });
    }
    return list;
  };

  // Charger les infractions (lazy) pour la carte
  const fetchInfractionsForMap = async () => {
    try {
      const cached = mapCache.get();
      const cachedInfractions = Array.isArray(cached.infractions) ? cached.infractions : null;
      if (cachedInfractions && cachedInfractions.length) {
        setInfractionsForMap(cachedInfractions);
        return cachedInfractions;
      }

      const data = await apiRequest<any[]>({ url: '/api/infractions/infractions', method: 'GET' });
      const arr = Array.isArray(data) ? data : (data as any)?.data || [];
      setInfractionsForMap(arr);
      mapCache.set({ infractions: arr, infractionsFetchedAt: Date.now() });
      return arr;
    } catch (e) {
      console.error('[MapPage] Échec chargement infractions:', e);
      setInfractionsForMap([]);
      return [];
    }
  };

  // Agréger par région avec filtrage par rôle
  useEffect(() => {
    const list = Array.isArray(infractionsForMap) ? infractionsForMap : [];
    const filtered = list.filter((inf: any) => {
      if (isAdmin || isHunterOrGuide) return true;
      const reg = normalize(inf?.region);
      const dep = normalize(inf?.departement);
      if (isSectorAgent) {
        if (userDep && dep) return dep === userDep;
        if (userRegion && reg) return reg === userRegion;
        return false;
      }
      if (isRegionalAgent) {
        if (userRegion && reg) return reg === userRegion;
        return false;
      }
      return true;
    });
    const counts: Record<string, number> = {};
    for (const inf of filtered) {
      const key = normalize(inf?.region) || 'nondefini';
      counts[key] = (counts[key] || 0) + 1;
    }
    setInfractionsCountsByRegion(counts);
  }, [infractionsForMap, isAdmin, isHunterOrGuide, isSectorAgent, isRegionalAgent, userRegion, userDep]);

  // Helper: retrouver le nom original de région à partir de son nom normalisé
  const getOriginalRegionName = (normName: string): string => {
    const norm = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    for (const inf of infractionsForMap) {
      if (norm(inf?.region) === normName) return String(inf?.region || normName);
    }
    // fallback: essayer via GeoJSON régions
    const feats = currentRegionsGeoJson?.features || [];
    for (const f of feats as any[]) {
      const props = (f as any)?.properties || {};
      const name = props?.nom || props?.NOM_REGION || props?.nom_region || props?.name || props?.region || '';
      if (norm(name) === normName) return String(name);
    }
    return normName;
  };

  // Handler clic sur une étiquette région (infractions)
  const handleInfractionsRegionClick = (regionName: string) => {
    const norm = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const targetNorm = norm(regionName);
    // Toggle: si la même région est déjà ouverte, fermer
    if (infractionsPanel && norm(infractionsPanel.region) === targetNorm) {
      setInfractionsPanel(null);
      return;
    }
    const list = Array.isArray(infractionsForMap) ? infractionsForMap : [];
    // Appliquer le même filtrage rôle
    const roleFiltered = list.filter((inf: any) => {
      if (isAdmin || isHunterOrGuide) return true;
      const reg = norm(inf?.region);
      const dep = norm(inf?.departement);
      if (isSectorAgent) {
        if (userDep && dep) return dep === userDep;
        if (userRegion && reg) return reg === userRegion;
        return false;
      }
      if (isRegionalAgent) {
        if (userRegion && reg) return reg === userRegion;
        return false;
      }
      return true;
    });
    const inRegion = roleFiltered.filter((inf: any) => norm(inf?.region) === targetNorm);
    const totals = {
      infractions: inRegion.length,
      contrevenants: (() => {
        const ids = new Set<number | string>();
        for (const inf of inRegion) {
          const arr = Array.isArray(inf?.contrevenants) ? inf.contrevenants : [];
          for (const c of arr) {
            if (c?.id != null) ids.add(String(c.id));
          }
        }
        return ids.size;
      })(),
      recette: inRegion.reduce((sum: number, inf: any) => sum + (Number(inf?.montant_chiffre) || 0), 0),
    };
    // Groupes par code
    type Agg = { infractions: number; contrevenants: Set<string>; recette: number };
    const agg: Record<string, Agg> = {};
    const labelOf = (inf: any) => String(inf?.code || inf?.code_infraction || 'N/A');
    for (const inf of inRegion) {
      const key = labelOf(inf);
      if (!agg[key]) agg[key] = { infractions: 0, contrevenants: new Set(), recette: 0 };
      agg[key].infractions += 1;
      const arr = Array.isArray(inf?.contrevenants) ? inf.contrevenants : [];
      for (const c of arr) { if (c?.id != null) agg[key].contrevenants.add(String(c.id)); }
      agg[key].recette += Number(inf?.montant_chiffre) || 0;
    }
    const palette = ['#2563eb','#16a34a','#ea580c','#9333ea','#dc2626','#059669','#0891b2','#b45309','#1f2937'];
    const makeSeries = (selector: (a: Agg) => number) => Object.entries(agg)
      .map(([label, a], i) => ({ label, value: selector(a), color: palette[i % palette.length] }))
      .filter(s => s.value > 0)
      .sort((a,b) => b.value - a.value);
    const byCodeInfractions = makeSeries(a => a.infractions);
    const byCodeContrevenants = makeSeries(a => a.contrevenants.size);
    const byCodeRecette = makeSeries(a => a.recette);
    setInfractionsPanel({ region: regionName, totals, byCodeInfractions, byCodeContrevenants, byCodeRecette });
  };

  const filterZoneFeatureByUserScope = (f: any) => {
    if (!f || !f.properties) return false;
    if (isAdmin || isHunterOrGuide) return true; // pas de restriction pour admin/chasseur/guide
    const p = f.properties || {};
    const zRegion = normalize(p.region || p.nom_region || p.name_region);
    const zDep = normalize(p.departement || p.nom_departement || p.name_departement);
    if (isRegionalAgent) return !!zRegion && zRegion === userRegion;
    if (isSectorAgent) return !!zDep && zDep === userDep;
    return true;
  };

  const filterFCByUserScope = (fc: any): any => {
    try {
      if (!fc || !Array.isArray(fc.features)) return fc;
      // Conserver tout pour admin/chasseur/guide - admin voit TOUTES les zones protégées
      if (isAdmin || isHunterOrGuide) {
        console.log('[MapPage] Admin/Hunter/Guide: pas de filtrage, toutes les zones visibles');
        return fc;
      }
      // Filtrage pour agents régionaux/secteur uniquement
      const features = (Array.isArray(fc.features) ? fc.features : []).filter(filterZoneFeatureByUserScope);
      console.log(`[MapPage] Agent filtrage: ${fc.features.length} -> ${features.length} zones`);
      return { ...(fc || {}), features };
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return fc;
     }
  };

  // Callback pour MapComponent pour mettre à jour le type de marqueur sélectionné
  const handleMarkerTypeSelected = (type: string | null) => {
    setSelectedMarkerType(type);
  };

  // Charger les régions au montage
  useEffect(() => {
    const fetchRegions = async () => {
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, RegionProperties>>({
          url: '/api/regions',
          method: 'GET'
        });
        setCurrentRegionsGeoJson(data);
        mapCache.set({ regions: data });
      } catch (error) {
        console.error("[MapPage] Échec chargement régions:", error);
      }
    };
    if (!currentRegionsGeoJson) fetchRegions();
  }, [currentRegionsGeoJson]);

  // Charger les départements au montage
  useEffect(() => {
    const fetchDepartements = async () => {
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties>>({
          url: '/api/departements',
          method: 'GET'
        });
        setCurrentDepartementsGeoJson(data);
        mapCache.set({ departements: data });
      } catch (error) {
        console.error("[MapPage] Échec chargement départements:", error);
      }
    };
    if (!currentDepartementsGeoJson) fetchDepartements();
  }, [currentDepartementsGeoJson]);

  // Charger les communes à la demande (lors du toggle)
  useEffect(() => {
    if (!showCommunes || currentCommunesGeoJson) return;
    let cancelled = false;
    const fetchCommunes = async () => {
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties>>({
          url: '/api/communes',
          method: 'GET'
        });
        if (!cancelled) {
          setCurrentCommunesGeoJson(data);
          mapCache.set({ communes: data });
        }
      } catch (error) {
        console.error('[MapPage] Échec chargement communes:', error);
      }
    };
    fetchCommunes();
    return () => { cancelled = true; };
  }, [showCommunes, currentCommunesGeoJson]);

  // Réinitialiser le cache localités si l'utilisateur connecté change
  useEffect(() => {
    const cached = mapCache.get();
    if (cached.localites && cached.localitesUserId !== (user?.id ?? null)) {
      setCurrentLocalitesGeoJson(null);
      mapCache.set({ localites: null, localitesUserId: user?.id ?? null });
    }
  }, [user?.id]);

  // Charger les localités à la demande selon le périmètre de l'utilisateur connecté
  useEffect(() => {
    if (!showLocalites || currentLocalitesGeoJson) return;
    let cancelled = false;
    const fetchLocalites = async () => {
      try {
        setLoadingLocalites(true);
        const data = await apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties>>({
          url: '/api/localites',
          method: 'GET'
        });
        if (!cancelled) {
          setCurrentLocalitesGeoJson(data);
          if (Array.isArray(data?.features) && data.features.length > 0) {
            mapCache.set({ localites: data, localitesUserId: user?.id ?? null });
          }
        }
      } catch (error) {
        console.error('[MapPage] Échec chargement localités:', error);
      } finally {
        if (!cancelled) setLoadingLocalites(false);
      }
    };
    fetchLocalites();
    return () => { cancelled = true; };
  }, [showLocalites, currentLocalitesGeoJson, user?.id]);

  // Charger les arrondissements à la demande (lors du toggle)
  useEffect(() => {
    if (!showArrondissements || currentArrondissementsGeoJson) return;
    let cancelled = false;
    const fetchArrondissements = async () => {
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, GeoJSONProperties>>({
          url: '/api/arrondissements',
          method: 'GET'
        });
        if (!cancelled) {
          setCurrentArrondissementsGeoJson(data);
          mapCache.set({ arrondissements: data });
        }
      } catch (error) {
        console.error('[MapPage] Échec chargement arrondissements:', error);
      }
    };
    fetchArrondissements();
    return () => { cancelled = true; };
  }, [showArrondissements, currentArrondissementsGeoJson]);

  // Charger les zones éco-géographiques au montage
  useEffect(() => {
    const fetchEcoZones = async () => {
      try {
        const data = await loadEcoZones();
        setCurrentEcoZonesGeoJson(data);
        mapCache.set({ ecoZones: data as any });
      } catch (error) {
        console.error("[MapPage] Échec chargement zones éco:", error);
      }
    };
    if (!currentEcoZonesGeoJson) fetchEcoZones();
  }, [currentEcoZonesGeoJson]);

  // Chargement rapide des compteurs au montage
  useEffect(() => {
    const fetchCounts = async () => {
      try {
        const [zonesCountsData, protectedCountsData] = await Promise.all([
          apiRequest<{ zic: number; amodiee: number; parc_visite: number; regulation: number }>({ url: '/api/zones/counts', method: 'GET' }).catch(() => ({ zic: 0, amodiee: 0, parc_visite: 0, regulation: 0 })),
          apiRequest<Record<string, number>>({ url: '/api/protected-zones/counts', method: 'GET' }).catch(() => ({})),
        ]);
        setZonesCounts(zonesCountsData);
        setProtectedZonesCounts(protectedCountsData);
        mapCache.set({ zonesCounts: zonesCountsData, protectedCounts: protectedCountsData });
      } catch (e) {
        console.error('[MapPage] Échec chargement compteurs:', e);
      }
    };
    fetchCounts();
  }, [user?.role, userRegion, userDep]);

  // Préchargement des couches ZIC, Amodiées, Parc, Régulation et Zones protégées pour afficher les compteurs immédiatement
  useEffect(() => {
    const prefetchAll = async () => {
      try {
        const [zics, amod, parc, reg, prot] = await Promise.all([
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=zic', method: 'GET' }).catch(() => null),
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=amodiee', method: 'GET' }).catch(() => null),
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=parc_visite', method: 'GET' }).catch(() => null),
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=regulation', method: 'GET' }).catch(() => null),
          apiRequest<GeoJSON.FeatureCollection>({ url: '/api/protected-zones', method: 'GET' }).catch(() => null),
        ]);

        if (zics) setCurrentZicsGeoJson(filterFCByUserScope(zics));
        if (amod) setCurrentAmodieesGeoJson(filterFCByUserScope(amod));
        if (parc) setCurrentParcVisiteGeoJson(filterFCByUserScope(parc));
        if (reg) setCurrentRegulationGeoJson(filterFCByUserScope(reg));

        if (prot) {
          const fc = filterFCByUserScope(prot);
          setCurrentProtectedZonesGeoJson(fc);
          const norm = (s?: string | null) => String(s || '')
            .toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, '_')
            .trim();
          const ofType = (t: string): GeoJSON.FeatureCollection => ({
            type: 'FeatureCollection',
            features: (fc.features || []).filter((f: any) => norm(f?.properties?.type) === t)
          } as any);
          setForetClasseeGeoJSON(ofType('foret_classee'));
          setReserveGeoJSON(ofType('reserve'));
          setParcNationalGeoJSON(ofType('parc_national'));
          setAireCommunautaireGeoJSON(ofType('aire_communautaire'));
          setZoneTamponGeoJSON(ofType('zone_tampon'));
          setAMPGeoJSON(ofType('amp'));
          setEmpietementGeoJSON(ofType('empietement'));
          setFeuxBrousseGeoJSON(ofType('feux_brousse'));
          setCarriereGeoJSON(ofType('carriere'));
          setConcessionMiniereGeoJSON(ofType('concession_miniere'));
          setAutreGeoJSON(ofType('autre'));
          setExploitationForestiereGeoJSON(ofType('exploitation_forestiere'));
          mapCache.set({
            protectedZones: fc as any,
            foretClassee: ofType('foret_classee') as any,
            reserve: ofType('reserve') as any,
            parcNational: ofType('parc_national') as any,
            aireCommunautaire: ofType('aire_communautaire') as any,
            zoneTampon: ofType('zone_tampon') as any,
            amp: ofType('amp') as any,
            empietement: ofType('empietement') as any,
            feuxBrousse: ofType('feux_brousse') as any,
            carriere: ofType('carriere') as any,
            concessionMiniere: ofType('concession_miniere') as any,
            autre: ofType('autre') as any,
            exploitationForestiere: ofType('exploitation_forestiere') as any,
          });
        }
        mapCache.set({
          zics: zics ? filterFCByUserScope(zics) as any : null,
          amodiees: amod ? filterFCByUserScope(amod) as any : null,
          parcVisite: parc ? filterFCByUserScope(parc) as any : null,
          regulation: reg ? filterFCByUserScope(reg) as any : null,
        });
      } catch (e) {
        console.error('[MapPage] Préchargement des couches échoué:', e);
      }
    };
    const hasAll = currentZicsGeoJson && currentAmodieesGeoJson && currentParcVisiteGeoJson && currentRegulationGeoJson && currentProtectedZonesGeoJson;
    if (!hasAll) prefetchAll();
  }, [user?.role, userRegion, userDep, currentZicsGeoJson, currentAmodieesGeoJson, currentParcVisiteGeoJson, currentRegulationGeoJson, currentProtectedZonesGeoJson]);

  // Charger ZICs si affichage activé et cache manquant
  useEffect(() => {
    const ensureZics = async () => {
      if (!finalShowZics) return;
      if (currentZicsGeoJson) return;
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=zic', method: 'GET' });
        setCurrentZicsGeoJson(filterFCByUserScope(data));
      } catch (e) {
        console.error('[MapPage] Échec chargement ZICs:', e);
      }
    };
    ensureZics();
  }, [finalShowZics, currentZicsGeoJson]);

  // Charger Amodiées si affichage activé et cache manquant
  useEffect(() => {
    const ensureAmodiees = async () => {
      if (!finalShowAmodiees) return;
      if (currentAmodieesGeoJson) return;
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=amodiee', method: 'GET' });
        setCurrentAmodieesGeoJson(filterFCByUserScope(data));
      } catch (e) {
        console.error('[MapPage] Échec chargement Amodiées:', e);
      }
    };
    ensureAmodiees();
  }, [finalShowAmodiees, currentAmodieesGeoJson]);

  // Charger Parc de visite si affichage activé et cache manquant
  useEffect(() => {
    const ensureParcVisite = async () => {
      if (!finalShowParcVisite) return;
      if (currentParcVisiteGeoJson) return;
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=parc_visite', method: 'GET' });
        setCurrentParcVisiteGeoJson(filterFCByUserScope(data));
      } catch (e) {
        console.error('[MapPage] Échec chargement Parc de visite:', e);
      }
    };
    ensureParcVisite();
  }, [finalShowParcVisite, currentParcVisiteGeoJson]);

  // Charger Régulation si affichage activé et cache manquant
  useEffect(() => {
    const ensureRegulation = async () => {
      if (!finalShowRegulation) return;
      if (currentRegulationGeoJson) return;
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=regulation', method: 'GET' });
        setCurrentRegulationGeoJson(filterFCByUserScope(data));
      } catch (e) {
        console.error('[MapPage] Échec chargement Régulation:', e);
      }
    };
    ensureRegulation();
  }, [finalShowRegulation, currentRegulationGeoJson]);

  // Charger Zones protégées (global) et répartir par type quand l'un des affichages est activé si cache manquant
  useEffect(() => {
    const ensureProtectedZones = async () => {
      const anyDynamicProtOn = Object.values(activeDynamicProtected).some(Boolean);
      const anyProtectedOn = !!(anyDynamicProtOn || showProtectedZones || showForetClassee || showReserve || showParcNational || showAireCommunautaire || showZoneTampon || showAMP || showExploitationForestiere || showEmpietement || showFeuxBrousse || showCarriere || showConcessionMiniere || showAutre);
      if (!anyProtectedOn) return;
      if (currentProtectedZonesGeoJson) return;
      try {
        const data = await apiRequest<GeoJSON.FeatureCollection>({ url: '/api/protected-zones', method: 'GET' });
        const fc = filterFCByUserScope(data);
        setCurrentProtectedZonesGeoJson(fc);
        const norm = (s?: string | null) => String(s || '')
          .toLowerCase()
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, '_')
          .trim();
        const ofType = (t: string): GeoJSON.FeatureCollection => ({
          type: 'FeatureCollection',
          features: (fc.features || []).filter((f: any) => norm(f?.properties?.type) === t)
        } as any);
        setForetClasseeGeoJSON(ofType('foret_classee'));
        setReserveGeoJSON(ofType('reserve'));
        setParcNationalGeoJSON(ofType('parc_national'));
        setAireCommunautaireGeoJSON(ofType('aire_communautaire'));
        setZoneTamponGeoJSON(ofType('zone_tampon'));
        setAMPGeoJSON(ofType('amp'));
        setEmpietementGeoJSON(ofType('empietement'));
        setFeuxBrousseGeoJSON(ofType('feux_brousse'));
        setCarriereGeoJSON(ofType('carriere'));
        setConcessionMiniereGeoJSON(ofType('concession_miniere'));
        setAutreGeoJSON(ofType('autre'));
        setExploitationForestiereGeoJSON(ofType('exploitation_forestiere'));
      } catch (e) {
        console.error('[MapPage] Échec chargement Zones protégées:', e);
      }
    };
    ensureProtectedZones();
  }, [activeDynamicProtected, showProtectedZones, showForetClassee, showReserve, showParcNational, showAireCommunautaire, showZoneTampon, showAMP, showExploitationForestiere, showEmpietement, showFeuxBrousse, showCarriere, showConcessionMiniere, showAutre, currentProtectedZonesGeoJson]);

  useEffect(() => {
    const fetchRegionStatuses = async () => {
      if (isAlerteMapMode || !colorizeRegionsByStatus || regionStatusDataLoaded) return;

      try {
        const data = await apiRequest<RegionStatusData>({ url: '/api/statuses/regions', method: 'GET' });
        setRegionStatuses(data || {});
        setRegionStatusDataLoaded(true);
      } catch (error) {
        console.error("[MapPage] Failed to load region statuses", error);
        setRegionStatuses({});
        setRegionStatusDataLoaded(false);
      }
    };

    fetchRegionStatuses();
  }, [colorizeRegionsByStatus, regionStatusDataLoaded]);

  // Charger les agents pour la carte quand l'affichage est activé
  useEffect(() => {
    const fetchAgents = async () => {
      if (!showAgents) return;
      try {
        const json = await apiRequest<any>({ url: '/api/users/agents?limit=500', method: 'GET' });
        const data = Array.isArray(json) ? json : (json?.data ?? []);
        const arr = Array.isArray(data) ? data : [];
        setAgentsForMap(arr);
        mapCache.set({ agents: data || [] });
      } catch (e) {
        console.error('[MapPage] Échec chargement des agents:', e);
        setAgentsForMap([]);
      }
    };
    fetchAgents();
  }, [showAgents]);

  useEffect(() => {
    const arr = Array.isArray(agentsForMap) ? agentsForMap : [];
    const regional = arr.filter((a: any) => {
      const role = (a?.role || '').toLowerCase();
      const type = (a?.type || a?.agent_type || '').toLowerCase();
      return role === 'agent' && !['secteur', 'sector'].includes(type);
    }).length;
    const sector = arr.filter((a: any) => {
      const role = (a?.role || '').toLowerCase();
      const type = (a?.type || a?.agent_type || '').toLowerCase();
      return (role === 'agent' && ['secteur', 'sector'].includes(type)) || role === 'sub-agent';
    }).length;
    setAgentsCounts({ regional, sector, total: arr.length });
  }, [agentsForMap]);

  // Fonction réutilisable pour charger les alertes (appelée au montage et sur clic bouton)
  const fetchAlerts = async () => {
    try {
      const data = await apiRequest<any[]>({ url: '/api/alerts/map', method: 'GET' });
      const scoped = filterAlertsForMap(Array.isArray(data) ? data : []);
      setAlertsForMap(scoped);
      mapCache.set({ alerts: scoped });
    } catch (e) {
      console.error('[MapPage] Échec chargement des alertes carte:', e);
      setAlertsForMap([]);
    }
  };

  const refreshMapData = async () => {
    try {
      const [regions, departements, eco, zics, amod, parc, reg, prot] = await Promise.all([
        apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, RegionProperties>>({ url: '/api/regions', method: 'GET' }).catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection<GeoJSON.Geometry, DepartementProperties>>({ url: '/api/departements', method: 'GET' }).catch(() => null as any),
        loadEcoZones().catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=zic', method: 'GET' }).catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=amodiee', method: 'GET' }).catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=parc_visite', method: 'GET' }).catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection>({ url: '/api/zones?type=regulation', method: 'GET' }).catch(() => null as any),
        apiRequest<GeoJSON.FeatureCollection>({ url: '/api/protected-zones', method: 'GET' }).catch(() => null as any),
      ]);

      if (regions) { setCurrentRegionsGeoJson(regions); }
      if (departements) { setCurrentDepartementsGeoJson(departements); }
      if (eco) { setCurrentEcoZonesGeoJson(eco); }

      const _zics = zics ? filterFCByUserScope(zics) : null;
      const _amod = amod ? filterFCByUserScope(amod) : null;
      const _parc = parc ? filterFCByUserScope(parc) : null;
      const _reg = reg ? filterFCByUserScope(reg) : null;
      if (_zics) setCurrentZicsGeoJson(_zics);
      if (_amod) setCurrentAmodieesGeoJson(_amod);
      if (_parc) setCurrentParcVisiteGeoJson(_parc);
      if (_reg) setCurrentRegulationGeoJson(_reg);

      if (prot) {
        const fc = filterFCByUserScope(prot);
        setCurrentProtectedZonesGeoJson(fc);
        const norm = (s?: string | null) => String(s || '')
          .toLowerCase()
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, '_')
          .trim();
        const ofType = (t: string): GeoJSON.FeatureCollection => ({
          type: 'FeatureCollection',
          features: (fc.features || []).filter((f: any) => norm(f?.properties?.type) === t)
        } as any);
        setForetClasseeGeoJSON(ofType('foret_classee'));
        setReserveGeoJSON(ofType('reserve'));
        setParcNationalGeoJSON(ofType('parc_national'));
        setAireCommunautaireGeoJSON(ofType('aire_communautaire'));
        setZoneTamponGeoJSON(ofType('zone_tampon'));
        setAMPGeoJSON(ofType('amp'));
        setEmpietementGeoJSON(ofType('empietement'));
        setFeuxBrousseGeoJSON(ofType('feux_brousse'));
        setCarriereGeoJSON(ofType('carriere'));
        setConcessionMiniereGeoJSON(ofType('concession_miniere'));
        setAutreGeoJSON(ofType('autre'));
        setExploitationForestiereGeoJSON(ofType('exploitation_forestiere'));
      }

      await fetchAlerts();

      try {
        const [zonesCountsData, protectedCountsData] = await Promise.all([
          apiRequest<{ zic: number; amodiee: number; parc_visite: number; regulation: number }>({ url: '/api/zones/counts', method: 'GET' }).catch(() => ({ zic: 0, amodiee: 0, parc_visite: 0, regulation: 0 })),
          apiRequest<Record<string, number>>({ url: '/api/protected-zones/counts', method: 'GET' }).catch(() => ({})),
        ]);
        setZonesCounts(zonesCountsData);
        setProtectedZonesCounts(protectedCountsData);
        mapCache.set({ zonesCounts: zonesCountsData, protectedCounts: protectedCountsData });
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }

      if (showAgents) {
        try {
          const json = await apiRequest<any>({ url: '/api/users/agents?limit=500', method: 'GET' });
          const data = Array.isArray(json) ? json : (json?.data ?? []);
          setAgentsForMap(data || []);
          mapCache.set({ agents: data || [] });
        } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
          setAgentsForMap([]);
         }
      }

      mapCache.set({
        regions: regions as any,
        departements: departements as any,
        ecoZones: eco as any,
        zics: _zics as any,
        amodiees: _amod as any,
        parcVisite: _parc as any,
        regulation: _reg as any,
      });
    } catch (e) {
      console.error('[MapPage] Échec refresh map data:', e);
    }
  };

  // Charger les alertes (filtrées par zone pour les superviseurs)
  useEffect(() => {
    if (!user?.id) return;
    fetchAlerts();
    const quick = setTimeout(fetchAlerts, 2000);
    const interval = setInterval(fetchAlerts, 60 * 1000);
    return () => { clearTimeout(quick); clearInterval(interval); };
  }, [user?.id, isSupervisor, userRegion, userDep]);

  useEffect(() => {
    const handler = () => { refreshMapData(); };
    window.addEventListener('refresh-map-data', handler as EventListener);
    return () => { window.removeEventListener('refresh-map-data', handler as EventListener); };
  }, [showAgents, user?.role, userRegion, userDep]);

  // Charger le compteur des déclarations d'abattage (toujours chargé pour afficher le badge)
  useEffect(() => {
    const loadCount = async () => {
      try {
        const activeDomain =
          typeof window !== 'undefined' ? (localStorage.getItem('domain') || '').trim().toUpperCase() : '';
        if (
          !user ||
          user?.role === 'hunter' ||
          user?.role === 'hunting-guide' ||
          activeDomain === 'ALERTE'
        ) {
          setHuntingReportsCount(0);
          return;
        }
        const qs: string[] = [];
        const role = (user?.role || '').toLowerCase();
        const isNationalPilotage = String((user as any)?.territorialScope || '').toLowerCase() === 'national';
        const isAdmin = role.includes('admin') || isUserSuperAdmin(user) || isNationalPilotage;

        // Détection correcte des agents régionaux et secteur
        const isAgentGeneric = role === 'agent';
        const isSubAgent = role === 'sub-agent';
        const isRegional = role.includes('regional') || (isAgentGeneric && !(user as any)?.departement);
        const isSector = role.includes('sector') || role.includes('secteur') || isSubAgent || (isAgentGeneric && !isRegional && !isAdmin);
        if (isAdmin) {
          qs.push('scope=all');
        }
        // Pour agents secteur et régionaux: le backend utilise maintenant les coordonnées GPS
        // Pas besoin d'envoyer region/departement en paramètre
        qs.push('limit=1000');
        const url = '/api/hunting-reports' + (qs.length ? `?${qs.join('&')}` : '');
        const items = await apiRequest<any[]>({ url, method: 'GET' });
        const arr = Array.isArray(items) ? items : (items as any)?.data || [];

        // Charger les activités validées
        const activitiesUrl = '/api/hunting-activities' + (isAdmin ? '?scope=all&limit=1000' : '?limit=1000');
        const activitiesItems = await apiRequest<any[]>({ url: activitiesUrl, method: 'GET' });
        const activitiesArr = Array.isArray(activitiesItems) ? activitiesItems : (activitiesItems as any)?.data || [];

        // Filtrer par coordonnées GPS valides
        // Note: Le backend filtre déjà par région/département via PostGIS, pas besoin de refiltrer ici
        const validReports = arr.filter((r: any) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)));
        const validActivities = activitiesArr.filter((a: any) => Number.isFinite(Number(a.lat)) && Number.isFinite(Number(a.lon)));

        const totalCount = validReports.length + validActivities.length;
        setHuntingReportsCount(totalCount);
        console.log('[MapPage] Compteur abattages chargé:', {
          role,
          isRegional,
          isSector,
          userRegion: (user as any)?.region,
          userDepartement: (user as any)?.departement,
          reportsCount: validReports.length,
          activitiesCount: validActivities.length,
          totalCount,
          sampleRegions: validActivities.slice(0, 3).map((a: any) => ({ region: a.region, departement: a.departement }))
        });
      } catch (e) {
        console.error('[MapPage] Échec chargement compteur abattages:', e);
        setHuntingReportsCount(0);
      }
    };
    loadCount();
    // Rafraîchir le compteur toutes les 2 minutes
    const interval = setInterval(loadCount, 120 * 1000);
    return () => clearInterval(interval);
  }, [user?.role, (user as any)?.region, (user as any)?.departement, (user as any)?.territorialScope]); // Recharger si le rôle ou la zone change

  // Suppression de l'activation automatique des alertes au montage (demande utilisateur)

  // Appliquer les paramètres par défaut pour chasseurs et guides
  useEffect(() => {
    const isRestricted = user?.role === 'hunter' || user?.role === 'hunting-guide';
    if (isRestricted) {
      // Couches actives par défaut
      setShowRegions(true);
      setColorizeRegionsByStatus(true);
      setShowZics(true);
      setShowAmodiees(true);

      // Couches inactives/masquées
      setShowDepartements(false);
      setShowEcoZones(false);
      setShowAgents(false);
      setShowProtectedZones(false);
      // Les alertes restent activées par défaut même pour chasseurs/guides
      // setShowAlerts(false); // Commenté pour garder les alertes visibles
    }
  }, [user?.role]);

  // Garde-fou: empêcher l'activation de certaines couches pour chasseur/guide
  useEffect(() => {
    const isRestricted = user?.role === 'hunter' || user?.role === 'hunting-guide';
    if (!isRestricted) return;
    let changed = false;
    if (showDepartements) { setShowDepartements(false); changed = true; }
    if (showEcoZones) { setShowEcoZones(false); changed = true; }
    if (showAgents) { setShowAgents(false); changed = true; }
    if (showProtectedZones) { setShowProtectedZones(false); changed = true; }
    // no-op for changed flag; state setters suffice
  }, [user?.role, showDepartements, showEcoZones, showAgents, showProtectedZones]);

  // Garde-fou: ZICs et Amodiées doivent rester activées pour chasseur/guide
  useEffect(() => {
    const isRestricted = user?.role === 'hunter' || user?.role === 'hunting-guide';
    if (!isRestricted) return;
    if (!showZics) setShowZics(true);
    if (!showAmodiees) setShowAmodiees(true);
  }, [user?.role, showZics, showAmodiees]);

  // Désactiver automatiquement la coloration Statuts si aucune couche n'est active
  useEffect(() => {
    if (!showRegions && !showDepartements && colorizeRegionsByStatus) {
      setColorizeRegionsByStatus(false);
    }
  }, [showRegions, showDepartements, colorizeRegionsByStatus]);

  const getDefaultFeatureStyle = (feature?: GeoJSON.Feature<GeoJSON.Geometry, GeoJSONProperties>): L.PathOptions => {
    const defaultFillColor = '#D3D3D3';
    const unknownStatusColor = '#808080';
    const borderColor = '#047857';

    if (colorizeRegionsByStatus) {
      if (feature?.properties?.nom && regionStatuses[feature.properties.nom]) {
        const regionInfo = regionStatuses[feature.properties.nom];
        return {
          fillColor: regionInfo.color,
          weight: 2,
          opacity: 1,
          color: borderColor,
          fillOpacity: 0.75
        };
      } else {
        return {
          fillColor: unknownStatusColor,
          weight: 2,
          opacity: 1,
          color: borderColor,
          fillOpacity: 0.65
        };
      }
    }

    return {
      fillColor: defaultFillColor,
      weight: 1,
      opacity: 1,
      color: borderColor,
      fillOpacity: 0.5
    };
  };












  // Autorisation d'affichage du bouton Abattage :
  // Visible pour admin, superadmin, agents secteur/sub-agent (circonscription), agents régionaux (région) et cadres pilotage territorial.
  // Masqué uniquement pour chasseurs, guides et rôles Alerte purs hors périmètre Chasse.
  const canViewAbattage = useMemo(() => {
    if (!user) return false;
    const roleLower = String(user.role || '').toLowerCase();
    if (roleLower === 'hunter' || roleLower === 'hunting-guide') return false;
    const isChasseStaffRole =
      isUserSuperAdmin(user) ||
      roleLower.includes('admin') ||
      roleLower.includes('agent') ||
      roleLower.includes('sub-agent') ||
      roleLower.includes('sector') ||
      roleLower.includes('secteur') ||
      roleLower.includes('regional');
    const hasTerritorialPilotage = Boolean((user as any)?.territorialScope);
    const currentDomain = String((user as any)?.currentDomain || '').toUpperCase();
    const activeDomain =
      typeof window !== 'undefined' ? (localStorage.getItem('domain') || '').trim().toUpperCase() : '';
    if (activeDomain === 'ALERTE') return false;
    const isChasseDomain = currentDomain === 'CHASSE' || activeDomain === 'CHASSE';
    const isPureAlerteRole =
      !hasTerritorialPilotage &&
      !isChasseDomain &&
      activeDomain === 'ALERTE';
    return !isPureAlerteRole;
  }, [user]);

  // Charger le nombre d'abattages en tâche de fond pour afficher le badge même sans clic
  useEffect(() => {
    const loadCount = async () => {
      try {
        if (!canViewAbattage) {
          setHuntingReportsCount(0);
          return;
        }
        const qs: string[] = [];
        const role = (user?.role || '').toLowerCase();
        const isNationalPilotage = String((user as any)?.territorialScope || '').toLowerCase() === 'national';
        const isAdmin = role.includes('admin') || isUserSuperAdmin(user) || isNationalPilotage;
        const hasDept = Boolean((user as any)?.departement || (user as any)?.zone);
        const isRegional = role.includes('regional') || (role === 'agent' && !hasDept);
        const isAgentGeneric = role.includes('agent');
        const isSector = role.includes('sector') || role.includes('secteur') || role.includes('sub-agent') || (isAgentGeneric && hasDept);
        if (isAdmin) {
          qs.push('scope=all');
        }
        qs.push('limit=1000');

        // Charger les déclarations en attente (declaration_especes)
        const url = '/api/hunting-reports' + (qs.length ? `?${qs.join('&')}` : '');
        const items = await apiRequest<any[]>({ url, method: 'GET' });
        const arr = Array.isArray(items) ? items : (items as any)?.data || [];

        // Charger aussi les activités validées (hunting_activities)
        const activitiesUrl = '/api/hunting-activities' + (isAdmin ? '?scope=all&limit=1000' : '?limit=1000');
        const activitiesItems = await apiRequest<any[]>({ url: activitiesUrl, method: 'GET' });
        const activitiesArr = Array.isArray(activitiesItems) ? activitiesItems : (activitiesItems as any)?.data || [];

        // Mapper les déclarations en attente
        const mappedReports = arr.map((r: any) => ({
          lat: Number(r.lat),
          lon: Number(r.lon),
          species: r.speciesName ?? r.nom_espece ?? null,
          scientificName: r.scientificName ?? r.nom_scientifique ?? null,
          quantity: r.quantity ?? null,
          date: r.date ?? null,
          location: r.location ?? null,
          photoUrl: r.id ? resolveApiUrl(`/api/hunting-reports/${r.id}/photo${localStorage.getItem('token') ? '?token=' + localStorage.getItem('token') : ''}`) : null,
          region: r.region ?? null,
          departement: r.departement ?? null,
          commune: r.commune ?? null,
          permitNumber: r.permitNumber ?? r.permit_number ?? null,
          source: 'declaration'
        }));

        // Mapper les activités validées
        const mappedActivities = activitiesArr.map((a: any) => ({
          lat: Number(a.lat),
          lon: Number(a.lon),
          species: a.speciesName ?? a.species_name ?? null,
          scientificName: a.scientificName ?? a.scientific_name ?? null,
          quantity: a.quantity ?? null,
          date: a.huntingDate ?? a.hunting_date ?? a.createdAt ?? a.created_at ?? null,
          location: a.location ?? null,
          photoUrl: a.id ? resolveApiUrl(`/api/hunting-activities/${a.id}/photo${localStorage.getItem('token') ? '?token=' + localStorage.getItem('token') : ''}`) : null,
          region: a.region ?? null,
          departement: a.departement ?? null,
          commune: a.commune ?? null,
          permitNumber: a.permitNumber ?? a.permit_number ?? null,
          source: 'activity'
        }));

        // Combiner et filtrer par coordonnées GPS valides
        // Note: Le backend filtre déjà par région/département via PostGIS, pas besoin de refiltrer ici
        const mapped = [...mappedReports, ...mappedActivities].filter((it: any) => Number.isFinite(it.lat) && Number.isFinite(it.lon));

        console.log('[MapPage] Abattage fetch:', {
          reportsUrl: url,
          activitiesUrl,
          role,
          isRegional,
          isSector,
          userRegion: (user as any)?.region,
          userDepartement: (user as any)?.departement,
          reportsCount: mappedReports.length,
          activitiesCount: mappedActivities.length,
          totalCount: mapped.length,
          sample: mapped.slice(0, 3).map((m: any) => ({
            species: m.species,
            region: m.region,
            departement: m.departement,
            lat: m.lat,
            lon: m.lon
          }))
        });
        setHuntingReportsCount(mapped.length);
      } catch (e) {
        console.warn('[MapPage] Échec chargement count abattages:', e);
        setHuntingReportsCount(0);
      }
    };
    // Charger au montage et lorsque la zone/role change
    loadCount();
  }, [canViewAbattage, user?.role, (user as any)?.region, (user as any)?.departement, (user as any)?.zone, (user as any)?.territorialScope]);

  // Observer la taille exacte du conteneur carte pour le placement anti-superposition intelligent
  useEffect(() => {
    const el = mapContentRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMapBoxSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    syncSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', syncSize);
    return () => window.removeEventListener('resize', syncSize);
  }, []);

  // Réinitialiser le détail déplié et le survol lorsqu'on change de région ou ferme la carte Infractions
  useEffect(() => {
    setInfractionsDetailOpen(false);
    setInfractionsHoverIdx(null);
    if (!infractionsPanel) {
      setInfractionsDragPos(null);
    }
  }, [infractionsPanel?.region, Boolean(infractionsPanel)]);

  const [bottomRightOffsetPx, setBottomRightOffsetPx] = useState<number>(10);
  const bottomRightRafRef = useRef<number | null>(null);

  const syncBottomRightOffset = useCallback(() => {
    const mapEl = mapContentRef.current;
    const tbEl = toolbarRef.current;
    if (!mapEl || !tbEl) {
      setBottomRightOffsetPx((prev) => (prev === 10 ? prev : 10));
      return;
    }
    const mapRect = mapEl.getBoundingClientRect();
    const tbRect = tbEl.getBoundingClientRect();
    if (mapRect.width <= 0 || mapRect.height <= 0 || tbRect.width <= 0) {
      return;
    }

    // Bande basse occupée par la barre unifiée (GPS + SCoDi + échelle + attribution) + respiration
    const bottomBandTop = mapRect.bottom - 72;
    let occupiedLeft = mapRect.right;

    if (tbRect.bottom >= bottomBandTop) {
      occupiedLeft = Math.min(occupiedLeft, tbRect.left);
      // Dès le début de l'ouverture, anticiper la largeur finale dépliée (180px + marge droite 12px)
      if (!controlsCollapsed) {
        occupiedLeft = Math.min(occupiedLeft, mapRect.right - 192);
      }
    }

    const flyouts = tbEl.querySelectorAll<HTMLElement>(
      '.basemap-flyout-panel, .protected-zones-subpanel, .alerts-flyout-panel, [style*="right: 100%"]'
    );
    flyouts.forEach((fly) => {
      const r = fly.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom >= bottomBandTop) {
        occupiedLeft = Math.min(occupiedLeft, r.left);
      }
    });

    if (occupiedLeft < mapRect.right) {
      const rawOffset = Math.ceil(mapRect.right - occupiedLeft) + 12;
      const minBarSpace = mapRect.width < 640 ? 156 : 240;
      const maxAllowedOffset = Math.max(10, Math.floor(mapRect.width - minBarSpace));
      const clamped = Math.max(10, Math.min(rawOffset, maxAllowedOffset));
      setBottomRightOffsetPx((prev) => (prev === clamped ? prev : clamped));
    } else {
      setBottomRightOffsetPx((prev) => (prev === 10 ? prev : 10));
    }
  }, [controlsCollapsed]);

  const scheduleBottomRightSync = useCallback(() => {
    if (bottomRightRafRef.current !== null) {
      window.cancelAnimationFrame(bottomRightRafRef.current);
    }
    bottomRightRafRef.current = window.requestAnimationFrame(() => {
      bottomRightRafRef.current = null;
      syncBottomRightOffset();
    });
  }, [syncBottomRightOffset]);
  scheduleBottomRightSyncRef.current = scheduleBottomRightSync;

  useEffect(() => {
    scheduleBottomRightSync();
    const t = window.setTimeout(syncBottomRightOffset, 230);
    return () => {
      window.clearTimeout(t);
    };
  }, [
    controlsCollapsed,
    toolbarPos,
    alertsOptionsExpanded,
    regionsExpanded,
    departementsExpanded,
    protectedZonesExpanded,
    basemapExpanded,
    mapBoxSize.width,
    mapBoxSize.height,
    scheduleBottomRightSync,
    syncBottomRightOffset,
  ]);

  useEffect(() => {
    const mapEl = mapContentRef.current;
    const tbEl = toolbarRef.current;
    if (typeof ResizeObserver === 'undefined' || (!mapEl && !tbEl)) return;
    const ro = new ResizeObserver(() => scheduleBottomRightSync());
    if (mapEl) ro.observe(mapEl);
    if (tbEl) ro.observe(tbEl);
    return () => {
      ro.disconnect();
      if (bottomRightRafRef.current !== null) {
        window.cancelAnimationFrame(bottomRightRafRef.current);
        bottomRightRafRef.current = null;
      }
    };
  }, [scheduleBottomRightSync]);

  const rightControlsReservePx = controlsCollapsed
    ? (alertsOptionsExpanded || regionsExpanded || departementsExpanded || protectedZonesExpanded || basemapExpanded ? 296 : 76)
    : (alertsOptionsExpanded || regionsExpanded || departementsExpanded || protectedZonesExpanded || basemapExpanded ? 430 : 216);

  // Placement intelligent anti-superposition de la carte Infractions (évite Atelier SIG, Panneau de contrôle, barre basse et Alertes)
  const infractionsCardRect = useMemo(() => {
    if (!infractionsPanel) return null;
    const containerW = Math.max(320, mapBoxSize.width);
    const containerH = Math.max(360, mapBoxSize.height);
    const isSmallScreen = containerW < 768;
    const rightSafe = isSmallScreen ? 12 : Math.max(76, rightControlsReservePx);
    const bottomSafe = isSmallScreen ? 80 : 16;
    const cardW = Math.min(356, Math.max(264, containerW - rightSafe - 24));
    const codeRows = Math.min(8, infractionsPanel.byCodeInfractions.length || 1);
    const estBaseH = 216 + Math.max(0, codeRows - 3) * 22;
    const cardH = Math.min(containerH - bottomSafe - 24, infractionsDetailOpen ? estBaseH + 86 : estBaseH);
    const maxLeft = Math.max(12, containerW - rightSafe - cardW - 12);
    const maxTop = Math.max(12, containerH - cardH - bottomSafe);

    if (infractionsDragPos) {
      return {
        left: Math.min(maxLeft, Math.max(12, infractionsDragPos.left)),
        top: Math.min(maxTop, Math.max(12, infractionsDragPos.top)),
        width: cardW,
        height: cardH,
      };
    }

    type RectBox = { left: number; top: number; width: number; height: number };
    const obstacles: RectBox[] = [];
    if (sigAvoidRect && sigAvoidRect.width > 0 && sigAvoidRect.height > 0) {
      obstacles.push(sigAvoidRect);
    }
    if (showAlerts && !isSmallScreen) {
      obstacles.push({
        left: 48,
        top: 16,
        width: 225,
        height: 190,
      });
    }

    const hitsAny = (cLeft: number, cTop: number) =>
      obstacles.some(
        (ob) =>
          cLeft < ob.left + ob.width + 10 &&
          cLeft + cardW > ob.left - 10 &&
          cTop < ob.top + ob.height + 10 &&
          cTop + cardH > ob.top - 10
      );

    const candidates: Array<{ left: number; top: number }> = [
      { left: 16, top: maxTop },
      ...(sigAvoidRect && sigAvoidRect.width > 0
        ? [
            { left: sigAvoidRect.left + sigAvoidRect.width + 12, top: maxTop },
            { left: sigAvoidRect.left + sigAvoidRect.width + 12, top: 16 },
            { left: sigAvoidRect.left + sigAvoidRect.width + 12, top: Math.max(16, containerH - cardH - 68) },
          ]
        : []),
      { left: maxLeft, top: maxTop },
      { left: maxLeft, top: 16 },
      { left: 16, top: Math.max(16, containerH - cardH - 68) },
      { left: 16, top: 16 },
    ];

    const chosen = candidates.find(
      (c) => c.left >= 12 && c.left <= maxLeft && c.top >= 12 && c.top <= maxTop && !hitsAny(c.left, c.top)
    );
    if (chosen) {
      return { left: Math.round(chosen.left), top: Math.round(chosen.top), width: cardW, height: cardH };
    }

    // Repli garanti hors panneau de contrôle droit et hors Atelier SIG si possible
    const fallbackLeft =
      sigAvoidRect && sigAvoidRect.width > 0 && sigAvoidRect.left + sigAvoidRect.width + 12 <= maxLeft
        ? sigAvoidRect.left + sigAvoidRect.width + 12
        : Math.min(maxLeft, 16);
    return { left: Math.round(fallbackLeft), top: Math.round(maxTop), width: cardW, height: cardH };
  }, [
    infractionsPanel,
    infractionsDetailOpen,
    infractionsDragPos,
    mapBoxSize.width,
    mapBoxSize.height,
    rightControlsReservePx,
    sigAvoidRect,
    canUseSigWorkbench,
    showAlerts,
  ]);

  const handleInfractionsDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const cardEl = infractionsCardWrapRef.current;
    if (!infractionsCardRect || !cardEl) return;
    e.preventDefault();
    const origLeft = infractionsCardRect.left;
    const origTop = infractionsCardRect.top;
    const rightSafe = mapBoxSize.width < 768 ? 12 : Math.max(76, rightControlsReservePx);
    const maxL = Math.max(12, mapBoxSize.width - rightSafe - infractionsCardRect.width - 12);
    const maxT = Math.max(12, mapBoxSize.height - infractionsCardRect.height - (mapBoxSize.width < 768 ? 80 : 16));
    let finalLeft = origLeft;
    let finalTop = origTop;
    let moved = false;

    infractionsDragStateRef.current = { startX: e.clientX, startY: e.clientY, origLeft, origTop };
    cardEl.style.transition = 'none';
    cardEl.style.willChange = 'transform';

    const onMove = (ev: PointerEvent) => {
      const st = infractionsDragStateRef.current;
      if (!st) return;
      finalLeft = Math.round(Math.min(maxL, Math.max(12, st.origLeft + (ev.clientX - st.startX))));
      finalTop = Math.round(Math.min(maxT, Math.max(12, st.origTop + (ev.clientY - st.startY))));
      moved = true;
      cardEl.style.transform = `translate3d(${finalLeft - origLeft}px, ${finalTop - origTop}px, 0)`;
    };
    const onUp = () => {
      infractionsDragStateRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cardEl.style.transform = '';
      cardEl.style.willChange = '';
      if (moved) {
        cardEl.style.left = `${finalLeft}px`;
        cardEl.style.top = `${finalTop}px`;
        setInfractionsDragPos({ left: finalLeft, top: finalTop });
      }
      window.requestAnimationFrame(() => {
        if (cardEl) cardEl.style.transition = '';
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div className="map-page-container">
      <div
        className="map-content"
        ref={mapContentRef}
        style={{ ['--map-bottom-right-offset' as string]: `${bottomRightOffsetPx}px` }}
      >
        {initialLoading && (
          <div className="map-initial-loader-overlay">
            <div className="map-initial-loader">
              <div className="map-progress">
                <div className="map-progress-bar" style={{ width: `${Math.max(5, Math.min(100, loadProgress))}%` }} />
              </div>
              <div className="map-progress-text">Chargement de la carte… {Math.max(5, Math.min(100, loadProgress))}%</div>
            </div>
          </div>
        )}
        <div
          ref={toolbarRef}
          className={`map-controls-container ${controlsCollapsed ? 'collapsed' : ''}`}
          onPointerDown={onToolbarPointerDown}
          onPointerMove={onToolbarPointerMove}
          onPointerUp={onToolbarPointerUp}
          onPointerCancel={onToolbarPointerUp}
          style={{
            position: 'fixed',
            right: 12,
            left: 'auto',
            top: toolbarPos ? `${toolbarPos.y}px` : 'calc(var(--fixed-top, 52px) + 2px)',
            zIndex: 1000,
          }}
        >
          {/* Poignée de déplacement */}
          <div
            className="toolbar-drag-handle"
            style={{
              cursor: 'grab',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '4px 0',
              borderBottom: '1px solid rgba(0,0,0,0.08)',
              marginBottom: 2,
              touchAction: 'none',
            }}
            title="Glisser pour déplacer"
          >
            <span style={{ fontSize: 10, color: '#999', letterSpacing: 2 }}>⠿⠿⠿</span>
          </div>
          {/* Bouton réduire/agrandir */}
          <button
            type="button"
            className={`map-controls-toggle ${controlsCollapsed ? 'is-collapsed' : ''}`}
            onClick={() => {
              const nextCollapsed = !controlsCollapsed;
              setControlsCollapsed(nextCollapsed);
              if (nextCollapsed) {
                setAlertsOptionsExpanded(false);
                setRegionsExpanded(false);
                setDepartementsExpanded(false);
                setProtectedZonesExpanded(false);
              }
            }}
            aria-expanded={!controlsCollapsed}
            aria-label={controlsCollapsed ? 'Déployer le panneau des couches' : 'Replier le panneau des couches'}
            title={controlsCollapsed ? 'Déployer le panneau' : 'Replier le panneau'}
          >
            <svg
              className="map-controls-toggle-chevron"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
          <div className="map-controls-list">
          {/* Alertes en premier (désormais visible pour tous les rôles) */}
          {getSysItem('alerts').visible && (
            <div style={{ width: '100%', position: 'relative', display: 'flex', flexDirection: 'column', gap: '4px', order: getSysItem('alerts').sortOrder }}>
              <button
                className={`map-control-button alertes ${showAlerts ? 'active' : ''}`}
                onClick={async () => {
                  if (!showAlerts) {
                    await fetchAlerts();
                    setShowAlerts(true);
                    setAlertsOptionsExpanded(true);
                    setRegionsExpanded(false);
                    setDepartementsExpanded(false);
                    setProtectedZonesExpanded(false);
                    setBasemapExpanded(false);
                  } else {
                    setShowAlerts(false);
                    setAlertsOptionsExpanded(false);
                  }
                }}
                aria-expanded={alertsOptionsExpanded}
                title={
                  isSupervisor
                    ? `${getSysItem('alerts').label}${criticalAlertsCount > 0 ? ` (${criticalAlertsCount})` : ''} - zone administrative`
                    : `${getSysItem('alerts').label}${criticalAlertsCount > 0 ? ` (${criticalAlertsCount})` : ''}`
                }
              >
                {/* Icône sirène (ou personnalisée) avec badge rouge pour les alertes quotidiennes */}
                <span className="map-icon-slot" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginRight: controlsCollapsed ? 0 : 6 }}>
                  {getSysItem('alerts').iconType === 'builtin' && getSysItem('alerts').iconValue === 'warning' ? (
                    <svg className="siren-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                      <defs>
                        <linearGradient id="sirenGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#fecaca"/>
                          <stop offset="100%" stopColor="#ef4444"/>
                        </linearGradient>
                        <filter id="sirenShadow" x="-20%" y="-20%" width="140%" height="140%">
                          <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="rgba(0,0,0,0.35)"/>
                        </filter>
                      </defs>
                      <g filter="url(#sirenShadow)">
                        <path d="M6 12a6 6 0 1 1 12 0v2H6v-2z" fill="url(#sirenGrad)" stroke="#991b1b" strokeWidth="1"/>
                        <rect x="5" y="14" width="14" height="3.5" rx="1.2" fill="#f3f4f6" stroke="#9ca3af" strokeWidth="1"/>
                        <circle cx="12" cy="9" r="2.4" fill="#fee2e2"/>
                      </g>
                      <g stroke="#ef4444" strokeWidth="1.4" strokeLinecap="round">
                        <path d="M3.5 8.5 L6 10"/>
                        <path d="M20.5 8.5 L18 10"/>
                      </g>
                    </svg>
                  ) : (
                    <MapMenuIcon
                      iconType={getSysItem('alerts').iconType}
                      iconValue={getSysItem('alerts').iconValue}
                      color={getSysItem('alerts').color}
                      size={18}
                      fallbackIcon="warning"
                    />
                  )}
                  {criticalAlertsCount > 0 && (
                    <span
                      className="map-count-pill"
                      style={{
                        position: 'absolute',
                        top: -6,
                        right: -10,
                        width: 20,
                        height: 20,
                        background: '#dc2626',
                        color: 'white',
                        borderRadius: '50%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        fontWeight: 'bold',
                        lineHeight: '20px',
                        boxShadow: '0 2px 4px rgba(220,38,38,0.4)'
                      }}
                      title={`${criticalAlertsCount} alerte(s) critique(s)`}
                    >{criticalAlertsCount}</span>
                  )}
                </span>
                <span className="alertes-label" style={{ display: 'flex', alignItems: 'center', gap: '6px', width: '100%' }}>
                  <span>{getSysItem('alerts').label}</span>
                  {totalCriticalAlertsCount > 0 && (
                    <span style={{
                      marginLeft: 'auto',
                      background: '#64748b',
                      color: 'white',
                      borderRadius: '10px',
                      padding: '1px 6px',
                      fontSize: '10px',
                      fontWeight: 600,
                      lineHeight: '1.2'
                    }}
                    title={`${totalCriticalAlertsCount} alertes critiques au total`}
                    >
                      {totalCriticalAlertsCount}
                    </span>
                  )}
                  {!controlsCollapsed && showAlerts && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFlyout('alerts');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleFlyout('alerts');
                        }
                      }}
                      title={alertsOptionsExpanded ? 'Masquer les options Alertes' : 'Afficher les options Alertes'}
                      style={{
                        marginLeft: totalCriticalAlertsCount > 0 ? '4px' : 'auto',
                        fontSize: '14px',
                        lineHeight: 1,
                        padding: '2px 3px',
                        borderRadius: '4px',
                      }}
                    >
                      {alertsOptionsExpanded ? '◀' : '◁'}
                    </span>
                  )}
                </span>
              </button>
              {showAlerts && alertsOptionsExpanded && (
                <div
                  className="alerts-flyout-panel"
                  style={{
                    position: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'relative' : 'absolute',
                    right: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : '100%',
                    top: 0,
                    marginRight: (typeof window !== 'undefined' && window.innerWidth < 768) ? 0 : '8px',
                    marginTop: (typeof window !== 'undefined' && window.innerWidth < 768) ? '4px' : 0,
                    width: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '228px',
                    padding: '10px 12px',
                    backgroundColor: '#ffffff',
                    borderRadius: '10px',
                    border: '1px solid rgba(203,213,225,0.85)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '9px',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.18)',
                    zIndex: 1012,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                      Options Alertes
                    </span>
                    <button
                      type="button"
                      onClick={() => setAlertsOptionsExpanded(false)}
                      title="Fermer les options"
                      aria-label="Fermer les options Alertes"
                      style={{ border: 'none', background: 'transparent', color: '#64748b', cursor: 'pointer', fontSize: '14px', lineHeight: 1, padding: '0 2px' }}
                    >
                      ×
                    </button>
                  </div>
                  {/* Option A: Quick Toggle for hiding inactive (grayed-out) alerts */}
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', cursor: 'pointer', fontWeight: 600, color: '#334155', userSelect: 'none' }}>
                    <input
                      type="checkbox"
                      checked={onlyActiveAlerts}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setOnlyActiveAlerts(checked);
                        if (checked) {
                          setAlertPeriodFilter('24h');
                        } else if (alertPeriodFilter === '24h') {
                          setAlertPeriodFilter('all');
                        }
                      }}
                      style={{ cursor: 'pointer', accentColor: '#007bff' }}
                    />
                    {"Masquer les désactivées (" + (totalCriticalAlertsCount - criticalAlertsCount) + ")"}
                  </label>

                  {/* Option B: Period Selector */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.3px' }}>Période</span>
                    <select
                      value={alertPeriodFilter}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAlertPeriodFilter(val);
                        if (val === '24h') {
                          setOnlyActiveAlerts(true);
                        } else {
                          setOnlyActiveAlerts(false);
                        }
                      }}
                      style={{
                        fontSize: '11px',
                        padding: '4px 6px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: 'white',
                        color: '#1e293b',
                        cursor: 'pointer',
                        outline: 'none',
                        fontWeight: 500,
                        width: '100%'
                      }}
                    >
                      <option value="24h">Dernières 24h (Actives) ({criticalAlertsCount})</option>
                      <option value="3d">Derniers 3 jours ({threeDaysAlertsCount})</option>
                      <option value="1w">Dernière semaine ({oneWeekAlertsCount})</option>
                      <option value="all">Tout l'historique ({totalCriticalAlertsCount})</option>
                    </select>
                  </div>

                  {/* Option B sub-dropdown: Month/Year classification if "all" is selected */}
                  {alertPeriodFilter === 'all' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.3px' }}>Mois et Année</span>
                      <select
                        value={selectedMonthYear}
                        onChange={(e) => setSelectedMonthYear(e.target.value)}
                        style={{
                          fontSize: '11px',
                          padding: '4px 6px',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          backgroundColor: 'white',
                          color: '#1e293b',
                          cursor: 'pointer',
                          outline: 'none',
                          fontWeight: 500,
                          width: '100%'
                        }}
                      >
                        <option value="all">Tous les mois ({alertsForMap.length})</option>
                        <option value={currentMonthYear.value}>{currentMonthYear.label}</option>
                        <option value={previousMonthYear.value}>{previousMonthYear.label}</option>
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {/* Infractions: badge total + bascule d'étiquettes par région */}
          {getSysItem('infractions').visible && (
          <span ref={infractionsButtonRef as any} style={{ display: 'block', width: '100%', order: getMenuOrder('infractions', 2) }}>
          <button
            className={`map-control-button ${showInfractions ? 'active' : ''}`}
            onClick={async () => {
              if (!showInfractions && infractionsForMap.length === 0) {
                await fetchInfractionsForMap();
              }
              const next = !showInfractions;
              setShowInfractions(next);
              if (!next) setInfractionsPanel(null);
            }}
            title={(() => {
              const total = Object.values(infractionsCountsByRegion).reduce((a, b) => a + (b || 0), 0);
              return `${getSysItem('infractions').label}${total > 0 ? ` (${total})` : ''}`;
            })()}
          >
            <MapMenuIcon
              iconType={getSysItem('infractions').iconType}
              iconValue={getSysItem('infractions').iconValue}
              color={getSysItem('infractions').color || '#d97706'}
              size={17}
              fallbackIcon="warning"
            />
            <span>{getSysItem('infractions').label}</span>
            {(() => {
              const total = Object.values(infractionsCountsByRegion).reduce((a, b) => a + (b || 0), 0);
              if (!total) return null;
              return (
                <span
                  className="protected-badge"
                  style={{
                    marginLeft: 'auto',
                    background: '#d97706',
                    color: '#ffffff',
                    fontWeight: 700,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    // toggle panel from total badge
                    if (infractionsPanel) { setInfractionsPanel(null); return; }
                    // choose user's region if present with >0, else region with max count
                    const pick = () => {
                      const hasUserRegion = userRegion && infractionsCountsByRegion[userRegion] > 0;
                      if (hasUserRegion) return getOriginalRegionName(userRegion);
                      let bestKey: string | null = null; let bestVal = -1;
                      for (const [k, v] of Object.entries(infractionsCountsByRegion)) {
                        if ((v || 0) > bestVal) { bestVal = v || 0; bestKey = k; }
                      }
                      if (bestKey) return getOriginalRegionName(bestKey);
                      return '';
                    };
                    const region = pick();
                    if (region) handleInfractionsRegionClick(region);
                  }}
                  aria-label="Total des infractions"
                >{total}</span>
              );
            })()}
          </button>
          </span>
          )}
          {/* Puis les autres boutons */}
          {/* Bouton Régions: masqué pour chasseur/guide et domaine ALERTE */}
          {!isAlerteMapMode && getSysItem('regions').visible && !(user?.role === 'hunter' || user?.role === 'hunting-guide') && (
            <div style={{ width: '100%', position: 'relative', order: getMenuOrder('regions', 3) }}>
              <button
                className={`map-control-button ${showRegions ? 'active' : ''}`}
                onClick={() => setShowRegions(!showRegions)}
                title={`Afficher/Masquer ${getSysItem('regions').label}`}
                style={{ display: 'flex', alignItems: 'center', justifyContent: controlsCollapsed ? 'center' : 'space-between', gap: controlsCollapsed ? 0 : '8px' }}
                aria-expanded={regionsExpanded}
              >
                <span className="map-icon-slot" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {getSysItem('regions').iconType === 'builtin' && getSysItem('regions').iconValue === 'map' ? (
                    <img src="/icone_Senegal.ico" alt="Sénégal" style={{ width: 26, height: 26, flexShrink: 0, mixBlendMode: 'multiply', margin: '-4px -2px' }} />
                  ) : (
                    <MapMenuIcon
                      iconType={getSysItem('regions').iconType}
                      iconValue={getSysItem('regions').iconValue}
                      color={getSysItem('regions').color}
                      size={17}
                      fallbackIcon="map"
                    />
                  )}
                  <span>{getSysItem('regions').label}</span>
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  style={{ marginLeft: 'auto', paddingLeft: 8, fontSize: 14, cursor: 'pointer', userSelect: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFlyout('regions');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleFlyout('regions');
                    }
                  }}
                  aria-label="Afficher les sous-couches"
                >
                  {regionsExpanded ? '◀' : '◁'}
                </span>
              </button>
              {regionsExpanded && (
                <div
                  style={{
                    position: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'relative' : 'absolute',
                    right: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : '100%',
                    left: 'auto',
                    top: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : 0,
                    marginRight: (typeof window !== 'undefined' && window.innerWidth < 768) ? 0 : '8px',
                    marginTop: (typeof window !== 'undefined' && window.innerWidth < 768) ? '4px' : 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    backgroundColor: (typeof window !== 'undefined' && window.innerWidth < 768) ? '#f9fafb' : 'white',
                    padding: '8px',
                    borderRadius: '8px',
                    boxShadow: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'none' : '0 2px 8px rgba(0,0,0,0.15)',
                    border: (typeof window !== 'undefined' && window.innerWidth < 768) ? '1px solid #e5e7eb' : 'none',
                    zIndex: 1000,
                    minWidth: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '200px'
                  }}
                >
                  {getSysItem('eco_zones').visible && (
                    <button
                      className={`map-control-button ${showEcoZones ? 'active' : ''}`}
                      onClick={() => setShowEcoZones(!showEcoZones)}
                      style={{ fontSize: '13px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '6px', minWidth: 'auto', justifyContent: 'space-between', order: getMenuOrder('eco_zones', 4) }}
                      title={`Afficher/Masquer ${getSysItem('eco_zones').label}`}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <MapMenuIcon
                          iconType={getSysItem('eco_zones').iconType}
                          iconValue={getSysItem('eco_zones').iconValue}
                          color={getSysItem('eco_zones').color}
                          size={13}
                          fallbackIcon="leaf"
                        />
                        <span>{getSysItem('eco_zones').label}</span>
                      </span>
                      {(() => {
                        const count = Array.isArray(currentEcoZonesGeoJson?.features) ? currentEcoZonesGeoJson!.features.length : 0;
                        if (!count) return null;
                        return <span className="protected-badge" style={{ marginLeft: 'auto' }}>{count}</span>;
                      })()}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {!isAlerteMapMode && getSysItem('statuses').visible && (
            <button
              className={`map-control-button ${colorizeRegionsByStatus ? 'active' : ''}`}
              onClick={() => setColorizeRegionsByStatus(!colorizeRegionsByStatus)}
              title="Afficher/Masquer la coloration par statuts"
              disabled={!showRegions && !showDepartements && !showCommunes && !showArrondissements}
              style={{ order: getMenuOrder('statuses', 4) }}
            >
              <MapMenuIcon
                iconType={getSysItem('statuses').iconType}
                iconValue={getSysItem('statuses').iconValue}
                color={getSysItem('statuses').color}
                size={16}
                fallbackIcon="palette"
              />
              <span>{getSysItem('statuses').label}</span>
            </button>
          )}
          {/* Domaine ALERTE : bouton direct Localités à la place de Départements */}
          {isAlerteMapMode && !(user?.role === 'hunter' || user?.role === 'hunting-guide') && (
            <button
              className={`map-control-button ${showLocalites ? 'active' : ''}`}
              onClick={() => setShowLocalites(!showLocalites)}
              title="Afficher/Masquer les localités de votre circonscription"
              style={{ display: 'flex', alignItems: 'center', justifyContent: controlsCollapsed ? 'center' : 'space-between', gap: controlsCollapsed ? 0 : '8px', order: getMenuOrder('departements', 5) }}
            >
              <span className="map-icon-slot" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <FaMapMarkerAlt />
                <span>Localités</span>
              </span>
              {!controlsCollapsed && (() => {
                if (loadingLocalites) return <span className="protected-badge">...</span>;
                const count = Array.isArray(currentLocalitesGeoJson?.features) ? currentLocalitesGeoJson!.features.length : 0;
                if (!count) return null;
                return <span className="protected-badge">{count}</span>;
              })()}
            </button>
          )}
          {/* Bouton Départements: masqué pour chasseur/guide et domaine ALERTE */}
          {!isAlerteMapMode && getSysItem('departements').visible && !(user?.role === 'hunter' || user?.role === 'hunting-guide') && (
            <div style={{ width: '100%', position: 'relative', order: getMenuOrder('departements', 5) }}>
              <button
                className={`map-control-button ${showDepartements ? 'active' : ''}`}
                onClick={() => setShowDepartements(!showDepartements)}
                title={`Afficher/Masquer ${getSysItem('departements').label}`}
                style={{ display: 'flex', alignItems: 'center', justifyContent: controlsCollapsed ? 'center' : 'space-between', gap: controlsCollapsed ? 0 : '8px' }}
                aria-expanded={departementsExpanded}
              >
                <span className="map-icon-slot" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <MapMenuIcon
                    iconType={getSysItem('departements').iconType}
                    iconValue={getSysItem('departements').iconValue}
                    color={getSysItem('departements').color}
                    size={16}
                    fallbackIcon="layers"
                  />
                  <span>{getSysItem('departements').label}</span>
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  style={{ marginLeft: 'auto', paddingLeft: 8, fontSize: 14, cursor: 'pointer', userSelect: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFlyout('departements');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleFlyout('departements');
                    }
                  }}
                  aria-label="Afficher les sous-couches"
                >
                  {departementsExpanded ? '◀' : '◁'}
                </span>
              </button>
              {departementsExpanded && (
                <div
                  style={{
                    position: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'relative' : 'absolute',
                    right: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : '100%',
                    left: 'auto',
                    top: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : 0,
                    marginRight: (typeof window !== 'undefined' && window.innerWidth < 768) ? 0 : '8px',
                    marginTop: (typeof window !== 'undefined' && window.innerWidth < 768) ? '4px' : 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    backgroundColor: (typeof window !== 'undefined' && window.innerWidth < 768) ? '#f9fafb' : 'white',
                    padding: '8px',
                    borderRadius: '8px',
                    boxShadow: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'none' : '0 2px 8px rgba(0,0,0,0.15)',
                    border: (typeof window !== 'undefined' && window.innerWidth < 768) ? '1px solid #e5e7eb' : 'none',
                    zIndex: 1000,
                    minWidth: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '200px'
                  }}
                >
                  {getSysItem('communes').visible && (
                    <button
                      className={`map-control-button ${showCommunes ? 'active' : ''}`}
                      onClick={() => setShowCommunes(!showCommunes)}
                      style={{ fontSize: '13px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '6px', minWidth: 'auto', justifyContent: 'space-between', order: getMenuOrder('communes', 7) }}
                      title={`Afficher/Masquer ${getSysItem('communes').label}`}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <MapMenuIcon
                          iconType={getSysItem('communes').iconType}
                          iconValue={getSysItem('communes').iconValue}
                          color={getSysItem('communes').color}
                          size={13}
                          fallbackIcon="layers"
                        />
                        <span>{getSysItem('communes').label}</span>
                      </span>
                      {(() => {
                        const count = Array.isArray(currentCommunesGeoJson?.features) ? currentCommunesGeoJson!.features.length : 0;
                        if (!count) return null;
                        return <span className="protected-badge">{count}</span>;
                      })()}
                    </button>
                  )}
                  {getSysItem('localites').visible && (
                    <button
                      className={`map-control-button ${showLocalites ? 'active' : ''}`}
                      onClick={() => setShowLocalites(!showLocalites)}
                      style={{ fontSize: '13px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '6px', minWidth: 'auto', justifyContent: 'space-between', order: getMenuOrder('localites', 8) }}
                      title={`Afficher/Masquer ${getSysItem('localites').label}`}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <MapMenuIcon
                          iconType={getSysItem('localites').iconType}
                          iconValue={getSysItem('localites').iconValue}
                          color={getSysItem('localites').color}
                          size={13}
                          fallbackIcon="marker"
                        />
                        <span>{getSysItem('localites').label}</span>
                      </span>
                      {(() => {
                        if (loadingLocalites) return <span className="protected-badge">...</span>;
                        const count = Array.isArray(currentLocalitesGeoJson?.features) ? currentLocalitesGeoJson!.features.length : 0;
                        if (!count) return null;
                        return <span className="protected-badge">{count}</span>;
                      })()}
                    </button>
                  )}
                  {getSysItem('arrondissements').visible && (
                    <button
                      className={`map-control-button ${showArrondissements ? 'active' : ''}`}
                      onClick={() => setShowArrondissements(!showArrondissements)}
                      style={{ fontSize: '13px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '6px', minWidth: 'auto', justifyContent: 'space-between', order: getMenuOrder('arrondissements', 9) }}
                      title={`Afficher/Masquer ${getSysItem('arrondissements').label}`}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <MapMenuIcon
                          iconType={getSysItem('arrondissements').iconType}
                          iconValue={getSysItem('arrondissements').iconValue}
                          color={getSysItem('arrondissements').color}
                          size={13}
                          fallbackIcon="map"
                        />
                        <span>{getSysItem('arrondissements').label}</span>
                      </span>
                      {(() => {
                        const count = Array.isArray(currentArrondissementsGeoJson?.features) ? currentArrondissementsGeoJson!.features.length : 0;
                        if (!count) return null;
                        return <span className="protected-badge">{count}</span>;
                      })()}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Panneau Zones protégées dynamique (source unique : protected_zone_types) */}
          {getSysItem('protected_zones').visible && submenuProtectedTypes.length > 0 && !(user?.role === 'hunter' || user?.role === 'hunting-guide') && (
            <div style={{ width: '100%', position: 'relative', order: getMenuOrder('protected_zones', 6) }}>
              <button
                className={`map-control-button ${protectedZonesExpanded ? 'active' : ''}`}
                onClick={() => toggleFlyout('protected')}
                title={(() => {
                  const count = Array.isArray(currentProtectedZonesGeoJson?.features) ? currentProtectedZonesGeoJson!.features.length : 0;
                  return `${getSysItem('protected_zones').label}${count > 0 ? ` (${count})` : ''}`;
                })()}
                style={{
                  display: 'flex',
                  justifyContent: controlsCollapsed ? 'center' : 'space-between',
                  alignItems: 'center',
                  width: '100%',
                  gap: controlsCollapsed ? 0 : '8px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: controlsCollapsed ? 0 : '8px' }}>
                  <MapMenuIcon
                    iconType={getSysItem('protected_zones').iconType}
                    iconValue={getSysItem('protected_zones').iconValue}
                    color={getSysItem('protected_zones').color}
                    size={16}
                    fallbackIcon="polygon"
                  />
                  <span>{getSysItem('protected_zones').label}</span>
                </div>
                {(() => {
                  const count = Array.isArray(currentProtectedZonesGeoJson?.features) ? currentProtectedZonesGeoJson!.features.length : 0;
                  if (!count || count <= 0) return null;
                  return (
                    <span className="protected-badge" style={{ marginRight: 8 }}>
                      {count}
                    </span>
                  );
                })()}
                <span style={{ fontSize: '16px', marginLeft: 'auto' }}>
                  {protectedZonesExpanded ? '▶' : '◀'}
                </span>
              </button>

              {/* Sous-panneaux générés dynamiquement depuis protected_zone_types (calé strictement au viewport) */}
              {protectedZonesExpanded && (
                <div
                  className="protected-zones-subpanel"
                  style={{
                    position: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'relative' : 'absolute',
                    right: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : '100%',
                    bottom: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : 0,
                    top: 'auto',
                    marginRight: (typeof window !== 'undefined' && window.innerWidth < 768) ? 0 : '8px',
                    marginTop: (typeof window !== 'undefined' && window.innerWidth < 768) ? '4px' : 0,
                    display: 'flex',
                    flexDirection: 'column',
                    flexWrap: 'nowrap',
                    gap: '4px',
                    backgroundColor: (typeof window !== 'undefined' && window.innerWidth < 768) ? '#f9fafb' : 'white',
                    padding: '8px',
                    borderRadius: '8px',
                    boxShadow: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'none' : '0 2px 12px rgba(0,0,0,0.18)',
                    border: (typeof window !== 'undefined' && window.innerWidth < 768) ? '1px solid #e5e7eb' : '1px solid rgba(203,213,225,0.8)',
                    zIndex: 1005,
                    width: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : 'auto',
                    minWidth: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '160px',
                    maxWidth: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '230px',
                    maxHeight: (typeof window !== 'undefined' && window.innerWidth < 768) ? '220px' : 'min(420px, calc(100vh - 140px))',
                    overflowY: 'auto'
                  }}
                >
                  {submenuProtectedTypes.map((pt) => {
                    const k = normZoneKey(pt.key);
                    const isOn = !!activeDynamicProtected[k];
                    const fc = protectedGeoByType[k] || null;
                    return (
                      <button
                        key={pt.key}
                        className={`map-control-button ${isOn ? 'active' : ''}`}
                        onClick={() => setActiveDynamicProtected((prev) => ({ ...prev, [k]: !prev[k] }))}
                        style={{ fontSize: '13px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', minWidth: 'auto' }}
                        title={pt.label}
                      >
                        <MapMenuIcon
                          iconType={pt.iconType}
                          iconValue={pt.iconValue}
                          color={pt.color}
                          size={16}
                          fallbackIcon="polygon"
                        />
                        <span className="protected-label">{pt.label}</span>
                        {renderProtectedZoneCount(fc)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Types de zones protégées promus en bouton principal */}
          {!(user?.role === 'hunter' || user?.role === 'hunting-guide') &&
            mainProtectedTypes
              .filter((pt) => isMenuEntryVisible(`protected:${normZoneKey(pt.key)}`))
              .map((pt, idx) => {
                const k = normZoneKey(pt.key);
                const isOn = !!activeDynamicProtected[k];
                const fc = protectedGeoByType[k] || null;
                const count = fc?.features?.length || 0;
                return (
                  <button
                    key={`main_prot_${pt.key}`}
                    className={`map-control-button ${isOn ? 'active' : ''}`}
                    onClick={() => setActiveDynamicProtected((prev) => ({ ...prev, [k]: !prev[k] }))}
                    title={`${pt.label}${count > 0 ? ` (${count})` : ''}`}
                    style={{ order: getMenuOrder(`protected:${k}`, 7 + idx) }}
                  >
                    <span className="map-icon-slot" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginRight: controlsCollapsed ? 0 : 6 }}>
                      <MapMenuIcon
                        iconType={pt.iconType}
                        iconValue={pt.iconValue}
                        color={pt.color}
                        size={16}
                        fallbackIcon="polygon"
                      />
                      {count > 0 && (
                        <span className="map-count-pill" style={{ position: 'absolute', top: -6, right: -10, width: 20, height: 20, background: pt.color || '#065f46', color: 'white', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, lineHeight: '20px' }}>{count}</span>
                      )}
                    </span>
                    <span>{pt.label}</span>
                  </button>
                );
              })}

          {/* Types de zones de chasse dynamiques (source unique : zone_types) */}
          {activeHuntingTypes
            .filter((ht) => !(isAlerteMapMode && normZoneKey(ht.key) === 'regulation'))
            .filter((ht) => isMenuEntryVisible(`zone:${normZoneKey(ht.key)}`))
            .map((ht, idx) => {
              const k = normZoneKey(ht.key);
              const isLockedHunterLayer =
                (user?.role === 'hunter' || user?.role === 'hunting-guide') &&
                (k === 'zic' || k === 'amodiee' || k === 'parc_visite' || k === 'regulation');
              const isOn = isLockedHunterLayer ? true : isHuntingKeyActive(k);
              const count = getHuntingKeyCount(k);
              return (
                <button
                  key={`hunt_btn_${ht.key}`}
                  className={`map-control-button ${isOn ? 'active' : ''}`}
                  disabled={isLockedHunterLayer}
                  onClick={() => {
                    if (!isLockedHunterLayer) toggleHuntingKey(k);
                  }}
                  title={
                    isLockedHunterLayer
                      ? `${ht.label}${count > 0 ? ` (${count})` : ''} (toujours actif)`
                      : `${ht.label}${count > 0 ? ` (${count})` : ''}`
                  }
                  style={{ order: getMenuOrder(`zone:${k}`, 10 + idx) }}
                >
                  <span className="map-icon-slot" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginRight: controlsCollapsed ? 0 : 6 }}>
                    <MapMenuIcon
                      iconType={ht.iconType}
                      iconValue={ht.iconValue}
                      color={ht.color}
                      size={16}
                      fallbackIcon="crosshairs"
                    />
                    {count > 0 && (
                      <span className="map-count-pill" style={{ position: 'absolute', top: -6, right: -10, width: 20, height: 20, background: '#065f46', color: 'white', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, lineHeight: '20px' }}>{count}</span>
                    )}
                  </span>
                  <span>{ht.label}</span>
                </button>
              );
            })}
          {/* Bouton Abattage: admin, agents secteur (circonscription), agents régionaux (région) et cadres pilotage territorial */}
          {canViewAbattage && getSysItem('abattage').visible && (
            <button
              className={`map-control-button ${showHuntingReports ? 'active' : ''}`}
              style={{ order: getMenuOrder('abattage', 20) }}
              onClick={async () => {
                const next = !showHuntingReports;
                setShowHuntingReports(next);
                if (next) {
                  try {
                    const qs: string[] = [];
                    const role = (user?.role || '').toLowerCase();
                    const isNationalPilotage = String((user as any)?.territorialScope || '').toLowerCase() === 'national';
                    const isAdmin = role.includes('admin') || isUserSuperAdmin(user) || isNationalPilotage;

                    // Détection correcte des agents régionaux et secteur
                    const isAgentGeneric = role === 'agent';
                    const isSubAgent = role === 'sub-agent';
                    const hasDept = Boolean((user as any)?.departement || (user as any)?.zone);
                    const isRegional = role.includes('regional') || (isAgentGeneric && !hasDept);
                    const isSector = role.includes('sector') || role.includes('secteur') || isSubAgent || (isAgentGeneric && hasDept);
                    if (isAdmin) {
                      qs.push('scope=all');
                    }
                    qs.push('limit=1000');

                    // Charger les déclarations en attente (declaration_especes)
                    const url = '/api/hunting-reports' + (qs.length ? `?${qs.join('&')}` : '');
                    const items = await apiRequest<any[]>({ url, method: 'GET' });
                    const arr = Array.isArray(items) ? items : (items as any)?.data || [];

                    // Charger aussi les activités validées (hunting_activities)
                    const activitiesUrl = '/api/hunting-activities' + (isAdmin ? '?scope=all&limit=1000' : '?limit=1000');
                    const activitiesItems = await apiRequest<any[]>({ url: activitiesUrl, method: 'GET' });
                    const activitiesArr = Array.isArray(activitiesItems) ? activitiesItems : (activitiesItems as any)?.data || [];

                    // Mapper les déclarations en attente
                    const mappedReports = arr.map((r: any) => ({
                      lat: Number(r.lat),
                      lon: Number(r.lon),
                      species: r.speciesName ?? r.nom_espece ?? null,
                      scientificName: r.scientificName ?? r.nom_scientifique ?? null,
                      quantity: r.quantity ?? null,
                      date: r.date ?? null,
                      location: r.location ?? null,
                      photoUrl: r.id ? resolveApiUrl(`/api/hunting-reports/${r.id}/photo${localStorage.getItem('token') ? '?token=' + localStorage.getItem('token') : ''}`) : null,
                      region: r.region ?? null,
                      departement: r.departement ?? null,
                      commune: r.commune ?? null,
                      permitNumber: r.permitNumber ?? r.permit_number ?? null,
                      source: 'declaration'
                    }));

                    // Mapper les activités validées
                    const mappedActivities = activitiesArr.map((a: any) => ({
                      lat: Number(a.lat),
                      lon: Number(a.lon),
                      species: a.speciesName ?? a.species_name ?? null,
                      scientificName: a.scientificName ?? a.scientific_name ?? null,
                      quantity: a.quantity ?? null,
                      date: a.huntingDate ?? a.hunting_date ?? a.createdAt ?? a.created_at ?? null,
                      location: a.location ?? null,
                      photoUrl: a.id ? resolveApiUrl(`/api/hunting-activities/${a.id}/photo${localStorage.getItem('token') ? '?token=' + localStorage.getItem('token') : ''}`) : null,
                      region: a.region ?? null,
                      departement: a.departement ?? null,
                      commune: a.commune ?? null,
                      permitNumber: a.permitNumber ?? a.permit_number ?? null,
                      source: 'activity'
                    }));

                    // Combiner et filtrer par coordonnées GPS valides
                    // Note: Le backend filtre déjà par région/département via PostGIS, pas besoin de refiltrer ici
                    const mapped = [...mappedReports, ...mappedActivities].filter((it: any) => Number.isFinite(it.lat) && Number.isFinite(it.lon));

                    console.log('[MapPage] Abattage fetch:', {
                      reportsUrl: url,
                      activitiesUrl,
                      role,
                      isRegional,
                      isSector,
                      userRegion: (user as any)?.region,
                      userDepartement: (user as any)?.departement,
                      reportsCount: mappedReports.length,
                      activitiesCount: mappedActivities.length,
                      totalCount: mapped.length,
                      sample: mapped.slice(0, 3).map((m: any) => ({
                        species: m.species,
                        region: m.region,
                        departement: m.departement,
                        lat: m.lat,
                        lon: m.lon
                      }))
                    });
                    setHuntingReportsData(mapped);
                  } catch (e) {
                    console.error('[MapPage] Échec chargement abattages:', e);
                    setHuntingReportsData([]);
                  }
                } else {
                  setHuntingReportsData([]);
                }
              }}
              title={(() => {
                const count = showHuntingReports ? huntingReportsData.length : huntingReportsCount;
                return `${getSysItem('abattage').label}${count > 0 ? ` (${count})` : ''}`;
              })()}
            >
              {/* Icône Abattage modulaire */}
              {getSysItem('abattage').iconType === 'builtin' && getSysItem('abattage').iconValue === 'rifle' ? (
                <AbattageIcon size={18} style={{ color: getSysItem('abattage').color || '#be123c', marginRight: controlsCollapsed ? 0 : 6 }} />
              ) : (
                <span className="map-icon-slot" style={{ marginRight: controlsCollapsed ? 0 : 6, display: 'inline-flex' }}>
                  <MapMenuIcon
                    iconType={getSysItem('abattage').iconType}
                    iconValue={getSysItem('abattage').iconValue}
                    color={getSysItem('abattage').color}
                    size={17}
                    fallbackIcon="rifle"
                  />
                </span>
              )}
              <span>{getSysItem('abattage').label}</span>
              {(() => {
                const count = showHuntingReports ? huntingReportsData.length : huntingReportsCount;
                if (!count || count <= 0) return null;
                return (
                  <span
                    className="protected-badge"
                    style={{
                      marginLeft: 'auto',
                      background: getSysItem('abattage').color || '#be123c',
                      color: '#ffffff',
                      fontWeight: 700,
                    }}
                    aria-label="Nombre d'abattages affichés"
                  >{count}</span>
                );
              })()}
            </button>
          )}
          {getSysItem('satellite').visible && (
            <div style={{ width: '100%', position: 'relative', order: getMenuOrder('satellite', 21) }}>
              <button
                className={`map-control-button ${basemap !== 'osm' || basemapExpanded ? 'active' : ''}`}
                onClick={() => toggleFlyout('basemap')}
                title="Choisir le fond de carte (Google Hybride, Satellite, Plan, Topo, OSM)"
                aria-expanded={basemapExpanded}
                style={{ display: 'flex', alignItems: 'center', justifyContent: controlsCollapsed ? 'center' : 'space-between', gap: controlsCollapsed ? 0 : '8px' }}
              >
                <span className="map-icon-slot" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <MapMenuIcon
                    iconType={getSysItem('satellite').iconType}
                    iconValue={getSysItem('satellite').iconValue}
                    color={getSysItem('satellite').color}
                    size={16}
                    fallbackIcon="satellite"
                  />
                  <span>{getSysItem('satellite').label}</span>
                </span>
                {!controlsCollapsed && (
                  <span style={{ marginLeft: 'auto', fontSize: 11, color: '#64748b' }}>
                    {basemapExpanded ? '◀' : '◁'}
                  </span>
                )}
              </button>
              {basemapExpanded && (
                <div
                  className="basemap-flyout-panel"
                  style={{
                    position: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'relative' : 'absolute',
                    right: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : '100%',
                    bottom: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'auto' : 0,
                    marginRight: (typeof window !== 'undefined' && window.innerWidth < 768) ? 0 : '8px',
                    marginTop: (typeof window !== 'undefined' && window.innerWidth < 768) ? '6px' : 0,
                    width: (typeof window !== 'undefined' && window.innerWidth < 768) ? '100%' : '232px',
                    backgroundColor: 'rgba(255,255,255,0.97)',
                    backdropFilter: 'blur(8px)',
                    color: '#0f172a',
                    borderRadius: '14px',
                    padding: '10px',
                    boxShadow: '0 10px 28px rgba(15,23,42,0.20)',
                    border: '1px solid #cbd5e1',
                    zIndex: 1100,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#475569', padding: '0 4px 2px' }}>
                    Fond de carte
                  </div>
                  {MAP_BASEMAP_OPTIONS.map((opt) => {
                    const isActive = basemap === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setBasemap(opt.id);
                          setUseSatellite(opt.isSatelliteLike);
                          setBasemapExpanded(false);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: '10px',
                          border: isActive ? '1.5px solid #059669' : '1px solid #e2e8f0',
                          backgroundColor: isActive ? '#ecfdf5' : '#ffffff',
                          color: isActive ? '#065f46' : '#1e293b',
                          fontSize: '13px',
                          fontWeight: isActive ? 700 : 500,
                          cursor: 'pointer',
                          textAlign: 'left',
                          transition: 'all 140ms ease',
                        }}
                      >
                        <span
                          style={{
                            width: '44px',
                            height: '30px',
                            borderRadius: '6px',
                            background: opt.accentGradient,
                            border: '1px solid rgba(15,23,42,0.22)',
                            overflow: 'hidden',
                            flexShrink: 0,
                            display: 'block',
                          }}
                        >
                          <img
                            src={opt.previewTileUrl}
                            alt={opt.label}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline' }}>
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {canUseSigWorkbench && (
            <button
              type="button"
              className={`map-control-button ${sigDrawerOpen ? 'active' : ''}`}
              style={{ order: 99 }}
              onClick={() => {
                if (!sigDrawerOpen) {
                  setSigDrawerOpen(true);
                  setSigDrawerMinimized(false);
                } else if (sigDrawerMinimized) {
                  setSigDrawerMinimized(false);
                } else {
                  setSigDrawerOpen(false);
                }
              }}
              title={`Outils SIG${sigWorkLayers.length > 0 ? ` (${sigWorkLayers.length})` : ''}`}
            >
              <span
                className="map-icon-slot"
                style={{
                  marginRight: controlsCollapsed ? 0 : 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <LucideLayers className="w-4 h-4 text-[#0b5d3f]" />
              </span>
              <span>Outils SIG</span>
              {sigWorkLayers.length > 0 && (
                <span
                  className="protected-badge"
                  style={{
                    marginLeft: 'auto',
                    background: '#065f46',
                    color: '#ffffff',
                    fontWeight: 700,
                  }}
                  aria-label="Nombre de couches SIG"
                >
                  {sigWorkLayers.length}
                </span>
              )}
            </button>
          )}
          </div>
        </div>

        <MapComponent
          ref={mapRef}
          regionsGeoJSON={currentRegionsGeoJson}
          departementsGeoJSON={currentDepartementsGeoJson}
          communesGeoJSON={currentCommunesGeoJson}
          localitesGeoJSON={currentLocalitesGeoJson}
          arrondissementsGeoJSON={currentArrondissementsGeoJson}
          zicsGeoJSON={currentZicsGeoJson}
          amodieesGeoJSON={currentAmodieesGeoJson}
          parcVisiteGeoJSON={currentParcVisiteGeoJson}
          regulationGeoJSON={currentRegulationGeoJson}
          ecoZonesGeoJSON={currentEcoZonesGeoJson}
          protectedZonesGeoJSON={currentProtectedZonesGeoJson}
          foretClasseeGeoJSON={foretClasseeGeoJSON}
          reserveGeoJSON={reserveGeoJSON}
          parcNationalGeoJSON={parcNationalGeoJSON}
          aireCommunautaireGeoJSON={aireCommunautaireGeoJSON}
          zoneTamponGeoJSON={zoneTamponGeoJSON}
          ampGeoJSON={ampGeoJSON}
          exploitationForestiereGeoJSON={exploitationForestiereGeoJSON}
          empietementGeoJSON={empietementGeoJSON}
          feuxBrousseGeoJSON={feuxBrousseGeoJSON}
          carriereGeoJSON={carriereGeoJSON}
          concessionMiniereGeoJSON={concessionMiniereGeoJSON}
          autreGeoJSON={autreGeoJSON}
          regionStatuses={regionStatuses}
          showRegions={showRegions}
          showDepartements={showDepartements}
          showCommunes={showCommunes}
          showLocalites={showLocalites}
          showArrondissements={showArrondissements}
          showZics={finalShowZics}
          showAmodiees={finalShowAmodiees}
          showParcVisite={finalShowParcVisite}
          showRegulation={finalShowRegulation}
          showEcoZones={showEcoZones}
          showProtectedZones={showProtectedZones}
          showForetClassee={false}
          showReserve={false}
          showParcNational={false}
          showAireCommunautaire={false}
          showZoneTampon={false}
          showAMP={false}
          showExploitationForestiere={false}
          showEmpietement={false}
          showFeuxBrousse={false}
          showCarriere={false}
          showConcessionMiniere={false}
          showAutre={false}
          dynamicZoneLayers={dynamicZoneLayers}
          zoneTypeColors={zoneTypeColors}
          dynamicLegendItems={dynamicLegendItems}
          showRegionalAgents={showAgents}
          showAlerts={showAlerts}
          alerts={filteredAlertsForMap}
          agents={agentsForMap}
          selectedMarkerType={selectedMarkerType}
          onMarkerPlaced={() => {}}
          onMarkerTypeSelected={handleMarkerTypeSelected}
          showInfractionsCounts={showInfractions}
          infractionsCountsByRegion={showInfractions ? infractionsCountsByRegion : undefined}
          onInfractionsRegionClick={handleInfractionsRegionClick}
          showHuntingReports={showHuntingReports}
          huntingReports={showHuntingReports ? huntingReportsData : undefined}
          enableHuntingReportsToggle={false}
          userRole={user?.role ?? null}
          userRegion={(user as any)?.region ?? null}
          userDepartement={(user as any)?.departement ?? (user as any)?.zone ?? null}
          useSatellite={useSatellite}
          basemap={basemap}
          sigWorkLayers={canUseSigWorkbench ? sigWorkLayers : []}
          sigHighlight={sigHighlight}
          sigSelectMode={sigSelectMode && !sigDrawSession}
          sigDrawSession={sigDrawSession}
          onSigDrawAddPoint={(lat, lon) => {
            setSigDrawSession((prev) => (prev ? { ...prev, points: [...prev.points, [lat, lon]] } : prev));
          }}
          sigActiveLayerId={sigActiveLayerId}
          onSigFeatureClick={(layerId, featureIndex, multiSelect) => {
            setSigHighlight((prev) => {
              if (prev && prev.layerId === layerId) {
                if (multiSelect) {
                  const exists = prev.featureIndices.includes(featureIndex);
                  const next = exists
                    ? prev.featureIndices.filter((i) => i !== featureIndex)
                    : [...prev.featureIndices, featureIndex];
                  return next.length > 0 ? { layerId, featureIndices: next, shouldZoom: false } : null;
                }
                if (prev.featureIndices.length === 1 && prev.featureIndices[0] === featureIndex) {
                  return null;
                }
                return { layerId, featureIndices: [featureIndex], shouldZoom: false };
              }
              return { layerId, featureIndices: [featureIndex], shouldZoom: false };
            });
          }}
          sigAvoidRect={sigAvoidRect}
          rightControlsReservePx={rightControlsReservePx}
          infractionsOpen={Boolean(infractionsPanel)}
          infractionsAvoidRect={infractionsCardRect}
          colorizeRegionsByStatus={colorizeRegionsByStatus}
          loadProgress={loadProgress}
          initialCenter={initialCenter}
          initialZoom={initialZoom}
        />

        {/* Contrôle GPS (DD / DMS / UTM) indépendant des outils SIG, rattaché en permanence à l'échelle */}
        <GpsScaleControl
          onFocusLocation={(lat, lon, label, zoom) => {
            (mapRef.current as any)?.focusLocation?.(lat, lon, label, zoom);
          }}
        />

        {canUseSigWorkbench && (
          <SigWorkbenchBar
            workLayers={sigWorkLayers}
            onWorkLayersChange={setSigWorkLayers}
            drawerOpen={sigDrawerOpen}
            onDrawerOpenChange={setSigDrawerOpen}
            drawerMinimized={sigDrawerMinimized}
            onDrawerMinimizedChange={setSigDrawerMinimized}
            onFocusLocation={(lat, lon, label, zoom) => {
              (mapRef.current as any)?.focusLocation?.(lat, lon, label, zoom);
            }}
            onZoomToLayer={(layer) => {
              (mapRef.current as any)?.zoomToGeoJson?.(layer.geojson);
            }}
            getMapView={() => (mapRef.current as any)?.getMapView?.() || null}
            activeBasemap={basemap}
            sigHighlight={sigHighlight}
            onHighlightChange={setSigHighlight}
            sigSelectMode={sigSelectMode}
            onSigSelectModeChange={setSigSelectMode}
            sigDrawSession={sigDrawSession}
            onSigDrawSessionChange={setSigDrawSession}
            onActiveLayerIdChange={setSigActiveLayerId}
            onAvoidRectChange={setSigAvoidRect}
            leftReservePx={
              infractionsCardRect && infractionsCardRect.left < 120
                ? Math.round(infractionsCardRect.left + infractionsCardRect.width + 14)
                : showAlerts
                  ? 276
                  : 12
            }
            rightReservePx={rightControlsReservePx}
            activeMapTargets={[
              ...activeProtectedTypes
                .filter((pt) => Boolean(activeDynamicProtected[normZoneKey(pt.key)]))
                .map((pt) => ({
                  key: `protected_type:${normZoneKey(pt.key)}`,
                  label: pt.label,
                  group: 'Zones protégées actives',
                })),
              ...activeHuntingTypes
                .filter((ht) => isHuntingKeyActive(ht.key))
                .map((ht) => ({
                  key: `hunting_type:${normZoneKey(ht.key)}`,
                  label: ht.label,
                  group: 'Zones de chasse actives',
                })),
              ...(showRegions ? [{ key: 'regions', label: getSysItem('regions').label, group: 'Limites actives' }] : []),
              ...(showDepartements ? [{ key: 'departements', label: getSysItem('departements').label, group: 'Limites actives' }] : []),
              ...(showCommunes ? [{ key: 'communes', label: getSysItem('communes').label, group: 'Limites actives' }] : []),
              ...(showArrondissements ? [{ key: 'arrondissements', label: getSysItem('arrondissements').label, group: 'Limites actives' }] : []),
              ...(showEcoZones ? [{ key: 'eco_zones', label: getSysItem('eco_zones').label, group: 'Limites actives' }] : []),
            ]}
            defaultAuthor={[user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.username || ''}
            legendEntries={[
              ...(showRegions ? [{ label: 'Régions', color: '#111827' }] : []),
              ...(showDepartements ? [{ label: 'Départements', color: '#1e293b' }] : []),
              ...(showCommunes ? [{ label: 'Communes', color: '#0f766e' }] : []),
              ...(showEcoZones ? [{ label: 'Zones écogéographiques', color: '#15803d' }] : []),
              ...dynamicLegendItems.map((d) => ({ label: d.label, color: d.color })),
              ...sigWorkLayers
                .filter((l) => l.isVisible)
                .map((l) => ({ label: l.name, color: l.color })),
            ]}
          />
        )}

        {infractionsPanel && infractionsCardRect && (
          <div
            ref={infractionsCardWrapRef}
            style={{
              position: 'absolute',
              left: infractionsCardRect.left,
              top: infractionsCardRect.top,
              width: infractionsCardRect.width,
              maxWidth: 'calc(100% - 24px)',
              maxHeight: 'calc(100% - 28px)',
              zIndex: 1045,
              transition: 'left 180ms ease, top 180ms ease, width 180ms ease',
            }}
          >
            <div
              className="rounded-2xl bg-white border border-slate-200/90 shadow-[0_12px_32px_rgba(15,23,42,0.16)] overflow-hidden flex flex-col max-h-full"
              style={{ backgroundColor: 'rgba(255, 255, 255, 0.96)' }}
            >
              {/* En-tête épuré déplaçable (icône repère vert + titre + bouton fermer rond) */}
              <div
                onPointerDown={handleInfractionsDragStart}
                title="Glisser pour déplacer la fiche"
                className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 cursor-move select-none shrink-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <LucideMapPin className="w-[18px] h-[18px] text-[#0b5d3f] shrink-0" />
                  <h3 className="text-[14.5px] font-bold text-slate-900 truncate">
                    Infractions - {infractionsPanel.region}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInfractionsPanel(null)}
                  title="Fermer"
                  aria-label="Fermer la fiche infractions"
                  className="h-7 w-7 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center shrink-0 transition-colors"
                >
                  <LucideX className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Corps principal : Part d'utilisation des codes + Donut SVG 2D plat */}
              <div className="px-4 py-3.5 overflow-y-auto min-w-0">
                <div className="text-[12.5px] font-semibold text-slate-600 mb-3">
                  Part d&apos;utilisation des codes
                </div>

                {(() => {
                  const data = infractionsPanel.byCodeInfractions;
                  const total = data.reduce((s, d) => s + d.value, 0) || 1;
                  const fallbackColor = '#2563eb';
                  const radius = 44;
                  const circumference = 2 * Math.PI * radius;
                  let offsetAccum = 0;

                  const activeIdx =
                    infractionsHoverIdx !== null && data[infractionsHoverIdx] ? infractionsHoverIdx : 0;
                  const activeSlice = data[activeIdx];
                  const activePercent = activeSlice ? Math.round((activeSlice.value / total) * 100) : 0;

                  return (
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Donut 2D vectoriel net */}
                      <div className="relative w-[100px] h-[100px] shrink-0 flex items-center justify-center">
                        <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" aria-hidden="true">
                          <circle
                            cx="60"
                            cy="60"
                            r={radius}
                            fill="none"
                            stroke="#f1f5f9"
                            strokeWidth="20"
                          />
                          {data.map((d, i) => {
                            const frac = d.value / total;
                            const dashLen = Math.max(0, frac * circumference);
                            const dashOffset = -offsetAccum;
                            offsetAccum += dashLen;
                            const isHovered = infractionsHoverIdx === i;
                            return (
                              <circle
                                key={d.label || i}
                                cx="60"
                                cy="60"
                                r={radius}
                                fill="none"
                                stroke={d.color || fallbackColor}
                                strokeWidth={isHovered ? 22 : 20}
                                strokeDasharray={`${dashLen} ${circumference}`}
                                strokeDashoffset={dashOffset}
                                className="cursor-pointer transition-all duration-150"
                                style={{
                                  opacity: infractionsHoverIdx !== null && !isHovered ? 0.55 : 1,
                                }}
                                onMouseEnter={() => setInfractionsHoverIdx(i)}
                                onMouseLeave={() => setInfractionsHoverIdx(null)}
                              />
                            );
                          })}
                        </svg>
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center px-2">
                          <span className="text-[20px] font-bold text-slate-900 leading-none tabular-nums">
                            {activePercent}%
                          </span>
                        </div>
                      </div>

                      {/* Légende des codes à droite */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        {data.length === 0 ? (
                          <div className="text-xs text-slate-400">Aucune donnée par code</div>
                        ) : (
                          data.slice(0, 8).map((d, i) => {
                            const pct = Math.round((d.value / total) * 100);
                            const isHovered = infractionsHoverIdx === i;
                            return (
                              <div
                                key={d.label || i}
                                onMouseEnter={() => setInfractionsHoverIdx(i)}
                                onMouseLeave={() => setInfractionsHoverIdx(null)}
                                className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-xs cursor-default transition-colors ${
                                  isHovered ? 'bg-slate-100/90' : ''
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-3 h-3 rounded-[3px] shrink-0"
                                    style={{ backgroundColor: d.color || fallbackColor }}
                                  />
                                  <span className="text-slate-700 font-medium truncate" title={d.label}>
                                    {d.label}
                                  </span>
                                </div>
                                <span className="font-bold text-slate-900 tabular-nums shrink-0">{pct}%</span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Bloc détail dépliable (3 KPI centrés avec carte Recette responsive aux grands montants) */}
                {infractionsDetailOpen && (() => {
                  const recetteFormatted = infractionsPanel.totals.recette.toLocaleString('fr-FR');
                  const recetteFontSizeClass =
                    recetteFormatted.length >= 12
                      ? 'text-[11px]'
                      : recetteFormatted.length >= 9
                        ? 'text-[12.5px]'
                        : 'text-[14.5px]';
                  return (
                    <div className="mt-3.5 pt-3 border-t border-slate-100">
                      <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.05fr)_minmax(0,1.35fr)] gap-2">
                        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-2 py-2 flex flex-col items-center justify-center text-center min-w-0">
                          <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">Infractions</span>
                          <span className="text-[15px] font-bold text-slate-900 tabular-nums mt-0.5">
                            {infractionsPanel.totals.infractions.toLocaleString('fr-FR')}
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-2 py-2 flex flex-col items-center justify-center text-center min-w-0">
                          <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">Contrevenants</span>
                          <span className="text-[15px] font-bold text-slate-900 tabular-nums mt-0.5">
                            {infractionsPanel.totals.contrevenants.toLocaleString('fr-FR')}
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-2 py-2 flex flex-col items-center justify-center text-center min-w-0">
                          <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">Transaction</span>
                          <span
                            className={`${recetteFontSizeClass} font-bold text-[#0b5d3f] tabular-nums mt-0.5 whitespace-nowrap leading-tight`}
                            title={`${recetteFormatted} FCFA`}
                          >
                            {recetteFormatted}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Pied de carte avec lien centré "Voir le détail des infractions" */}
              <div className="border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={() => setInfractionsDetailOpen((v) => !v)}
                  className="w-full px-4 py-2.5 text-xs font-semibold text-[#0b5d3f] hover:text-[#094c33] hover:bg-emerald-50/50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  {infractionsDetailOpen ? (
                    <>
                      <span>Masquer le détail</span>
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    </>
                  ) : (
                    <>
                      <span>Voir le détail des infractions</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      {/* QUICK SMS MODAL */}
      {quickSmsData && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' }}>
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', width: '90%', maxWidth: '400px', boxShadow: '0 10px 25px rgba(0,0,0,0.2)' }}>
            <h3 style={{ margin: '0 0 15px 0', fontSize: '16px', color: '#1e293b' }}>
              Message interne rapide
            </h3>
            <div style={{ marginBottom: '15px', fontSize: '13px', color: '#475569' }}>
              <strong>Destinataire :</strong> {quickSmsData.name} {quickSmsData.phone ? `(${quickSmsData.phone})` : ''}
            </div>
            <textarea
              autoFocus
              value={quickSmsText}
              onChange={(e) => setQuickSmsText(e.target.value)}
              placeholder="Saisissez votre message..."
              style={{ width: '100%', height: '100px', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', resize: 'none', fontSize: '14px', outline: 'none' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '15px' }}>
              <button 
                onClick={() => setQuickSmsData(null)}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', color: '#475569', cursor: 'pointer', fontWeight: 500 }}
              >
                Annuler
              </button>
              <button 
                disabled={sendingQuickSms || !quickSmsText.trim()}
                onClick={async () => {
                  setSendingQuickSms(true);
                  try {
                    const formData = new FormData();
                    formData.append("recipient", quickSmsData.id);
                    formData.append("subject", "Message rapide depuis la carte");
                    formData.append("content", quickSmsText.trim());
                    const { authenticatedFetch } = await import('@/lib/authenticatedFetch');
                    const res = await authenticatedFetch('/api/messages/', {
                      method: 'POST',
                      body: formData,
                    });
                    if (!res.ok) throw new Error("Erreur d'envoi");
                    const { toast } = await import('@/hooks/use-toast');
                    toast({ title: "Message envoyé avec succès", description: `À ${quickSmsData.name}` });
                    setQuickSmsData(null);
                  } catch (e) {
                    const { toast } = await import('@/hooks/use-toast');
                    toast({ title: "Erreur d'envoi", description: "Impossible d'envoyer le message.", variant: "destructive" });
                  } finally {
                    setSendingQuickSms(false);
                  }
                }}
                style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#0284c7', color: 'white', cursor: sendingQuickSms || !quickSmsText.trim() ? 'not-allowed' : 'pointer', fontWeight: 500, opacity: sendingQuickSms || !quickSmsText.trim() ? 0.6 : 1 }}
              >
                {sendingQuickSms ? "Envoi..." : "Envoyer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const MapPage: React.FC = () => {
  const { user } = useAuth();
  if (String(user?.role || '').toLowerCase() === 'amodiataire') {
    return <AmodiataireMapView />;
  }
  return <FullMapPage />;
};

export default MapPage;
