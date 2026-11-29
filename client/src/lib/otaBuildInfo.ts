/**
 * Métadonnées du bundle embarqué lors de la compilation APK / OTA.
 * Ce fichier est mis à jour automatiquement par `scripts/publish-ota.ts`, `scripts/build-apks.ts` et `scripts/build-ipas.ts`.
 */
export const OTA_BUILTIN_BUNDLE_ID = '2026.11.28-2328';
export const OTA_BUILTIN_VERSION = '1.1.0';
export const OTA_BASE_URL =
  ((import.meta as any).env?.VITE_OTA_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ||
  '';
