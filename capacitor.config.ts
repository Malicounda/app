/// <reference types="@capawesome/capacitor-live-update" />
import { CapacitorConfig } from '@capacitor/cli';

function resolveAllowNavigation(): string[] {
  const hosts = new Set<string>();
  const explicit = (process.env.CAPACITOR_ALLOW_NAVIGATION || '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  for (const h of explicit) hosts.add(h);

  for (const rawUrl of [process.env.VITE_API_BASE_URL, process.env.OTA_BASE_URL, process.env.VITE_OTA_BASE_URL]) {
    if (!rawUrl) continue;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname) hosts.add(parsed.hostname);
    } catch {
      // ignorer les URL relatives
    }
  }
  return Array.from(hosts);
}

const config: CapacitorConfig = {
  appId: 'com.eforets.chasse',
  appName: 'SN Chasse',
  webDir: 'client/dist',
  server: {
    // Bundle local embarqué pour démarrage hors-ligne + mises à jour OTA auto-hébergées
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: resolveAllowNavigation(),
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#ffffff',
    appendUserAgent: 'ChasseAPK',
  },
  ios: {
    contentInset: 'automatic',
    backgroundColor: '#ffffff',
    scrollEnabled: true,
    limitsNavigationsToAppBoundDomains: false,
    appendUserAgent: 'ChasseAPK',
  },
  plugins: {
    App: {
      // Intercepté manuellement dans le code pour bloquer le retour système
    },
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: true,
      backgroundColor: '#ffffff',
      androidSplashResourceName: 'splash',
      showSpinner: false,
    },
    Badge: {
      persist: true,
      autoClear: false,
    },
    LocalNotifications: {
      smallIcon: "ic_launcher_foreground",
      iconColor: "#114B26",
    },
    LiveUpdate: {
      autoDeleteBundles: true,
      autoBlockRolledBackBundles: true,
      readyTimeout: 10000,
      httpTimeout: 180000,
    },
  },
};

export default config;
