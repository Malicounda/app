/**
 * Métadonnées du bundle embarqué lors de la compilation APK / OTA.
 * Ce fichier est mis à jour automatiquement par `scripts/publish-ota.ts` et `scripts/build-apks.ts`.
 */
export const OTA_BUILTIN_BUNDLE_ID = '2026.12.02-1334';
export const OTA_BUILTIN_VERSION = '1.2.2';
export const OTA_BASE_URL =
  ((import.meta as any).env?.VITE_OTA_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ||
  'https://syscodi.org/ota';
