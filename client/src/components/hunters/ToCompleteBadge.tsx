import { AlertCircle } from "lucide-react";

export function isPlaceholderHunterDob(value?: string | Date | null): boolean {
  if (!value) return true;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) || value.getUTCFullYear() <= 1901;
  }
  const s = String(value).trim();
  if (!s) return true;
  if (s.startsWith("1900-01-01")) return true;
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() <= 1901;
}

export function isPlaceholderHunterId(value?: string | null): boolean {
  const s = String(value || "").trim();
  if (!s) return true;
  return /^TEMP-/i.test(s);
}

export function isEmptyHunterField(value?: string | null): boolean {
  return String(value || "").trim().length === 0;
}

export function isHunterProfileIncomplete(hunter: any): boolean {
  if (!hunter) return false;
  return (
    isPlaceholderHunterId(hunter.idNumber) ||
    isPlaceholderHunterDob(hunter.dateOfBirth) ||
    isEmptyHunterField(hunter.address) ||
    isEmptyHunterField(hunter.profession)
  );
}

export function ToCompleteBadge({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-red-600 font-medium whitespace-nowrap shrink-0 ${
        compact ? "text-[11px]" : "text-xs"
      } ${className}`}
      title="Champ auto-complété en mode simplifié - À compléter ultérieurement"
    >
      <AlertCircle className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} />
      <span>À compléter</span>
    </span>
  );
}
