# Continuité des applications mobiles (EF Alerte & SN Chasse) — Transition vers OVHcloud

## 1. Principe de transition sans coupure

Les applications **EF Alerte** (`com.eforets.alerte`) et **SN Chasse** (`com.eforets.chasse`) déjà installées sur le terrain pointent vers les anciennes URLs (`malicounda-api.onrender.com` et `eforets.pages.dev/ota`).

**Règle impérative :** Ne pas couper Render ni Cloudflare Pages tant que les terminaux terrain n'ont pas été migrés.

## 2. Versions et composants nécessitant une mise à jour

1. **Applications mobiles Capacitor compilées avant le Lot 6D3** (`OTA_BUILTIN_BUNDLE_ID <= 2026.11.28-2328`, version `1.1.0`) :
   - Leur bundle embarqué contient l'ancien fallback `malicounda-api.onrender.com/api` et `OTA_BASE_URL = https://eforets.pages.dev/ota`.
   - **Stratégie de transition recommandée :**
     1. Mettre en ligne l'infrastructure OVHcloud (PWA + `/api` + `/ota` sur la même origine HTTPS).
     2. Publier une **dernière mise à jour OTA** sur l'ancien canal (`eforets.pages.dev/ota`) contenant le nouveau bundle pointant vers l'URL OVH (`VITE_API_BASE_URL` et `VITE_OTA_BASE_URL`), afin de migrer automatiquement les appareils connectés.
     3. Compiler et distribuer les nouveaux **APK Android** et **IPA iOS** avec `VITE_API_BASE_URL`, `VITE_OTA_BASE_URL`, `OTA_BASE_URL` et `CAPACITOR_ALLOW_NAVIGATION` renseignés pour le domaine OVH.
     4. Après vérification de la bascule du parc mobile (via le **Centre de gestion des API** `/superadmin/api-center`), planifier l'arrêt de Render et de Cloudflare Pages au **Lot 6D5**.

## 3. Références conservées intentionnellement jusqu'au Lot 6D5

- `render.yaml` et `wrangler.toml` : supprimés du dépôt pour éviter toute réintroduction de configuration Render/Cloudflare dans les builds.
- `client/src/components/AlerteApkNotifications.tsx` et `scripts/download_tiles.ts` : simples commentaires / User-Agent de contact non opérationnels.
