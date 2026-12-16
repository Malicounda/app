import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Crosshair, Loader2, MapPin, UserCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface GeoResourceFieldsValue {
  coordFormat: "dd" | "utm";
  latitude: string;
  longitude: string;
  utmX: string;
  utmY: string;
  resourcePersonName: string;
  resourcePersonPhone: string;
  resourcePersonRole: string;
}

export interface ResolvedLocationResult {
  latitude: number;
  longitude: number;
  utmX: number | null;
  utmY: number | null;
  commune: string | null;
  arrondissement: string | null;
  departement: string | null;
  region: string | null;
  localite: string | null;
}

interface AmodiataireGeoResourceFieldsProps {
  value: GeoResourceFieldsValue;
  onChange: (patch: Partial<GeoResourceFieldsValue>) => void;
  requiredCoords?: boolean;
  showResolvedCommune?: boolean;
  onResolvedLocation?: (resolved: ResolvedLocationResult | null) => void;
}

export default function AmodiataireGeoResourceFields({
  value,
  onChange,
  requiredCoords = false,
  showResolvedCommune = false,
  onResolvedLocation,
}: AmodiataireGeoResourceFieldsProps) {
  const [resolving, setResolving] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [resolved, setResolved] = useState<ResolvedLocationResult | null>(null);
  const [coordError, setCoordError] = useState<string | null>(null);
  const [showResourceSection, setShowResourceSection] = useState<boolean>(
    Boolean(value.resourcePersonName || value.resourcePersonPhone || value.resourcePersonRole)
  );
  const latestReqRef = useRef(0);

  const hasCoordInput =
    value.coordFormat === "utm"
      ? Boolean(value.utmX.trim() || value.utmY.trim())
      : Boolean(value.latitude.trim() || value.longitude.trim());

  const isCoordPairComplete =
    value.coordFormat === "utm"
      ? Boolean(value.utmX.trim() && value.utmY.trim())
      : Boolean(value.latitude.trim() && value.longitude.trim());

  useEffect(() => {
    if (!hasCoordInput) {
      setResolved(null);
      setCoordError(null);
      setResolving(false);
      onResolvedLocation?.(null);
      return;
    }
    if (!isCoordPairComplete) {
      setResolved(null);
      setCoordError(null);
      setResolving(false);
      return;
    }

    const reqId = ++latestReqRef.current;
    const timer = setTimeout(async () => {
      setResolving(true);
      setCoordError(null);
      try {
        const params = new URLSearchParams({ format: value.coordFormat });
        if (value.coordFormat === "utm") {
          params.set("utmX", value.utmX.trim().replace(",", "."));
          params.set("utmY", value.utmY.trim().replace(",", "."));
        } else {
          params.set("lat", value.latitude.trim().replace(",", "."));
          params.set("lon", value.longitude.trim().replace(",", "."));
        }
        const res = await fetch(`/api/amodiataires/resolve-location?${params.toString()}`, {
          credentials: "include",
        });
        if (reqId !== latestReqRef.current) return;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setResolved(null);
          setCoordError(data?.message || "Coordonnées invalides.");
          onResolvedLocation?.(null);
          return;
        }
        setResolved(data as ResolvedLocationResult);
        setCoordError(null);
        onResolvedLocation?.(data as ResolvedLocationResult);
      } catch {
        if (reqId !== latestReqRef.current) return;
        setResolved(null);
        setCoordError("Impossible de vérifier ces coordonnées.");
        onResolvedLocation?.(null);
      } finally {
        if (reqId === latestReqRef.current) {
          setResolving(false);
        }
      }
    }, 380);

    return () => clearTimeout(timer);
  }, [value.coordFormat, value.latitude, value.longitude, value.utmX, value.utmY]);

  const handleUseGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setCoordError("Géolocalisation GPS indisponible sur cet appareil.");
      return;
    }
    setLocatingGps(true);
    setCoordError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        onChange({
          coordFormat: "dd",
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
          utmX: "",
          utmY: "",
        });
      },
      () => {
        setLocatingGps(false);
        setCoordError("Impossible de récupérer votre position GPS.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="space-y-2.5 min-w-0">
      {/* Bloc Coordonnées GPS (DD ou UTM 28N) */}
      <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span>
              Coordonnées GPS ({value.coordFormat === "utm" ? "UTM 28N" : "DD"}){requiredCoords ? " *" : " (optionnel)"}
            </span>
          </Label>

          <div className="flex items-center gap-1 shrink-0">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() =>
                  onChange({
                    coordFormat: "dd",
                    utmX: "",
                    utmY: "",
                  })
                }
                className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  value.coordFormat === "dd"
                    ? "bg-neutral-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                DD
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    coordFormat: "utm",
                    latitude: "",
                    longitude: "",
                  })
                }
                className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  value.coordFormat === "utm"
                    ? "bg-neutral-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                UTM
              </button>
            </div>
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locatingGps}
              title="Utiliser ma position GPS actuelle"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 whitespace-nowrap shrink-0"
            >
              {locatingGps ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Crosshair className="h-3 w-3 text-emerald-700" />
              )}
              <span>GPS</span>
            </button>
          </div>
        </div>

        {value.coordFormat === "dd" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <Label className="text-[11px] text-slate-600">Latitude (DD)</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={value.latitude}
                onChange={(e) => onChange({ latitude: e.target.value })}
                placeholder="Ex: 14.782450"
                className="mt-0.5 h-8 text-xs font-mono bg-white"
              />
            </div>
            <div>
              <Label className="text-[11px] text-slate-600">Longitude (DD)</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={value.longitude}
                onChange={(e) => onChange({ longitude: e.target.value })}
                placeholder="Ex: -16.926120"
                className="mt-0.5 h-8 text-xs font-mono bg-white"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <Label className="text-[11px] text-slate-600">UTM X / Est (Zone 28N)</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={value.utmX}
                onChange={(e) => onChange({ utmX: e.target.value })}
                placeholder="Ex: 292540"
                className="mt-0.5 h-8 text-xs font-mono bg-white"
              />
            </div>
            <div>
              <Label className="text-[11px] text-slate-600">UTM Y / Nord (Zone 28N)</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={value.utmY}
                onChange={(e) => onChange({ utmY: e.target.value })}
                placeholder="Ex: 1635120"
                className="mt-0.5 h-8 text-xs font-mono bg-white"
              />
            </div>
          </div>
        )}

        {/* Retour temps réel de la résolution PostGIS */}
        {resolving && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>Identification de la commune en base...</span>
          </div>
        )}

        {coordError && !resolving && (
          <div className="rounded-md bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-700">
            {coordError}
          </div>
        )}

        {resolved && !resolving && (
          <div className="rounded-md bg-emerald-50/80 border border-emerald-200 px-2.5 py-1.5 text-[11px] text-emerald-900 space-y-0.5">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>
                {showResolvedCommune
                  ? `Commune déduite : ${resolved.commune || "Non identifiée dans la base"}`
                  : resolved.commune
                    ? `Localisation : Commune de ${resolved.commune}`
                    : "Coordonnées valides"}
              </span>
            </div>
            <div className="text-[10.5px] text-emerald-800/90 flex flex-wrap gap-x-2.5 gap-y-0.5">
              {resolved.departement && <span>Dépt. : {resolved.departement}</span>}
              {resolved.region && <span>Région : {resolved.region}</span>}
              {resolved.localite && <span>Localité : {resolved.localite}</span>}
              <span className="font-mono">
                ({resolved.latitude.toFixed(5)}, {resolved.longitude.toFixed(5)})
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Bloc Personne ressource / Témoin (optionnel) */}
      <div className="rounded-lg border border-slate-200 bg-white p-2.5 min-w-0">
        <button
          type="button"
          onClick={() => setShowResourceSection((s) => !s)}
          className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-slate-800"
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <UserCheck className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            <span>Personne ressource / Témoin (optionnel)</span>
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-500 shrink-0 transition-transform ${
              showResourceSection ? "rotate-180" : ""
            }`}
          />
        </button>

        {showResourceSection && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-2">
            <p className="text-[10.5px] text-muted-foreground">
              Personne pouvant justifier ou attester la réalisation sur le terrain.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <Label className="text-[11px] text-slate-600">Nom &amp; Prénom</Label>
                <Input
                  value={value.resourcePersonName}
                  onChange={(e) => onChange({ resourcePersonName: e.target.value })}
                  placeholder="Ex: Ibrahima NDIAYE"
                  className="mt-0.5 h-8 text-xs bg-white"
                />
              </div>
              <div>
                <Label className="text-[11px] text-slate-600">Téléphone</Label>
                <Input
                  type="tel"
                  value={value.resourcePersonPhone}
                  onChange={(e) => onChange({ resourcePersonPhone: e.target.value })}
                  placeholder="Ex: 77 123 45 67"
                  className="mt-0.5 h-8 text-xs font-mono bg-white"
                />
              </div>
            </div>
            <div>
              <Label className="text-[11px] text-slate-600">Qualité / Fonction</Label>
              <Input
                value={value.resourcePersonRole}
                onChange={(e) => onChange({ resourcePersonRole: e.target.value })}
                placeholder="Ex: Chef de village, Maire, ICP, Garde..."
                className="mt-0.5 h-8 text-xs bg-white"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
