import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/api";
import { resolveApiUrl } from "@/utils/environment";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Info,
  BookOpen,
  X,
  MapPin,
  HelpCircle,
  MessageSquare,
  List,
  Map as MapIcon,
  CheckCircle2,
  Clock,
  Navigation,
  Phone,
  Camera,
  Mic,
  Maximize2,
  LocateFixed,
  Play,
  RotateCcw,
} from "lucide-react";
import {
  FireIcon,
  PoachingIcon,
  WoodTrafficIcon,
  DefrichementIcon,
  EmpietementIcon,
  SpotrepIcon,
} from "@/components/icons/AlertNatureIcons";
import { useLocation } from "wouter";
import AgentTopHeader from "@/components/layout/AgentTopHeader";
import LicenseDialog from "@/components/layout/LicenseDialog";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { getMessagingDomaineQueryParam } from "@/utils/messagingDomain";
import { filterAlertsForSupervisor } from "@/utils/alertZoneScope";
import { departmentsByRegion } from "@/lib/constants";
import { useToast } from "@/hooks/use-toast";
import {
  ALERT_RESOLUTION_PRESETS,
  getAlertStatusMeta,
  normalizeAlertTreatmentStatus,
  type AlertTreatmentStatus,
} from "@/utils/alertStatus";
import { format, formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";

const ALL_ALERT_TYPES = [
  "Feux de brousse",
  "Braconnage",
  "Coupe de bois",
  "Défrichement",
  "Empiètement",
  "SPOTREP",
  "Autre",
];

const TYPE_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  "Feux de brousse": { bg: "bg-orange-50", text: "text-orange-800", border: "border-orange-200" },
  Braconnage: { bg: "bg-red-50", text: "text-red-800", border: "border-red-200" },
  "Coupe de bois": { bg: "bg-amber-50", text: "text-amber-800", border: "border-amber-200" },
  "Défrichement": { bg: "bg-emerald-50", text: "text-emerald-800", border: "border-emerald-200" },
  "Empiètement": { bg: "bg-purple-50", text: "text-purple-800", border: "border-purple-200" },
  SPOTREP: { bg: "bg-cyan-50", text: "text-cyan-800", border: "border-cyan-200" },
  Autre: { bg: "bg-slate-50", text: "text-slate-700", border: "border-slate-200" },
};

const MONTH_NAMES = [
  "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
];

const TypeIcon: React.FC<{ name: string; size?: number }> = ({ name, size = 18 }) => {
  const n = (name || "").toLowerCase();
  if (n.includes("feu") || n.includes("brousse")) return <FireIcon size={size} />;
  if (n.includes("braconn")) return <PoachingIcon size={size} />;
  if (n.includes("coupe") || n.includes("bois") || n.includes("trafic")) return <WoodTrafficIcon size={size} />;
  if (n.includes("defriche") || n.includes("défriche")) return <DefrichementIcon size={size} />;
  if (n.includes("empiete") || n.includes("empiète")) return <EmpietementIcon size={size} />;
  if (n.includes("spotrep")) return <SpotrepIcon size={size} />;
  return <HelpCircle className="h-4 w-4 text-slate-400" />;
};

function formatNatureLabel(nature?: string | null, title?: string | null): string {
  const norm = (nature || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/_/g, " ");
  if (norm.includes("feu") || norm.includes("brousse")) return "Feux de brousse";
  if (norm.includes("braconn")) return "Braconnage";
  if (norm.includes("coupe") || norm.includes("bois") || norm.includes("trafic")) return "Coupe de bois";
  if (norm.includes("defriche")) return "Défrichement";
  if (norm.includes("empiete")) return "Empiètement";
  if (norm.includes("spotrep")) return "SPOTREP";
  if (title && title.trim() && !title.toLowerCase().startsWith("alerte autre")) return title.trim();
  return "Information / Autre";
}

function formatLocationSummary(alert: any): string {
  const parts = [alert?.localite, alert?.commune, alert?.departement, alert?.region]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  if (parts.length === 0) return "Localisation GPS";
  return Array.from(new Set(parts)).slice(0, 3).join(" - ");
}

function formatSenderSummary(alert: any): string {
  const s = alert?.sender || {};
  const name = [s.first_name, s.last_name].filter(Boolean).join(" ").trim() || s.username || "Agent";
  return s.grade ? `${s.grade} ${name}` : name;
}

function buildAttachmentUrl(path?: string | null): string | null {
  if (!path) return null;
  const base = resolveApiUrl(`/api/alerts/attachment/${encodeURIComponent(path)}`);
  try {
    const token = localStorage.getItem("token");
    return token ? `${base}?token=${encodeURIComponent(token)}` : base;
  } catch {
    return base;
  }
}

interface SupervisorLiveMapProps {
  alerts: any[];
  selectedAlertId: number | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  visible: boolean;
  onSelectMarker: (alert: any) => void;
  onOpenFullMap: () => void;
}

function SupervisorLiveMap({
  alerts,
  selectedAlertId,
  focusTarget,
  visible,
  onSelectMarker,
  onOpenFullMap,
}: SupervisorLiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterRef = useRef<any>(null);
  const osmLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const hasFittedInitialRef = useRef(false);
  const onSelectMarkerRef = useRef(onSelectMarker);
  onSelectMarkerRef.current = onSelectMarker;

  const [useSatellite, setUseSatellite] = useState(true);

  // Initialiser la carte une seule fois
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      zoomControl: false,
      attributionControl: false,
    }).setView([14.4974, -14.4524], 7);

    L.control.zoom({ position: "topright" }).addTo(map);

    // Couche locale hors-ligne de base
    L.tileLayer("/tiles/osm/{z}/{x}/{y}.png", {
      minZoom: 5,
      maxNativeZoom: 9,
      maxZoom: 18,
      zIndex: 1,
    }).addTo(map);

    const osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      minZoom: 5,
      maxZoom: 18,
      zIndex: 2,
      crossOrigin: true,
    });
    const satelliteLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        minZoom: 5,
        maxZoom: 17,
        zIndex: 2,
        crossOrigin: true,
      }
    );

    osmLayerRef.current = osmLayer;
    satelliteLayerRef.current = satelliteLayer;
    satelliteLayer.addTo(map);

    const clusterGroup = (L as any).markerClusterGroup({
      maxClusterRadius: 38,
      disableClusteringAtZoom: 16,
      showCoverageOnHover: false,
      iconCreateFunction: (cluster: any) => {
        const count = cluster.getChildCount();
        const children = cluster.getAllChildMarkers?.() || [];
        const hasNew = children.some((m: any) => m?.options?._status === "nouvelle");
        const hasInProgress = children.some((m: any) => m?.options?._status === "en_cours");
        const bg = hasNew
          ? "rgba(220, 38, 38, 0.92)"
          : hasInProgress
            ? "rgba(37, 99, 235, 0.92)"
            : "rgba(5, 150, 105, 0.92)";
        return L.divIcon({
          html: `<div style="background:${bg};width:32px;height:32px;border-radius:9999px;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:12px;">${count}</div>`,
          className: "supervisor-cluster-icon",
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        });
      },
    });
    map.addLayer(clusterGroup);

    mapRef.current = map;
    clusterRef.current = clusterGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
      hasFittedInitialRef.current = false;
    };
  }, []);

  // Bascule Plan / Satellite
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (useSatellite) {
      if (osmLayerRef.current && map.hasLayer(osmLayerRef.current)) map.removeLayer(osmLayerRef.current);
      if (satelliteLayerRef.current && !map.hasLayer(satelliteLayerRef.current)) satelliteLayerRef.current.addTo(map);
    } else {
      if (satelliteLayerRef.current && map.hasLayer(satelliteLayerRef.current)) map.removeLayer(satelliteLayerRef.current);
      if (osmLayerRef.current && !map.hasLayer(osmLayerRef.current)) osmLayerRef.current.addTo(map);
    }
  }, [useSatellite]);

  // Recalculer la taille dès que l'onglet Carte devient visible
  useEffect(() => {
    if (!visible || !mapRef.current) return;
    const t = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 100);
    return () => clearTimeout(t);
  }, [visible]);

  // Synchroniser les marqueurs selon le statut et les filtres
  useEffect(() => {
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!map || !cluster) return;

    cluster.clearLayers();
    const bounds: [number, number][] = [];

    for (const alert of alerts) {
      const lat = Number(alert?.lat);
      const lon = Number(alert?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const status = normalizeAlertTreatmentStatus(alert?.treatmentStatus);
      const meta = getAlertStatusMeta(status);
      const isSelected = selectedAlertId !== null && Number(alert.id) === Number(selectedAlertId);
      const size = isSelected ? 22 : 16;
      const ring = isSelected ? "0 0 0 4px rgba(15, 23, 42, 0.35)" : "0 2px 6px rgba(0,0,0,0.35)";

      const marker = L.marker([lat, lon], {
        icon: L.divIcon({
          className: "supervisor-alert-marker",
          html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${meta.markerColor};border:2.5px solid #fff;box-shadow:${ring};display:flex;align-items:center;justify-content:center;"><div style="width:5px;height:5px;border-radius:9999px;background:rgba(255,255,255,0.9);"></div></div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
        ...( { _status: status } as any ),
      });

      marker.on("click", () => {
        onSelectMarkerRef.current(alert);
      });

      cluster.addLayer(marker);
      bounds.push([lat, lon]);
    }

    if (!hasFittedInitialRef.current && bounds.length > 0) {
      hasFittedInitialRef.current = true;
      if (bounds.length === 1) {
        map.setView(bounds[0], 13);
      } else {
        try {
          map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 13 });
        } catch {}
      }
    }
  }, [alerts, selectedAlertId]);

  // Centrer sur une alerte ciblée
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.flyTo([focusTarget.lat, focusTarget.lon], 14, { duration: 0.55 });
  }, [focusTarget]);

  const handleRecenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = alerts
      .map((a) => [Number(a?.lat), Number(a?.lon)] as [number, number])
      .filter(([la, lo]) => Number.isFinite(la) && Number.isFinite(lo));
    if (pts.length === 0) {
      map.setView([14.4974, -14.4524], 7);
    } else if (pts.length === 1) {
      map.setView(pts[0], 13);
    } else {
      try {
        map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 13 });
      } catch {}
    }
  }, [alerts]);

  return (
    <div className="relative h-full w-full min-h-[260px] overflow-hidden bg-slate-200">
      <div ref={containerRef} className="h-full w-full z-0" />

      {/* Contrôles compacts en haut à gauche (laisse le bas libre pour la carte résumé) */}
      <div className="absolute top-2.5 left-2.5 z-[420] flex flex-wrap items-center gap-1.5 max-w-[calc(100%-3.5rem)]">
        <div className="inline-flex rounded-lg bg-white/95 p-0.5 shadow-md border border-slate-200 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => setUseSatellite(false)}
            className={`rounded-md px-2 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
              !useSatellite ? "bg-emerald-700 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Plan
          </button>
          <button
            type="button"
            onClick={() => setUseSatellite(true)}
            className={`rounded-md px-2 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
              useSatellite ? "bg-emerald-700 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Satellite
          </button>
        </div>

        <button
          type="button"
          onClick={handleRecenter}
          title="Recadrer sur les alertes"
          className="inline-flex items-center gap-1 rounded-lg bg-white/95 px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-md border border-slate-200 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <LocateFixed className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span className="hidden sm:inline">Recadrer</span>
        </button>

        <button
          type="button"
          onClick={onOpenFullMap}
          title="Ouvrir la carte complète"
          className="inline-flex items-center gap-1 rounded-lg bg-white/95 px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-md border border-slate-200 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Maximize2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span className="hidden sm:inline">Plein écran</span>
        </button>
      </div>

      {/* Légende compacte des 3 statuts en bas à gauche (quand aucune carte résumé n'est ouverte) */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[410] inline-flex items-center gap-2.5 rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-semibold text-slate-700 shadow border border-slate-200 backdrop-blur-sm">
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
          Nouvelle
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
          En cours
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
          Résolue
        </span>
      </div>
    </div>
  );
}

export default function SupervisorPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Vue mobile/tablette ('alerts' par défaut au pouce) + filtres
  const [activeView, setActiveView] = useState<"alerts" | "map">("alerts");
  const [statusFilter, setStatusFilter] = useState<"all" | AlertTreatmentStatus>("all");

  // Sélection carte & modale détail
  const [mapPreviewAlertId, setMapPreviewAlertId] = useState<number | null>(null);
  const [detailAlertId, setDetailAlertId] = useState<number | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; ts: number } | null>(null);

  // Bloc rapide de clôture (Résolue)
  const [showResolveBox, setShowResolveBox] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [photoZoomUrl, setPhotoZoomUrl] = useState<string | null>(null);

  // Modales existantes conservées (Carnet de suivi + Licence)
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [showLicense, setShowLicense] = useState(false);
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [timePeriod, setTimePeriod] = useState<"week" | "month" | "year" | "all">("all");

  // Garantir que le domaine actif reste ALERTE tant qu'on est sur l'accueil Superviseur Alerte
  useEffect(() => {
    try {
      localStorage.setItem("domain", "ALERTE");
    } catch {}
  }, []);

  // Charger les alertes de la circonscription du superviseur
  const alertsQueryKey = useMemo(
    () => ["supervisor-all-alerts", user?.id, user?.region, user?.departement, user?.commune, user?.arrondissement],
    [user?.id, user?.region, user?.departement, user?.commune, user?.arrondissement]
  );

  const { data: allReceivedAlerts = [], isLoading: isLoadingAlerts } = useQuery({
    queryKey: alertsQueryKey,
    queryFn: async () => {
      try {
        const res = await apiRequest<any[]>("GET", "/alerts/map");
        if (!res.ok) return [];
        const allAlerts = Array.isArray(res.data) ? res.data : [];
        return filterAlertsForSupervisor(allAlerts, user || {});
      } catch (e) {
        if (import.meta.env.DEV) console.warn("[SCODI-DEBUG] Silenced error", e);
        return [];
      }
    },
    enabled: !!user,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });

  // Compteur SMS non lus
  const { data: unreadMsgCount } = useQuery({
    queryKey: ["messages-unread-count-supervisor-home"],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch(`/api/messages/unread-count?${getMessagingDomaineQueryParam()}`);
        if (!res.ok) return { total: 0 };
        return await res.json();
      } catch {
        return { total: 0 };
      }
    },
    enabled: !!user,
    refetchInterval: 8_000,
    refetchOnWindowFocus: true,
  });
  const unreadMessages = unreadMsgCount?.total ?? 0;

  // Mutation de changement de statut (Nouvelle -> En cours -> Résolue)
  const updateStatusMutation = useMutation({
    mutationFn: async (vars: { alertId: number; status: AlertTreatmentStatus; note?: string }) => {
      const res = await apiRequest<any>("PATCH", `/alerts/${vars.alertId}/status`, {
        status: vars.status,
        note: vars.note ?? undefined,
      });
      if (!res.ok) {
        throw new Error(res.error || "Impossible de mettre à jour le statut de l'alerte.");
      }
      return res.data;
    },
    onSuccess: (data, vars) => {
      queryClient.setQueryData<any[]>(alertsQueryKey, (prev) =>
        Array.isArray(prev)
          ? prev.map((a) =>
              Number(a.id) === Number(vars.alertId)
                ? {
                    ...a,
                    treatmentStatus: data?.treatmentStatus ?? vars.status,
                    treatedByUserId: data?.treatedByUserId ?? null,
                    treatedByName: data?.treatedByName ?? null,
                    treatedAt: data?.treatedAt ?? null,
                    resolutionNote: data?.resolutionNote ?? null,
                    isRead: true,
                  }
                : a
            )
          : prev
      );
      queryClient.invalidateQueries({ queryKey: alertsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
      queryClient.invalidateQueries({ queryKey: ["/api/alerts"] });
      setShowResolveBox(false);
      setResolutionNote("");
      const meta = getAlertStatusMeta(vars.status);
      toast({
        title: `Statut : ${meta.label}`,
        description:
          vars.status === "resolue" && vars.note
            ? `Alerte clôturée (${vars.note}).`
            : `L'alerte est maintenant marquée "${meta.label}".`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Mise à jour du statut impossible.",
        variant: "destructive",
      });
    },
  });

  // Données administratives pour la modale Carnet de suivi (chargées uniquement à l'ouverture de la modale)
  const { data: departementsGeoJSON } = useQuery({
    queryKey: ["/api/departements"],
    queryFn: async () => {
      try {
        const res = await apiRequest<any>("GET", "/departements");
        return res.ok ? res.data : null;
      } catch {
        return null;
      }
    },
    enabled: !!user && showStatsModal,
  });

  const { data: arrondissementsGeoJSON } = useQuery({
    queryKey: ["/api/arrondissements"],
    queryFn: async () => {
      try {
        const res = await apiRequest<any>("GET", "/arrondissements");
        return res.ok ? res.data : null;
      } catch {
        return null;
      }
    },
    enabled: !!user && showStatsModal,
  });

  const { data: communesGeoJSON } = useQuery({
    queryKey: ["/api/communes-with-arr"],
    queryFn: async () => {
      try {
        const res = await apiRequest<any>("GET", "/communes?withArrondissement=true");
        return res.ok ? res.data : null;
      } catch {
        return null;
      }
    },
    enabled: !!user && showStatsModal,
  });

  const adminScope = useMemo(() => {
    if (user?.commune) return { level: "commune", name: user.commune };
    if (user?.arrondissement) return { level: "arrondissement", name: user.arrondissement };
    if (user?.departement) return { level: "departement", name: user.departement };
    if (user?.region) return { level: "region", name: user.region };
    return { level: "none", name: "" };
  }, [user]);

  // Compteurs par statut
  const statusCounts = useMemo(() => {
    let nouvelle = 0;
    let en_cours = 0;
    let resolue = 0;
    for (const a of allReceivedAlerts) {
      const s = normalizeAlertTreatmentStatus(a?.treatmentStatus);
      if (s === "en_cours") en_cours += 1;
      else if (s === "resolue") resolue += 1;
      else nouvelle += 1;
    }
    return { total: allReceivedAlerts.length, nouvelle, en_cours, resolue };
  }, [allReceivedAlerts]);

  // Liste filtrée selon la puce de statut active
  const visibleAlerts = useMemo(() => {
    if (statusFilter === "all") return allReceivedAlerts;
    return allReceivedAlerts.filter(
      (a: any) => normalizeAlertTreatmentStatus(a?.treatmentStatus) === statusFilter
    );
  }, [allReceivedAlerts, statusFilter]);

  const mapPreviewAlert = useMemo(
    () =>
      mapPreviewAlertId !== null
        ? allReceivedAlerts.find((a: any) => Number(a.id) === Number(mapPreviewAlertId)) || null
        : null,
    [allReceivedAlerts, mapPreviewAlertId]
  );

  const detailAlert = useMemo(
    () =>
      detailAlertId !== null
        ? allReceivedAlerts.find((a: any) => Number(a.id) === Number(detailAlertId)) || null
        : null,
    [allReceivedAlerts, detailAlertId]
  );

  const openAlertDetails = useCallback((alert: any) => {
    if (!alert) return;
    setDetailAlertId(Number(alert.id));
    setShowResolveBox(false);
    setResolutionNote("");
    const lat = Number(alert.lat);
    const lon = Number(alert.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      setFocusTarget({ lat, lon, ts: Date.now() });
    }
    if (!alert.isRead) {
      void apiRequest("PATCH", `/alerts/${alert.id}/read`).catch(() => {});
    }
  }, []);

  const focusAlertOnMap = useCallback((alert: any) => {
    if (!alert) return;
    const lat = Number(alert.lat);
    const lon = Number(alert.lon);
    setDetailAlertId(null);
    setShowResolveBox(false);
    setMapPreviewAlertId(Number(alert.id));
    setActiveView("map");
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      setFocusTarget({ lat, lon, ts: Date.now() });
    }
  }, []);

  // --- Statistiques pour le Carnet de suivi (modale existante préservée) ---
  const normEqual = (a: string | null | undefined, b: string | null | undefined) => {
    const norm = (s: string) =>
      (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return norm(a || "") === norm(b || "");
  };

  const periodLabel = useMemo(() => {
    const parts: string[] = [];
    if (monthFilter === "current") parts.push("Mois en cours");
    else if (monthFilter !== "all") parts.push(MONTH_NAMES[parseInt(monthFilter, 10)] || "");
    else parts.push("Tout l'historique");
    if (timePeriod === "week") parts.push("Semaine");
    else if (timePeriod === "month") parts.push("Mois");
    else if (timePeriod === "year") parts.push("Année");
    return parts.join(" & ");
  }, [monthFilter, timePeriod]);

  const subEntityTitle = useMemo(() => {
    switch (adminScope.level) {
      case "region":
        return "Alertes par Département";
      case "departement":
        return "Alertes par Arrondissement & Commune";
      case "arrondissement":
        return "Alertes par Commune";
      case "commune":
        return "Alertes par Localité";
      default:
        return "Alertes par Zone";
    }
  }, [adminScope.level]);

  const subtitleLabel = useMemo(() => {
    const levelName =
      adminScope.level === "region"
        ? "Région"
        : adminScope.level === "departement"
          ? "Département"
          : adminScope.level === "arrondissement"
            ? "Arrondissement"
            : adminScope.level === "commune"
              ? "Commune"
              : "Circonscription";
    return `${levelName} ${adminScope.name || "nationale"} - ${periodLabel}`;
  }, [adminScope, periodLabel]);

  const statsFilteredAlerts = useMemo(() => {
    let list = allReceivedAlerts || [];
    if (monthFilter !== "all") {
      const now = new Date();
      const currentYear = now.getFullYear();
      list = list.filter((a: any) => {
        if (!a.created_at) return false;
        const d = new Date(a.created_at);
        if (isNaN(d.getTime())) return false;
        if (monthFilter === "current") {
          return d.getFullYear() === currentYear && d.getMonth() === now.getMonth();
        }
        return d.getFullYear() === currentYear && d.getMonth() === parseInt(monthFilter, 10);
      });
    }
    if (timePeriod !== "all") {
      const now = new Date();
      list = list.filter((a: any) => {
        if (!a.created_at) return false;
        const d = new Date(a.created_at);
        if (isNaN(d.getTime())) return false;
        const diffDays = Math.ceil(Math.abs(now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
        if (timePeriod === "week") return diffDays <= 7;
        if (timePeriod === "month") return diffDays <= 30;
        if (timePeriod === "year") return diffDays <= 365;
        return true;
      });
    }
    return list;
  }, [allReceivedAlerts, monthFilter, timePeriod]);

  const stats = useMemo(() => {
    const alerts = statsFilteredAlerts || [];
    const normalizeNature = (nat: string) => {
      const norm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
      const cleanedNorm = norm(nat).replace(/_/g, " ");
      if (cleanedNorm.includes("trafic") || cleanedNorm === "trafic bois" || cleanedNorm.includes("coupe")) {
        return "Coupe de bois";
      }
      const found = ALL_ALERT_TYPES.find((t) => norm(t) === cleanedNorm);
      if (found) return found;
      return (nat || "Autre").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    };

    const typeCounts: Record<string, number> = {};
    ALL_ALERT_TYPES.forEach((t) => {
      typeCounts[t] = 0;
    });
    alerts.forEach((a: any) => {
      const key = normalizeNature(a.nature);
      typeCounts[key] = (typeCounts[key] || 0) + 1;
    });
    const typeStats = ALL_ALERT_TYPES.map((name) => ({ name, count: typeCounts[name] || 0 }));
    Object.entries(typeCounts).forEach(([name, count]) => {
      if (!ALL_ALERT_TYPES.includes(name) && count > 0) typeStats.push({ name, count });
    });

    let subEntities: { key: string; label: string; type: string }[] = [];
    const { level, name } = adminScope;

    if (level === "region") {
      const normRegionKey = (name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const regionDepts = departmentsByRegion[normRegionKey as keyof typeof departmentsByRegion] || [];
      subEntities = regionDepts.map((d) => ({
        key: d.value.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
        label: d.value.toUpperCase(),
        type: "Département",
      }));
    } else if (level === "departement") {
      const deptFeature = departementsGeoJSON?.features?.find((f: any) => normEqual(f.properties?.nom, name));
      const deptId = deptFeature?.properties?.id;
      if (deptId !== undefined) {
        const subArr = (arrondissementsGeoJSON?.features || [])
          .filter((f: any) => Number(f.properties?.departement_id) === Number(deptId))
          .map((f: any) => ({
            key: (f.properties?.nom || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
            label: (f.properties?.nom || "").toUpperCase() + " (Arr.)",
            type: "Arrondissement",
          }));
        const subCom = (communesGeoJSON?.features || [])
          .filter((f: any) => Number(f.properties?.departement_id) === Number(deptId))
          .map((f: any) => ({
            key: (f.properties?.nom || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
            label: (f.properties?.nom || "").toUpperCase() + " (Com.)",
            type: "Commune",
          }));
        subEntities = [...subArr, ...subCom];
      }
    } else if (level === "arrondissement") {
      subEntities = (communesGeoJSON?.features || [])
        .filter((f: any) => normEqual(f.properties?.arrondissement_nom, name))
        .map((f: any) => ({
          key: (f.properties?.nom || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
          label: (f.properties?.nom || "").toUpperCase(),
          type: "Commune",
        }));
    } else if (level === "commune") {
      subEntities = Array.from(
        new Set(
          alerts
            .filter((a: any) => normEqual(a.commune, name) && a.localite)
            .map((a: any) => a.localite.toUpperCase())
        )
      ).map((locName) => ({
        key: locName.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
        label: locName,
        type: "Localité",
      }));
    }

    const subEntityData: Record<string, { label: string; type: string; count: number; types: Record<string, number> }> = {};
    subEntities.forEach((ent) => {
      subEntityData[ent.key] = { label: ent.label, type: ent.type, count: 0, types: {} };
      ALL_ALERT_TYPES.forEach((t) => {
        subEntityData[ent.key].types[t] = 0;
      });
    });

    alerts.forEach((a: any) => {
      let entKey = "";
      let entLabel = "";
      let entType = "";
      if (level === "region") {
        const rawDept = a.departement || "Non défini";
        entKey = rawDept.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        entLabel = rawDept.toUpperCase();
        entType = "Département";
      } else if (level === "departement") {
        if (a.commune) {
          entKey = a.commune.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
          entLabel = a.commune.toUpperCase() + " (Com.)";
          entType = "Commune";
        } else if (a.arrondissement) {
          entKey = a.arrondissement.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
          entLabel = a.arrondissement.toUpperCase() + " (Arr.)";
          entType = "Arrondissement";
        } else {
          entKey = "NON_DEFINI";
          entLabel = "Non défini";
          entType = "Inconnu";
        }
      } else if (level === "arrondissement") {
        const rawCom = a.commune || "Non défini";
        entKey = rawCom.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        entLabel = rawCom.toUpperCase();
        entType = "Commune";
      } else if (level === "commune") {
        const rawLoc = a.localite || "Non défini";
        entKey = rawLoc.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        entLabel = rawLoc;
        entType = "Localité";
      }
      if (entKey) {
        if (!subEntityData[entKey]) {
          subEntityData[entKey] = { label: entLabel, type: entType, count: 0, types: {} };
          ALL_ALERT_TYPES.forEach((t) => {
            subEntityData[entKey].types[t] = 0;
          });
        }
        subEntityData[entKey].count += 1;
        const natureKey = normalizeNature(a.nature);
        subEntityData[entKey].types[natureKey] = (subEntityData[entKey].types[natureKey] || 0) + 1;
      }
    });

    const subEntityStats = Object.entries(subEntityData)
      .map(([key, data]) => ({
        key,
        name: data.label,
        type: data.type,
        count: data.count,
        types: ALL_ALERT_TYPES.map((t) => ({ name: t, count: data.types[t] || 0 })),
      }))
      .sort((a, b) => b.count - a.count);

    return { typeStats, subEntityStats, totalAlerts: alerts.length };
  }, [statsFilteredAlerts, adminScope, departementsGeoJSON, arrondissementsGeoJSON, communesGeoJSON]);

  const filterChips: {
    key: "all" | AlertTreatmentStatus;
    label: string;
    count: number;
    dot?: string;
    activeClass: string;
  }[] = [
    {
      key: "all",
      label: "Toutes",
      count: statusCounts.total,
      activeClass: "bg-slate-800 text-white border-slate-800",
    },
    {
      key: "nouvelle",
      label: "Nouvelles",
      count: statusCounts.nouvelle,
      dot: "bg-red-500",
      activeClass: "bg-red-600 text-white border-red-600",
    },
    {
      key: "en_cours",
      label: "En cours",
      count: statusCounts.en_cours,
      dot: "bg-blue-600",
      activeClass: "bg-blue-600 text-white border-blue-600",
    },
    {
      key: "resolue",
      label: "Résolues",
      count: statusCounts.resolue,
      dot: "bg-emerald-600",
      activeClass: "bg-emerald-700 text-white border-emerald-700",
    },
  ];

  const detailStatus = detailAlert ? normalizeAlertTreatmentStatus(detailAlert.treatmentStatus) : "nouvelle";
  const detailStatusMeta = getAlertStatusMeta(detailStatus);
  const detailImageUrl = buildAttachmentUrl(detailAlert?.imagePath);
  const detailAudioUrl = buildAttachmentUrl(detailAlert?.audioPath);

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-slate-50 max-w-full">
      <AgentTopHeader />

      {/* Barre de contrôle sobre & compacte (mobile-first) */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-3 py-2 space-y-2 z-20">
        {/* Ligne 1 : Sélecteur Alertes/Carte (mobile/tablette) + Accès rapides SMS/Suivi/Info */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 lg:hidden shrink-0">
            <button
              type="button"
              onClick={() => setActiveView("alerts")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                activeView === "alerts"
                  ? "bg-emerald-700 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <List className="h-3.5 w-3.5 shrink-0" />
              <span>Alertes</span>
              <span
                className={`rounded-full px-1.5 py-0 text-[10px] font-extrabold ${
                  activeView === "alerts" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                }`}
              >
                {visibleAlerts.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView("map")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                activeView === "map"
                  ? "bg-emerald-700 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5 shrink-0" />
              <span>Carte</span>
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              Suivi des alertes
            </h2>
            {adminScope.name && (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                {adminScope.name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem("domain", "ALERTE");
                } catch {}
                setLocation("/sms");
              }}
              className="relative inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
              title="Messagerie SMS"
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
              <span>SMS</span>
              {unreadMessages > 0 && (
                <span className="rounded-full bg-red-600 px-1.5 py-0 text-[10px] font-bold text-white leading-4">
                  {unreadMessages > 99 ? "99+" : unreadMessages}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowStatsModal(true)}
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 bg-white text-emerald-700 hover:bg-emerald-50 shrink-0 transition-colors"
              title="Carnet de suivi"
            >
              <BookOpen className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowLicense(true)}
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 shrink-0 transition-colors"
              title="Informations SCoDi"
            >
              <Info className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Ligne 2 : 4 filtres rapides par statut (1 tap au pouce, filtre liste + carte) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {filterChips.map((chip) => {
            const isActive = statusFilter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => {
                  setStatusFilter(chip.key);
                  setMapPreviewAlertId(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? chip.activeClass
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {chip.dot && (
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isActive ? "bg-white" : chip.dot
                    }`}
                  />
                )}
                <span>{chip.label}</span>
                <span
                  className={`rounded-full px-1.5 text-[10px] font-bold ${
                    isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Espace principal calé au viewport (au-dessus de la barre basse h-16) */}
      <div className="flex-1 min-h-0 overflow-hidden pb-16 lg:grid lg:grid-cols-12 lg:gap-3 lg:p-3">
        {/* Colonne Liste des alertes */}
        <div
          className={`${
            activeView === "alerts" ? "flex" : "hidden"
          } lg:flex lg:col-span-5 flex-col min-h-0 h-full overflow-hidden lg:rounded-xl lg:border lg:border-slate-200 lg:bg-white`}
        >
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2.5 sm:p-3 space-y-2">
            {isLoadingAlerts ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Chargement des alertes...
              </div>
            ) : visibleAlerts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center">
                <AlertTriangle className="mx-auto h-7 w-7 text-slate-300 mb-2" />
                <p className="text-sm font-semibold text-slate-700">
                  Aucune alerte dans cette catégorie
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {statusFilter === "all"
                    ? "Les signalements de votre circonscription apparaîtront ici en temps réel."
                    : "Changez le filtre ci-dessus pour voir les autres alertes."}
                </p>
              </div>
            ) : (
              visibleAlerts.map((alert: any) => {
                const status = normalizeAlertTreatmentStatus(alert.treatmentStatus);
                const statusMeta = getAlertStatusMeta(status);
                const natureLabel = formatNatureLabel(alert.nature, alert.title);
                const locationLabel = formatLocationSummary(alert);
                const senderLabel = formatSenderSummary(alert);
                const created = alert.created_at ? new Date(alert.created_at) : null;
                const timeAgo =
                  created && !isNaN(created.getTime())
                    ? formatDistanceToNow(created, { addSuffix: true, locale: fr })
                    : "";
                const shortDate =
                  created && !isNaN(created.getTime())
                    ? format(created, "dd/MM HH:mm", { locale: fr })
                    : "";
                const isSelected =
                  Number(detailAlertId) === Number(alert.id) ||
                  Number(mapPreviewAlertId) === Number(alert.id);

                return (
                  <div
                    key={alert.id}
                    onClick={() => openAlertDetails(alert)}
                    className={`rounded-xl border bg-white p-3 transition-all cursor-pointer active:scale-[0.99] ${
                      isSelected
                        ? "border-emerald-500 ring-1 ring-emerald-500/30 shadow-sm"
                        : "border-slate-200/90 hover:border-slate-300 shadow-2xs"
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50">
                        <TypeIcon name={natureLabel} size={18} />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <p className="text-[13px] font-bold text-slate-900 truncate">
                            {natureLabel}
                          </p>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 ${statusMeta.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                            {statusMeta.label}
                          </span>
                        </div>

                        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-600 truncate">
                          <MapPin className="h-3 w-3 shrink-0 text-emerald-700" />
                          <span className="truncate">{locationLabel}</span>
                        </p>

                        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                          <span className="truncate max-w-[60%] font-medium text-slate-600">
                            {senderLabel}
                          </span>
                          <span className="whitespace-nowrap shrink-0">
                            {timeAgo ? `${timeAgo}` : shortDate}
                          </span>
                        </div>

                        {(alert.resolutionNote || alert.imagePath || alert.audioPath) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {alert.resolutionNote && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 max-w-full truncate">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                <span className="truncate">{alert.resolutionNote}</span>
                              </span>
                            )}
                            {alert.imagePath && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 shrink-0">
                                <Camera className="h-3 w-3" />
                                Photo
                              </span>
                            )}
                            {alert.audioPath && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 shrink-0">
                                <Mic className="h-3 w-3" />
                                Audio
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Colonne Carte interactive en direct */}
        <div
          className={`${
            activeView === "map" ? "block" : "hidden"
          } lg:block lg:col-span-7 relative h-full min-h-0 overflow-hidden lg:rounded-xl lg:border lg:border-slate-200`}
        >
          <SupervisorLiveMap
            alerts={visibleAlerts}
            selectedAlertId={detailAlertId ?? mapPreviewAlertId}
            focusTarget={focusTarget}
            visible={activeView === "map" || (typeof window !== "undefined" && window.innerWidth >= 1024)}
            onSelectMarker={(alert) => {
              setMapPreviewAlertId(Number(alert.id));
            }}
            onOpenFullMap={() => {
              try {
                localStorage.setItem("domain", "ALERTE");
              } catch {}
              setLocation("/map");
            }}
          />

          {/* Carte résumé flottante façon Google Maps au tap sur un marqueur */}
          {mapPreviewAlert && (
            <div className="absolute bottom-3 left-3 right-3 z-[450] mx-auto max-w-md rounded-xl border border-slate-200 bg-white/98 p-3 shadow-xl backdrop-blur-sm">
              {(() => {
                const status = normalizeAlertTreatmentStatus(mapPreviewAlert.treatmentStatus);
                const statusMeta = getAlertStatusMeta(status);
                const natureLabel = formatNatureLabel(mapPreviewAlert.nature, mapPreviewAlert.title);
                const created = mapPreviewAlert.created_at ? new Date(mapPreviewAlert.created_at) : null;
                const shortDate =
                  created && !isNaN(created.getTime())
                    ? format(created, "dd/MM/yyyy HH:mm", { locale: fr })
                    : "";
                return (
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-2 min-w-0">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50">
                          <TypeIcon name={natureLabel} size={16} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {natureLabel}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] font-bold whitespace-nowrap shrink-0 ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 truncate">
                            {formatLocationSummary(mapPreviewAlert)}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            {formatSenderSummary(mapPreviewAlert)} {shortDate ? `- ${shortDate}` : ""}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setMapPreviewAlertId(null)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 shrink-0"
                        title="Fermer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openAlertDetails(mapPreviewAlert)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                      >
                        Détails
                      </button>
                      {status === "nouvelle" && (
                        <button
                          type="button"
                          disabled={updateStatusMutation.isPending}
                          onClick={() =>
                            updateStatusMutation.mutate({
                              alertId: Number(mapPreviewAlert.id),
                              status: "en_cours",
                            })
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <Play className="h-3.5 w-3.5 shrink-0" />
                          Prendre en charge
                        </button>
                      )}
                      {status === "en_cours" && (
                        <button
                          type="button"
                          onClick={() => {
                            openAlertDetails(mapPreviewAlert);
                            setShowResolveBox(true);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          Résolue
                        </button>
                      )}
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${mapPreviewAlert.lat},${mapPreviewAlert.lon}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                      >
                        <Navigation className="h-3.5 w-3.5 shrink-0" />
                        Itinéraire
                      </a>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Feuille / Modale de détail et de traitement d'une alerte */}
      {detailAlert && (
        <div
          className="fixed inset-0 z-[9990] flex items-end sm:items-center justify-center bg-slate-900/55 sm:p-4 backdrop-blur-[2px]"
          onClick={() => {
            setDetailAlertId(null);
            setShowResolveBox(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88svh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            {/* En-tête fiche */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 bg-slate-50/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white">
                  <TypeIcon name={formatNatureLabel(detailAlert.nature, detailAlert.title)} size={18} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {formatNatureLabel(detailAlert.nature, detailAlert.title)}
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 ${detailStatusMeta.badgeClass}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${detailStatusMeta.dotClass}`} />
                      {detailStatusMeta.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    {detailAlert.created_at
                      ? format(new Date(detailAlert.created_at), "dd/MM/yyyy à HH:mm", { locale: fr })
                      : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailAlertId(null);
                  setShowResolveBox(false);
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 shrink-0"
                title="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Corps défilant */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {/* Localisation + Émetteur */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 text-xs">
                <div className="flex items-start gap-2 text-slate-700">
                  <MapPin className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{formatLocationSummary(detailAlert)}</p>
                    {Number.isFinite(Number(detailAlert.lat)) && Number.isFinite(Number(detailAlert.lon)) && (
                      <p className="text-[11px] text-slate-500">
                        GPS : {Number(detailAlert.lat).toFixed(5)}, {Number(detailAlert.lon).toFixed(5)}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-800">{formatSenderSummary(detailAlert)}</span>
                    {detailAlert.sender?.roleMetier && (
                      <span className="ml-1.5 text-[11px] text-slate-500">
                        ({detailAlert.sender.roleMetier})
                      </span>
                    )}
                  </div>
                  {detailAlert.sender?.phone && (
                    <a
                      href={`tel:${detailAlert.sender.phone}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                    >
                      <Phone className="h-3 w-3 shrink-0" />
                      Appeler
                    </a>
                  )}
                </div>
              </div>

              {/* Message */}
              {detailAlert.message && (
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1">
                    Description
                  </p>
                  <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                    {detailAlert.message}
                  </p>
                </div>
              )}

              {/* Photo / Audio */}
              {detailImageUrl && (
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] font-bold text-slate-500 mb-1.5 flex items-center gap-1">
                    <Camera className="h-3.5 w-3.5" />
                    Photo jointe
                  </p>
                  <img
                    src={detailImageUrl}
                    alt="Photo alerte"
                    onClick={() => setPhotoZoomUrl(detailImageUrl)}
                    className="w-full max-h-52 object-cover rounded-lg border border-slate-100 cursor-zoom-in"
                  />
                </div>
              )}

              {detailAudioUrl && (
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] font-bold text-slate-500 mb-1.5 flex items-center gap-1">
                    <Mic className="h-3.5 w-3.5" />
                    Message vocal
                  </p>
                  <audio controls src={detailAudioUrl} className="w-full h-9" />
                </div>
              )}

              {/* Traçabilité du traitement */}
              {detailStatus !== "nouvelle" && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span>
                      {detailStatus === "resolue" ? "Clôturée" : "Prise en charge"}
                      {detailAlert.treatedByName ? ` par ${detailAlert.treatedByName}` : ""}
                      {detailAlert.treatedAt
                        ? ` le ${format(new Date(detailAlert.treatedAt), "dd/MM/yyyy à HH:mm", { locale: fr })}`
                        : ""}
                    </span>
                  </div>
                  {detailAlert.resolutionNote && (
                    <p className="text-emerald-800 font-medium pl-5">
                      Observation : {detailAlert.resolutionNote}
                    </p>
                  )}
                </div>
              )}

              {/* Bloc rapide de clôture (2 choix rapides demandés + note facultative) */}
              {showResolveBox && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2.5">
                  <p className="text-xs font-bold text-emerald-900">
                    Clôturer l&apos;alerte (observation facultative)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ALERT_RESOLUTION_PRESETS.map((preset) => {
                      const active = resolutionNote.trim() === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setResolutionNote(active ? "" : preset)}
                          className={`rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? "bg-emerald-700 text-white border-emerald-700"
                              : "bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100/70"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Ou saisir une courte note (facultatif)..."
                    maxLength={250}
                    className="w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowResolveBox(false);
                        setResolutionNote("");
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      disabled={updateStatusMutation.isPending}
                      onClick={() =>
                        updateStatusMutation.mutate({
                          alertId: Number(detailAlert.id),
                          status: "resolue",
                          note: resolutionNote.trim() || undefined,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      Confirmer
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Pied d'actions rapide au pouce */}
            <div className="shrink-0 border-t border-slate-100 bg-white p-3 space-y-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {!showResolveBox && (
                <div className="flex flex-wrap items-center gap-2">
                  {detailStatus === "nouvelle" && (
                    <>
                      <button
                        type="button"
                        disabled={updateStatusMutation.isPending}
                        onClick={() =>
                          updateStatusMutation.mutate({
                            alertId: Number(detailAlert.id),
                            status: "en_cours",
                          })
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Play className="h-3.5 w-3.5 shrink-0" />
                        Prendre en charge
                      </button>
                      <button
                        type="button"
                        disabled={updateStatusMutation.isPending}
                        onClick={() => setShowResolveBox(true)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        Marquer résolue
                      </button>
                    </>
                  )}

                  {detailStatus === "en_cours" && (
                    <>
                      <button
                        type="button"
                        disabled={updateStatusMutation.isPending}
                        onClick={() => setShowResolveBox(true)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        Marquer résolue
                      </button>
                      <button
                        type="button"
                        disabled={updateStatusMutation.isPending}
                        onClick={() =>
                          updateStatusMutation.mutate({
                            alertId: Number(detailAlert.id),
                            status: "nouvelle",
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        Nouvelle
                      </button>
                    </>
                  )}

                  {detailStatus === "resolue" && (
                    <button
                      type="button"
                      disabled={updateStatusMutation.isPending}
                      onClick={() =>
                        updateStatusMutation.mutate({
                          alertId: Number(detailAlert.id),
                          status: "en_cours",
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      Réouvrir (En cours)
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => focusAlertOnMap(detailAlert)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <MapPin className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  Carte
                </button>
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${detailAlert.lat},${detailAlert.lon}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Navigation className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  Itinéraire
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setDetailAlertId(null);
                    try {
                      localStorage.setItem("domain", "ALERTE");
                    } catch {}
                    setLocation("/sms");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  SMS
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Zoom photo plein écran */}
      {photoZoomUrl && (
        <div
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setPhotoZoomUrl(null)}
        >
          <button
            type="button"
            onClick={() => setPhotoZoomUrl(null)}
            className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            title="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={photoZoomUrl}
            alt="Photo alerte agrandie"
            className="max-h-[90vh] max-w-[95vw] rounded-lg object-contain"
          />
        </div>
      )}

      <LicenseDialog isOpen={showLicense} onClose={() => setShowLicense(false)} />

      {/* Modale Carnet de Suivi des Alertes (conservée) */}
      {showStatsModal && (
        <div className="fixed inset-x-0 bottom-0 top-[calc(52px+env(safe-area-inset-top,0px))] sm:inset-0 z-[9995] flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 pt-4 pb-16 backdrop-blur-sm">
          <div className="relative w-full max-w-lg rounded-2xl border border-slate-100 bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BookOpen className="h-5 w-5 text-emerald-600" />
                  Carnet de Suivi des Alertes
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  {subtitleLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStatsModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-50 hover:text-slate-600 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-5 rounded-xl bg-gradient-to-r from-emerald-50 to-emerald-100/30 border border-emerald-200 p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-emerald-900">{stats.totalAlerts}</span>
                  <span className="text-xs font-bold text-emerald-700 uppercase tracking-wide">Alertes</span>
                </div>
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="all">Tout l&apos;historique</option>
                  <option value="current">Mois en cours</option>
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={idx} value={String(idx)}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                {stats.typeStats.map((item, idx) => {
                  const colors = TYPE_COLORS[item.name] || TYPE_COLORS["Autre"];
                  return (
                    <div
                      key={idx}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${colors.bg} ${colors.border}`}
                    >
                      <TypeIcon name={item.name} size={16} />
                      <span className={`text-[11px] font-bold ${colors.text}`}>{item.name}</span>
                      <span className={`text-sm font-black ${colors.text}`}>{item.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-slate-500" />
                {subEntityTitle}
              </h4>
              {stats.subEntityStats.length === 0 ? (
                <p className="text-[11px] text-slate-500 italic py-2">
                  Aucune subdivision administrative identifiée
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                  {stats.subEntityStats.map((d, idx) => {
                    const isTop = idx === 0 && d.count > 0;
                    return (
                      <div
                        key={idx}
                        className={`rounded-xl p-3 border transition-all ${
                          isTop ? "bg-amber-50/40 border-amber-200" : "bg-white border-slate-100"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-black text-slate-800 capitalize flex items-center gap-1.5">
                            {d.name}
                            {isTop && (
                              <span className="text-[8px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-md uppercase tracking-wider">
                                #1
                              </span>
                            )}
                          </span>
                          <span className="text-sm font-black text-slate-950 bg-slate-100 px-2.5 py-0.5 rounded-lg">
                            {d.count}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {d.types.map((t, tIdx) => {
                            const colors = TYPE_COLORS[t.name] || TYPE_COLORS["Autre"];
                            return (
                              <span
                                key={tIdx}
                                className={`text-[10px] px-2 py-0.5 rounded-md font-semibold border flex items-center gap-1 ${colors.bg} ${colors.border} ${colors.text}`}
                              >
                                <TypeIcon name={t.name} size={13} />
                                {t.name}: <strong>{t.count}</strong>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex border-t border-slate-100 pt-4 mt-5 justify-center items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                {(
                  [
                    { k: "week", label: "Semaine" },
                    { k: "month", label: "Mois" },
                    { k: "year", label: "Année" },
                    { k: "all", label: "Tout" },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.k}
                    type="button"
                    onClick={() => setTimePeriod(p.k)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                      timePeriod === p.k
                        ? "bg-white text-emerald-800 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
