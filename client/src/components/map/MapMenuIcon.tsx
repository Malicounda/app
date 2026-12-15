import React, { useRef, useState } from "react";
import {
  FaBell,
  FaBinoculars,
  FaBullseye,
  FaCompass,
  FaCrosshairs,
  FaDrawPolygon,
  FaExclamationTriangle,
  FaFire,
  FaFlag,
  FaIndustry,
  FaLayerGroup,
  FaLeaf,
  FaMap,
  FaMapMarkedAlt,
  FaMapMarkerAlt,
  FaMountain,
  FaPalette,
  FaPaw,
  FaSatellite,
  FaShieldAlt,
  FaTree,
  FaWater,
} from "react-icons/fa";
import { GiWoodPile } from "react-icons/gi";
import { Loader2, Upload } from "lucide-react";
import { resolveApiUrl } from "@/utils/environment";
import { apiRequest } from "@/lib/api";
import type { MapIconType } from "../../../../shared/mapMenuConfig";

export interface BuiltinMapIconDef {
  id: string;
  label: string;
  render: (props: { size: number; color: string }) => React.ReactNode;
}

const RifleSvg = ({ size, color }: { size: number; color: string }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
  >
    <path d="M3 19l6-6" />
    <path d="M8 14l9-9 2 2-9 9" />
    <path d="M16 4l4 4" />
    <path d="M10 15l2 2" />
  </svg>
);

export const MAP_BUILTIN_ICONS: BuiltinMapIconDef[] = [
  { id: "tree", label: "Forêt", render: ({ size, color }) => <FaTree style={{ color, fontSize: size }} /> },
  { id: "shield", label: "Protection", render: ({ size, color }) => <FaShieldAlt style={{ color, fontSize: size }} /> },
  { id: "water", label: "Eau / AMP", render: ({ size, color }) => <FaWater style={{ color, fontSize: size }} /> },
  { id: "wood", label: "Bois", render: ({ size, color }) => <GiWoodPile style={{ color, fontSize: size }} /> },
  { id: "warning", label: "Alerte", render: ({ size, color }) => <FaExclamationTriangle style={{ color, fontSize: size }} /> },
  { id: "fire", label: "Feu", render: ({ size, color }) => <FaFire style={{ color, fontSize: size }} /> },
  { id: "industry", label: "Concession", render: ({ size, color }) => <FaIndustry style={{ color, fontSize: size }} /> },
  { id: "marker", label: "Repère", render: ({ size, color }) => <FaMapMarkerAlt style={{ color, fontSize: size }} /> },
  { id: "crosshairs", label: "Zone / Cible", render: ({ size, color }) => <FaCrosshairs style={{ color, fontSize: size }} /> },
  { id: "paw", label: "Faune / Parc", render: ({ size, color }) => <FaPaw style={{ color, fontSize: size }} /> },
  { id: "bullseye", label: "Régulation", render: ({ size, color }) => <FaBullseye style={{ color, fontSize: size }} /> },
  { id: "polygon", label: "Polygone", render: ({ size, color }) => <FaDrawPolygon style={{ color, fontSize: size }} /> },
  { id: "map", label: "Carte", render: ({ size, color }) => <FaMap style={{ color, fontSize: size }} /> },
  { id: "layers", label: "Couches", render: ({ size, color }) => <FaLayerGroup style={{ color, fontSize: size }} /> },
  { id: "palette", label: "Statuts", render: ({ size, color }) => <FaPalette style={{ color, fontSize: size }} /> },
  { id: "leaf", label: "Végétation", render: ({ size, color }) => <FaLeaf style={{ color, fontSize: size }} /> },
  { id: "mountain", label: "Relief", render: ({ size, color }) => <FaMountain style={{ color, fontSize: size }} /> },
  { id: "compass", label: "Boussole", render: ({ size, color }) => <FaCompass style={{ color, fontSize: size }} /> },
  { id: "binoculars", label: "Observation", render: ({ size, color }) => <FaBinoculars style={{ color, fontSize: size }} /> },
  { id: "flag", label: "Balise", render: ({ size, color }) => <FaFlag style={{ color, fontSize: size }} /> },
  { id: "satellite", label: "Satellite", render: ({ size, color }) => <FaSatellite style={{ color, fontSize: size }} /> },
  { id: "bell", label: "Cloche", render: ({ size, color }) => <FaBell style={{ color, fontSize: size }} /> },
  { id: "map-marked", label: "Territoire", render: ({ size, color }) => <FaMapMarkedAlt style={{ color, fontSize: size }} /> },
  { id: "rifle", label: "Abattage", render: ({ size, color }) => <RifleSvg size={size} color={color} /> },
];

const ICON_MAP = new Map<string, BuiltinMapIconDef>(MAP_BUILTIN_ICONS.map((i) => [i.id, i]));

export interface MapMenuIconProps {
  iconType?: MapIconType | string | null;
  iconValue?: string | null;
  color?: string | null;
  size?: number;
  fallbackIcon?: string;
}

export const MapMenuIcon: React.FC<MapMenuIconProps> = ({
  iconType,
  iconValue,
  color,
  size = 16,
  fallbackIcon = "marker",
}) => {
  const safeColor = color || "#065f46";
  const t = String(iconType || "builtin").toLowerCase();
  const val = String(iconValue || "").trim();

  if (t === "custom" && val) {
    const src = val.startsWith("http") || val.startsWith("data:")
      ? val
      : resolveApiUrl(`/api/settings/map-icons/${encodeURIComponent(val)}`);
    return (
      <span className="map-menu-icon-wrap inline-flex items-center justify-center shrink-0">
        <img
          src={src}
          alt=""
          style={{ width: size + 2, height: size + 2 }}
          className="object-contain rounded-sm shrink-0"
        />
      </span>
    );
  }

  if (t === "initials" && val) {
    return (
      <span
        className="map-menu-icon-wrap protected-initials inline-flex items-center justify-center rounded px-1 font-bold leading-none shrink-0 border"
        style={{
          minWidth: size + 6,
          height: size + 4,
          fontSize: Math.max(9, size - 6),
          color: safeColor,
          borderColor: `${safeColor}55`,
          backgroundColor: `${safeColor}18`,
        }}
      >
        {val.toUpperCase().slice(0, 3)}
      </span>
    );
  }

  const def = ICON_MAP.get(val.toLowerCase()) || ICON_MAP.get(fallbackIcon) || MAP_BUILTIN_ICONS[0];
  return <span className="map-menu-icon-wrap inline-flex items-center justify-center shrink-0">{def.render({ size, color: safeColor })}</span>;
};

interface MapIconPickerProps {
  iconType: MapIconType;
  iconValue: string;
  color: string;
  onChange: (next: { iconType: MapIconType; iconValue: string }) => void;
}

export const MapIconPicker: React.FC<MapIconPickerProps> = ({
  iconType,
  iconValue,
  color,
  onChange,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setUploadError("Fichier trop lourd (max 1 Mo).");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append("icon", file);
      const resp = await apiRequest<any>("POST", "/settings/map-icons/upload", fd);
      if (!resp.ok || !resp.data?.data?.key) {
        throw new Error(resp.error || resp.data?.error || "Échec du téléversement.");
      }
      onChange({ iconType: "custom", iconValue: String(resp.data.data.key) });
    } catch (err: any) {
      setUploadError(err?.message || "Erreur lors du téléversement.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
          {(
            [
              { id: "builtin", label: "Galerie" },
              { id: "initials", label: "Initiales" },
              { id: "custom", label: "Image" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.id === "initials") {
                  onChange({
                    iconType: "initials",
                    iconValue: iconType === "initials" && iconValue ? iconValue : "ZN",
                  });
                } else if (tab.id === "builtin") {
                  onChange({
                    iconType: "builtin",
                    iconValue: iconType === "builtin" && iconValue ? iconValue : "polygon",
                  });
                } else {
                  onChange({
                    iconType: "custom",
                    iconValue: iconType === "custom" ? iconValue : "",
                  });
                }
              }}
              className={`rounded px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 transition-colors ${
                iconType === tab.id
                  ? "bg-emerald-700 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs">
          <span className="text-slate-500">Aperçu :</span>
          <MapMenuIcon iconType={iconType} iconValue={iconValue} color={color} size={16} />
        </div>
      </div>

      {iconType === "builtin" && (
        <div className="grid grid-cols-6 sm:grid-cols-8 gap-1.5 max-h-36 overflow-y-auto p-1 bg-white rounded border border-slate-200">
          {MAP_BUILTIN_ICONS.map((ic) => {
            const active = iconValue === ic.id;
            return (
              <button
                key={ic.id}
                type="button"
                title={ic.label}
                onClick={() => onChange({ iconType: "builtin", iconValue: ic.id })}
                className={`h-9 rounded-md border flex items-center justify-center transition-colors ${
                  active
                    ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500"
                    : "border-slate-100 hover:bg-slate-50"
                }`}
              >
                {ic.render({ size: 16, color })}
              </button>
            );
          })}
        </div>
      )}

      {iconType === "initials" && (
        <div className="flex items-center gap-2">
          <input
            type="text"
            maxLength={3}
            value={iconValue}
            onChange={(e) =>
              onChange({ iconType: "initials", iconValue: e.target.value.toUpperCase().slice(0, 3) })
            }
            placeholder="Ex: RÉ, CA"
            className="h-9 w-28 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-bold uppercase"
          />
          <span className="text-xs text-slate-500">2 à 3 caractères affichés dans une pastille.</span>
        </div>
      )}

      {iconType === "custom" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploading ? "Téléversement..." : iconValue ? "Remplacer l'icône" : "Téléverser une icône"}
            </button>
            <span className="text-[11px] text-slate-500">PNG, WebP ou SVG (max 1 Mo)</span>
          </div>
          {uploadError && <p className="text-xs text-red-600 font-medium">{uploadError}</p>}
        </div>
      )}
    </div>
  );
};
