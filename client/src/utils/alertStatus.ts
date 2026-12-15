export type AlertTreatmentStatus = "nouvelle" | "en_cours" | "resolue";

export const ALERT_RESOLUTION_PRESETS = [
  "Équipe intervenue",
  "Fausse alerte / RAS",
] as const;

export function normalizeAlertTreatmentStatus(value?: unknown): AlertTreatmentStatus {
  const s = String(value || "").trim().toLowerCase();
  if (s === "en_cours") return "en_cours";
  if (s === "resolue") return "resolue";
  return "nouvelle";
}

export interface AlertStatusMeta {
  key: AlertTreatmentStatus;
  label: string;
  shortLabel: string;
  badgeClass: string;
  dotClass: string;
  markerColor: string;
}

export const ALERT_STATUS_META: Record<AlertTreatmentStatus, AlertStatusMeta> = {
  nouvelle: {
    key: "nouvelle",
    label: "Nouvelle",
    shortLabel: "Nouvelle",
    badgeClass: "bg-red-50 text-red-700 border-red-200",
    dotClass: "bg-red-500",
    markerColor: "#dc2626",
  },
  en_cours: {
    key: "en_cours",
    label: "En cours",
    shortLabel: "En cours",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    dotClass: "bg-blue-600",
    markerColor: "#2563eb",
  },
  resolue: {
    key: "resolue",
    label: "Résolue",
    shortLabel: "Résolue",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dotClass: "bg-emerald-600",
    markerColor: "#059669",
  },
};

export function getAlertStatusMeta(value?: unknown): AlertStatusMeta {
  return ALERT_STATUS_META[normalizeAlertTreatmentStatus(value)];
}
