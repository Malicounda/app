# Continuité des applications mobiles (EF Alerte & SN Chasse) — Architecture OVHcloud

## 1. Statut de la migration (complétée côté backend)

L'infrastructure officielle de production est désormais hébergée intégralement sur le **VPS OVHcloud (`https://syscodi.org`)** avec PostgreSQL 16 + PostGIS local (`scodi_prod`).

- L'ancien backend **Render** (`malicounda-api.onrender.com`, service `srv-d83nfj77f7vs7392fp70`) et l'ancienne base **Supabase** (`botmsymjatdnizqtneoi`) ont été **décommissionnés et supprimés définitivement** le `2026-12-04`.
- Aucune dépendance backend ni stockage de production ne repose plus sur Render ou Supabase.

## 2. Applications mobiles Capacitor (`EF Alerte` & `SN Chasse`)

- Les nouveaux builds **APK Android** et **IPA iOS** doivent être compilés exclusivement avec :
  - `VITE_API_BASE_URL=https://syscodi.org/api`
  - `VITE_OTA_BASE_URL=https://syscodi.org/ota`
  - `OTA_BASE_URL=https://syscodi.org/ota`
  - `CAPACITOR_ALLOW_NAVIGATION=syscodi.org`
- Les anciens terminaux embarquant un bundle antérieur au Lot 6D3 doivent recevoir les nouveaux APK/IPA pointant sur `https://syscodi.org`.

## 3. Règles de propreté du dépôt

- `render.yaml` et `wrangler.toml` : supprimés du dépôt pour éviter toute réintroduction de configuration Render/Cloudflare dans les builds.
- `scripts/prerender-seo.mjs` et `server/__tests__/productionConfig.test.ts` maintiennent des garde-fous automatiques bloquant toute régression vers les anciennes URLs.
