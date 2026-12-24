import { Capacitor, registerPlugin } from "@capacitor/core";
import { resolveClientAppIdentity } from "@shared/clientApps";
import type { DeviceInfoPayload } from "@shared/deviceSecurity";
import { isCapacitorNative, isElectronDesktop } from "@/utils/environment";

interface NativeDeviceSecurityPlugin {
  getDeviceSecurityInfo(): Promise<Partial<DeviceInfoPayload>>;
  setScreenProtection(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
}

const NativeDeviceSecurity = registerPlugin<NativeDeviceSecurityPlugin>("DeviceSecurity");

let updateRecommendedActive = false;
let printScreenDefenseAttached = false;
let currentAllowScreenshots = false;

export const UPDATE_RECOMMENDED_EVENT = "scodi:update-recommended";

export function isUpdateRecommended(): boolean {
  return updateRecommendedActive;
}

export function notifyUpdateRecommended(recommended: boolean): void {
  if (!recommended) return;
  if (updateRecommendedActive) return;
  updateRecommendedActive = true;
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(UPDATE_RECOMMENDED_EVENT, { detail: { recommended: true } }));
    } catch {
      // ignore
    }
  }
}

export function inspectResponseUpdateHeader(res: Response | null | undefined): void {
  if (!res || !res.headers) return;
  try {
    const val = res.headers.get("X-Update-Recommended") || res.headers.get("x-update-recommended");
    if (val && val.trim().toLowerCase() === "true") {
      notifyUpdateRecommended(true);
    }
  } catch {
    // ignore
  }
}

function getOrCreateWebDeviceUuid(): string {
  const key = "scodi_web_device_uuid_v1";
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 16) return existing;
    const created =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `web-${crypto.randomUUID()}`
        : `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return "web-ephemeral";
  }
}

function detectBrowserOsInfo(): string {
  if (typeof navigator === "undefined") return "Unknown";
  const ua = navigator.userAgent || "";
  if (/Windows NT 10\.0/i.test(ua)) return "Windows 10/11";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Android\s+([0-9.]+)/i.test(ua)) {
    const m = ua.match(/Android\s+([0-9.]+)/i);
    return `Android ${m?.[1] || ""}`.trim();
  }
  if (/iPhone|iPad/i.test(ua)) return "iOS";
  if (/Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return navigator.platform || "Web";
}

function attachSecondaryPrintScreenDefense(): void {
  if (printScreenDefenseAttached || typeof window === "undefined") return;
  if (!isElectronDesktop()) return;
  printScreenDefenseAttached = true;

  // Défense secondaire documentée côté renderer (en complément de win.setContentProtection(true))
  window.addEventListener(
    "keyup",
    (e) => {
      if (currentAllowScreenshots) return;
      if (e.key === "PrintScreen") {
        try {
          void navigator.clipboard?.writeText("");
        } catch {
          // ignore
        }
      }
    },
    true
  );
}

/**
 * Collecte l'objet device_info officiel selon la plateforme d'exécution
 * (Desktop Electron via IPC, Android APK via plugin Capacitor natif, ou Web).
 */
export async function collectClientDeviceInfo(): Promise<DeviceInfoPayload> {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const appIdentity = resolveClientAppIdentity({ userAgent: ua });

  // 1. Logiciel Desktop Windows (Electron)
  const desktopBridge = (window as any)?.chasseDesktop || (window as any)?.electronAPI;
  if (isElectronDesktop() && desktopBridge && typeof desktopBridge.getDeviceSecurityInfo === "function") {
    try {
      const info = await desktopBridge.getDeviceSecurityInfo();
      if (info && typeof info === "object") {
        return {
          client_type: "DESKTOP",
          device_type: "DESKTOP_APP",
          device_uuid: info.device_uuid || null,
          uuid_source: "MACHINE_ID",
          device_name: info.device_name || "SN Chasse Desktop",
          os_info: info.os_info || detectBrowserOsInfo(),
          app_signature_hash: info.app_signature_hash || null,
          app_channel: info.app_channel || appIdentity.appKey || "chasse-desktop",
          emulator_score: 0,
          emulator_triggers: [],
          screen_protection_enabled:
            typeof info.screen_protection_enabled === "boolean"
              ? info.screen_protection_enabled
              : true,
        };
      }
    } catch {
      // Fallback propre ci-dessous
    }
  }

  // 2. Application mobile APK (Capacitor Android/iOS)
  if (isCapacitorNative()) {
    if (Capacitor.isPluginAvailable("DeviceSecurity")) {
      try {
        const nativeInfo = await NativeDeviceSecurity.getDeviceSecurityInfo();
        if (nativeInfo && typeof nativeInfo === "object") {
          return {
            client_type: "APK",
            device_type:
              nativeInfo.device_type === "TABLET" ||
              nativeInfo.device_type === "ANDROID_EMULATOR" ||
              nativeInfo.device_type === "PHONE"
                ? nativeInfo.device_type
                : "PHONE",
            device_uuid: nativeInfo.device_uuid || null,
            uuid_source:
              nativeInfo.uuid_source === "WIDEVINE" || nativeInfo.uuid_source === "ANDROID_ID"
                ? nativeInfo.uuid_source
                : "ANDROID_ID",
            device_name: nativeInfo.device_name || appIdentity.appName,
            os_info: nativeInfo.os_info || detectBrowserOsInfo(),
            app_signature_hash: nativeInfo.app_signature_hash || null,
            app_channel: appIdentity.appKey || "apk",
            emulator_score: Number(nativeInfo.emulator_score || 0),
            emulator_triggers: Array.isArray(nativeInfo.emulator_triggers)
              ? nativeInfo.emulator_triggers
              : [],
            screen_protection_enabled:
              typeof nativeInfo.screen_protection_enabled === "boolean"
                ? nativeInfo.screen_protection_enabled
                : true,
          };
        }
      } catch {
        // Fallback propre pour anciens APK sans le plugin natif compilé
      }
    }

    const minDim =
      typeof window !== "undefined" ? Math.min(window.screen.width, window.screen.height) : 390;
    return {
      client_type: "APK",
      device_type: minDim >= 600 ? "TABLET" : "PHONE",
      device_uuid: null,
      uuid_source: null,
      device_name: appIdentity.appName,
      os_info: detectBrowserOsInfo(),
      app_signature_hash: null,
      app_channel: appIdentity.appKey || "apk",
      emulator_score: 0,
      emulator_triggers: [],
      screen_protection_enabled: null,
    };
  }

  // 3. Navigateur Web (ou Electron dev sans bridge)
  if (isElectronDesktop()) {
    return {
      client_type: "DESKTOP",
      device_type: "DESKTOP_APP",
      device_uuid: getOrCreateWebDeviceUuid(),
      uuid_source: "MACHINE_ID",
      device_name: appIdentity.appName,
      os_info: detectBrowserOsInfo(),
      app_signature_hash: null,
      app_channel: appIdentity.appKey || "chasse-desktop",
      emulator_score: 0,
      emulator_triggers: [],
      screen_protection_enabled: null,
    };
  }

  return {
    client_type: "WEB",
    device_type: "WEB_BROWSER",
    device_uuid: getOrCreateWebDeviceUuid(),
    uuid_source: "WEB_FINGERPRINT",
    device_name: appIdentity.appName,
    os_info: detectBrowserOsInfo(),
    app_signature_hash: null,
    app_channel: "web",
    emulator_score: 0,
    emulator_triggers: [],
    screen_protection_enabled: null,
  };
}

/**
 * Synchronise la protection anti-capture native (Electron setContentProtection / Android FLAG_SECURE)
 * selon la politique allow_screenshots de l'utilisateur connecté.
 */
export async function syncClientScreenProtection(allowScreenshots: boolean): Promise<void> {
  currentAllowScreenshots = Boolean(allowScreenshots);
  const shouldProtect = !currentAllowScreenshots;

  if (isElectronDesktop()) {
    attachSecondaryPrintScreenDefense();
    const desktopBridge = (window as any)?.chasseDesktop || (window as any)?.electronAPI;
    if (desktopBridge && typeof desktopBridge.setScreenProtection === "function") {
      try {
        await desktopBridge.setScreenProtection(shouldProtect);
      } catch {
        // ignore
      }
    }
    return;
  }

  if (isCapacitorNative() && Capacitor.isPluginAvailable("DeviceSecurity")) {
    try {
      await NativeDeviceSecurity.setScreenProtection({ enabled: shouldProtect });
    } catch {
      // ignore
    }
  }
}
