/// <reference types="@capawesome/capacitor-live-update" />
import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.eforets.chasse',
  appName: 'SN Chasse',
  webDir: 'client/dist',
  server: {
    // Bundle local embarqué pour démarrage hors-ligne + mises à jour OTA auto-hébergées
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: ['eforets.pages.dev', 'malicounda-api.onrender.com'],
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
      httpTimeout: 60000,
    },
  },
};

export default config;
