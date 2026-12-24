import { StatusBar, Style } from "@capacitor/status-bar";
import { isCapacitorNative, isCitesAPK, isChasseAPK } from "@/utils/environment";

export interface MobileStatusBarOptions {
  /** Couleur hexadécimale explicite (#RRGGBB) à appliquer à la barre de statut Android. */
  backgroundColor?: string;
  /** Forçage explicite du type de fond ('dark' -> icônes claires, 'light' -> icônes foncées). */
  surface?: "dark" | "light";
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbStringToHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const match = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed);
  if (!match) return null;
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (Number.isFinite(alpha) && alpha < 0.15) return null; // transparent
  const r = clampByte(Number(match[1])).toString(16).padStart(2, "0");
  const g = clampByte(Number(match[2])).toString(16).padStart(2, "0");
  const b = clampByte(Number(match[3])).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`.toUpperCase();
}

/**
 * Calcule la luminance relative WCAG (0 = noir pur, 1 = blanc pur).
 * Retourne true si le fond est sombre (nécessite des icônes système claires).
 */
export function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance < 0.45;
}

function detectRenderedHeaderColor(): string | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  // 1. Attribut explicite posé par une page ou un layout (ex. data-status-bar-color="#115E59")
  const explicitEl = document.querySelector<HTMLElement>("[data-status-bar-color]");
  const explicitHex = rgbStringToHex(explicitEl?.getAttribute("data-status-bar-color"));
  if (explicitHex) return explicitHex;

  // 2. Couleur réelle de l'en-tête visible en haut du viewport
  const headerCandidates = Array.from(document.querySelectorAll<HTMLElement>("header, [role='banner']"));
  for (const el of headerCandidates) {
    const rect = el.getBoundingClientRect();
    if (rect.height < 20 || rect.width < 100 || rect.top > 24) continue;
    const style = window.getComputedStyle(el);
    const hex = rgbStringToHex(style.backgroundColor);
    if (hex) return hex;
  }

  // 3. Repli sur le fond du document ou du body
  const bodyHex = rgbStringToHex(window.getComputedStyle(document.body).backgroundColor);
  if (bodyHex) return bodyHex;

  return null;
}

function resolveDefaultDomainStatusBarColor(pathname: string): string {
  const isDarkTheme =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  if (isDarkTheme) return "#0F172A";

  const path = (pathname || "").toLowerCase();
  const isAuthScreen =
    path === "/" ||
    path.includes("/login") ||
    path.includes("/register") ||
    path.includes("/reset-password");

  // Sur les écrans d'authentification natifs (Chasse et e-CITES), fond sombre cohérent avec le bandeau supérieur
  if (isAuthScreen) {
    if (isCitesAPK() || path.startsWith("/cites")) return "#0F766E";
    if (isChasseAPK() || path.startsWith("/login") || path.startsWith("/register")) return "#064E3B";
    return "#FFFFFF";
  }

  if (isCitesAPK() || path.startsWith("/cites")) return "#115E59";
  if (isChasseAPK()) return "#064E3B";

  try {
    const activeDomain = (localStorage.getItem("domain") || "").toUpperCase();
    if (activeDomain === "CITES") return "#115E59";
  } catch {
    // ignore storage errors
  }

  return "#FFFFFF";
}

function updateThemeColorMeta(hex: string): void {
  if (typeof document === "undefined") return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  if (meta.content !== hex) {
    meta.content = hex;
  }
}

let lastAppliedKey = "";

/**
 * Synchronise dynamiquement la barre de statut mobile (Android/iOS Capacitor)
 * avec l'en-tête et le thème actif afin de garantir un contraste parfait
 * de l'heure et des icônes système sur tous les APK SCODI (existants et futurs).
 *
 * Convention officielle @capacitor/status-bar :
 * - Style.Dark  => texte/icônes CLAIRS (pour fond SOMBRE)
 * - Style.Light => texte/icônes FONCÉS (pour fond CLAIR)
 */
export async function syncMobileStatusBar(options?: MobileStatusBarOptions): Promise<void> {
  if (typeof window === "undefined") return;

  const pathname = window.location?.pathname || "/";
  const backgroundColor =
    rgbStringToHex(options?.backgroundColor) ||
    detectRenderedHeaderColor() ||
    resolveDefaultDomainStatusBarColor(pathname);

  const isDarkSurface =
    options?.surface === "dark"
      ? true
      : options?.surface === "light"
        ? false
        : isDarkHexColor(backgroundColor);

  updateThemeColorMeta(backgroundColor);

  if (!isCapacitorNative()) return;

  const key = `${backgroundColor}|${isDarkSurface ? "dark" : "light"}`;
  if (key === lastAppliedKey) return;
  lastAppliedKey = key;

  try {
    const cap = (window as any).Capacitor;
    if (cap?.isPluginAvailable && !cap.isPluginAvailable("StatusBar")) {
      return;
    }
    await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    await StatusBar.setBackgroundColor({ color: backgroundColor }).catch(() => {});
    await StatusBar.setStyle({
      style: isDarkSurface ? Style.Dark : Style.Light,
    });
  } catch {
    // Silencieux si le plugin natif n'est pas encore compilé dans un ancien APK
  }
}

export function resetMobileStatusBarCache(): void {
  lastAppliedKey = "";
}
