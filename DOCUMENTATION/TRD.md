# DOCUMENT 2 - TECHNICAL REQUIREMENTS DOCUMENT (TRD) - SYSCoDi

**Projet** : SYSCoDi (`syscodi.org`)  
**Type d'architecture** : Monorepo TypeScript Full-Stack multi-canaux (Web/PWA, Android APK, iOS IPA, Desktop Electron) avec API REST versionnée, WebSockets temps réel, Worker BullMQ et base géospatiale PostgreSQL/PostGIS.  
**Sources vérifiées** : `package.json` (racine, `client/`, `server/`, `shared/`, `desktop-chasse/`), `tsconfig.json`, `client/vite.simple.config.ts`, `capacitor.config.ts`, `Dockerfile`, `docker-compose.scale.yml`, `deploy/*`, `.github/workflows/*`.

---

## 1. Langages et environnements d'exécution

| Couche | Langage / Runtime | Version vérifiée | Source de vérification |
|---|---|---|---|
| Runtime Serveur et CI | Node.js | `22.x` (`node:22-alpine` en Docker et CI ; `20.x` sur workflow macOS iOS) | `Dockerfile:2`, `.github/workflows/ci.yml`, `.github/workflows/build-ios-ipa.yml` |
| Gestionnaire de paquets | npm (workspaces `client`, `server`, `shared`) | `npm@10.9.2` | `package.json:7-12` |
| Typage statique | TypeScript | `~5.8.3` (racine, `server`, `shared`) / `^5.9.2` (`client`) | `package.json:205`, `client/package.json:118` |
| Shell Natif Android | Java (Android Gradle / Capacitor) | Capacitor Android `^8.6.3` (`ScodiSecureBridgeActivity`, `DeviceSecurityPlugin`) | `package.json:49`, `android/app/src/main/java/com/eforets/security/` |
| Shell Natif iOS | Swift / Xcode | Capacitor iOS `^8.6.3` | `package.json:55`, `ios/App/App/AppDelegate.swift` |
| Shell Desktop | Electron + Bytecode V8 (`bytenode`) | Electron `^45.6.1`, `electron-builder` `^26.18.0`, `bytenode` `^2.3.0` | `desktop-chasse/package.json:120-125` |
| Base de données et scripts SQL | SQL / PL/pgSQL / PostGIS | PostgreSQL 15/16 + PostGIS + `unaccent` + `pg_stat_statements` | `deploy/sql/00_extensions_superuser.sql`, `deploy/postgres/99-scodi-tuning.conf` |

---

## 2. Frameworks et bibliothèques (versions exactes vérifiées)

### 2.1 Backend (`package.json` racine et `server/package.json`)

| Catégorie | Bibliothèque | Version | Rôle effectif dans le code (`[FAIT VÉRIFIÉ]`) |
|---|---|---|---|
| Serveur HTTP | `express` | `^4.22.3` | API REST montée sur `/api/v1` et `/api` + service statique SPA |
| Sécurité HTTP | `helmet` | `^8.3.0` | En-têtes HSTS, `nosniff`, `Referrer-Policy` (`CSP` actuellement désactivée) |
| CORS | `cors` | `^2.8.5` | Double politique : stricte avec cookies sur l'app, ouverte sans cookies sur `/api/partner/v1` |
| Compression | `compression` | `^1.8.1` | Gzip dynamique côté Node (désactivé automatiquement derrière Nginx via `shouldCompressInNode`) |
| Rate Limiting | `express-rate-limit` + `rate-limit-redis` | `^7.1.3` / `^6.0.2` | Limiteurs `strictAdminLoginLimiter` (5/15m), `authLimiter` (25/15m), `apiLimiter` (1000/1m) |
| Sessions | `express-session`, `connect-redis`, `connect-pg-simple`, `memorystore` | `^1.18.1`, `^8.0.3`, `^10.0.0`, `^1.6.7` | Sessions `connect.sid` sur Redis (prioritaire) ou PostgreSQL `CustomPGStore` (`sessionStore.ts`) |
| Authentification | `jsonwebtoken`, `bcrypt`, `bcryptjs`, `passport` | `^9.0.3`, `^6.0.0`, `^3.0.2`, `^0.7.0` | JWT HS256 (`sid`, `token_version`), hachage mot de passe (`passport` est installé mais non utilisé) |
| ORM et Validation | `drizzle-orm`, `drizzle-zod`, `drizzle-kit`, `zod` | `^0.45.4`, `0.5.1`, `0.24.2`, `^3.24.4` | Requêtes typées, SQL paramétré `sql\`...\`` et schémas de validation |
| Drivers PostgreSQL | `postgres` (`postgres.js`), `pg`, `@neondatabase/serverless` | `^3.4.5`, `^8.16.0` (`^8.11.3` dans `server/`), `^0.10.4` | **`postgres` (`postgres.js`) est le driver principal** (`server/db.ts`) ; `@neondatabase/serverless` est inutilisé |
| Cache et Files | `ioredis`, `bullmq`, `node-cron` | `^6.1.1`, `^5.81.6`, `^4.2.1` | Cache/verrous Lua Redis, file `scodi-background` (`server/worker.ts`), cron maintenance 30 min |
| Temps réel | `socket.io`, `@socket.io/redis-adapter`, `ws` | `^4.8.1`, `^8.3.0`, `^8.23.1` | Diffusion temps réel multi-instances + bus de révocation `scodi:socket:control` |
| Stockage objet | `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` | `^3.1185.0` | Stockage binaire S3 / OVH Object Storage / MinIO (`server/lib/objectStorage.ts`) |
| Uploads fichiers | `multer` | `^2.5.0` | Réception multipart (pièces jointes, audio alertes, chunks, shapefiles) |
| Notifications et Mail | `firebase-admin`, `web-push`, `nodemailer` | `^13.10.0`, `^3.6.7`, `^10.6.2` | Push FCM natif Android/iOS, Web Push VAPID, e-mails transactionnels et OTP SMTP TLS |
| PDF et QR | `jspdf`, `jspdf-autotable`, `qrcode` | `^4.2.1`, `^5.0.2`, `^1.5.4` | Génération PDF officielle e-CITES côté serveur (`citesOfficialPdfServer.ts`) |
| Géospatial (SIG) | `shapefile`, `proj4`, `wkx` + pont CLI `ogr2ogr` | `^0.6.6`, `^2.19.10`, `^0.5.0` | Lecture Shapefile/DBF, reprojection EPSG, parsing WKB/WKT et conversion multi-formats |
| Documentation API | `js-yaml` | `^4.3.2` | Chargement de `docs/openapi.yaml` dans le Centre API SuperAdmin |
| Tests Backend | `jest`, `ts-jest`, `supertest` | `^29.7.0`, `^29.3.4`, `^6.0.3` | 25 suites de tests unitaires et d'intégration dans `server/__tests__/` |

### 2.2 Frontend, Mobile et Desktop (`client/package.json` et racine)

| Catégorie | Bibliothèque | Version (`client` / `root`) | Rôle effectif dans le code (`[FAIT VÉRIFIÉ]`) |
|---|---|---|---|
| UI Core | `react`, `react-dom` | `^18.2.0` / `^18.3.1` | SPA React 18 avec `useDeferredValue` et `React.lazy` (85 pages chargées à la demande) |
| Bundler | `vite`, `@vitejs/plugin-react`, `terser` | `^6.4.6`, `^4.7.0`, `^5.44.0` | Build de production via `client/vite.simple.config.ts` |
| Routage | `wouter` *(actif)*, `react-router-dom` *(mort)* | `^3.1.4` / `^3.3.5` | **`wouter` est l'unique routeur actif**, couplé au routeur opaque `/c/<uuid>` |
| État et Requêtes | `@tanstack/react-query`, `zustand` | `^5.17.19` / `^5.90.5`, `^5.0.5` | Cache serveur offline-aware (`staleTime: 5 min`) + store `useAppearanceStore` |
| Formulaires | `react-hook-form`, `@hookform/resolvers`, `zod` | `^7.49.3`, `^3.3.4`, `^3.22.4` | Formulaires typés et contrôles de saisie |
| Composants UI | `@radix-ui/react-*` (26 primitives), `vaul`, `cmdk`, `input-otp` | `1.x` / `2.x` | Modales, tiroirs, menus, onglets, cases OTP, palettes de commandes |
| Styles et Animations | `tailwindcss`, `tailwindcss-animate`, `framer-motion`, `class-variance-authority`, `tailwind-merge` | `^3.4.1`, `^1.0.7`, `^12.23.12` (`^11.13.1` root) | Design system institutionnel, thèmes dynamiques et animations |
| Notifications UI | `sonner` *(actif)*, `react-toastify` *(mort)* | `^1.7.4` / `^2.0.7` | Toasts unifiés via le wrapper `use-toast.ts` avec retour haptique mobile |
| Cartographie SIG | `leaflet`, `leaflet.markercluster`, `leaflet-draw`, `leaflet.vectorgrid`, `proj4leaflet`, `maplibre-gl`, `react-map-gl` | `^1.9.4`, `^1.5.3`, `^1.0.4`, `^1.3.0`, `^1.0.2`, `^5.24.1`, `^8.1.0` | Cartes SIG multi-couches, clustering, dessin polygonal, tuiles vectorielles |
| Graphiques et Données | `recharts`, `@tanstack/react-table`, `papaparse` | `^2.12.0`, `^8.21.3`, `^5.5.3` | Graphiques analytiques KPI et import/export CSV |
| Caméra QR | `qr-scanner` | `^1.4.2` | Lecture caméra des QR Codes (permis, e-CITES, guides) |
| Mobile Natif | `@capacitor/core`, `app`, `geolocation`, `haptics`, `local-notifications`, `preferences`, `push-notifications`, `splash-screen`, `status-bar`, `@capawesome/capacitor-live-update`, `@capawesome/capacitor-badge` | `^8.0.x` - `^8.10.0` | Conteneur natif Android (3 APK) et iOS, GPS terrain, vibrations, push FCM et mises à jour OTA |
| Tests Frontend | `vitest`, `fake-indexeddb` | `^4.1.8`, `^6.2.5` | Tests du moteur de synchronisation offline et du déverrouillage hors-ligne |

---

## 3. Architecture globale du système

```mermaid
flowchart TB
  subgraph Clients["Canaux Clients (Web, Mobile, Desktop, Partenaires)"]
    Web["Navigateur Web / PWA\n(React 18 + Wouter Opaque + IndexedDB v7 + SW v11)"]
    APK["3 APK Android Capacitor 8\n(SN Chasse, EF Alerte, SN e-CITES)\nScodiSecureBridgeActivity + FLAG_SECURE"]
    Desktop["Desktop Electron 45\n(SN Chasse Desktop - Bytenode .jsc)\nsetContentProtection(true)"]
    Partner["Systèmes et Portails Partenaires\n(X-API-Key scodi_live_* + PIN JSON)"]
  end

  subgraph Edge["Entrée VPS Production (syscodi.org - 51.161.161.181)"]
    Nginx["Nginx Reverse Proxy TLS 1.2/1.3\n(/assets immutable, /ota, gzip_static,\nleast_conn HTTP + ip_hash Socket.IO)"]
  end

  subgraph AppCluster["Couche Applicative Node.js 22"]
    API["Instances Express API\n(scodi-api@3000, 3002, 3003 | Staging: 3001)\n/api/v1 + /api + /api/partner/v1 + Socket.IO"]
    Worker["Worker BullMQ (scodi-worker.service)\nFile: scodi-background"]
  end

  subgraph DataLayer["Persistance, Cache et Stockage"]
    PgBouncer["PgBouncer\n(pool_mode = transaction, port 6432)"]
    PG[("PostgreSQL + PostGIS\n155 tables/vues, GIST/GIN/B-Tree")]
    Redis[("Redis 7\nSessions, Rate-limit Lua, Locks,\nSocket.IO Adapter, BullMQ")]
    S3[("Stockage Objet S3 / OVH / MinIO\n+ Repli BYTEA / uploads disque")]
  end

  subgraph Externals["Services Externes"]
    SMTP["Serveur SMTP TLS\n(OTP 6 chiffres + Alertes)"]
    FCM["Firebase Cloud Messaging\n+ Web Push VAPID"]
    TG["Telegram Bot API\n(Télécommande privée SuperAdmin)"]
    SP["API CITES Species+\n+ Serveurs de tuiles SIG"]
  end

  Web --> Nginx
  APK --> Nginx
  Desktop --> Nginx
  Partner --> Nginx
  Nginx --> API
  API --> PgBouncer --> PG
  Worker --> PgBouncer
  API --> Redis
  Worker --> Redis
  API --> S3
  Worker --> S3
  API --> SMTP
  API --> FCM
  API --> TG
  API --> SP
```

---

## 4. Base de données, Cache, Files d'attente et CDN

### 4.1 Base de données
- **Moteur** : PostgreSQL avec extensions `postgis` (géométries SRID 4326 et reprojections UTM 28N `32628`), `unaccent` (recherche insensible aux accents) et `pg_stat_statements`.
- **Connexion et Pool** :
  - Côté Node.js (`server/db.ts`, `server/lib/dbPoolConfig.ts`) : pool unique `postgres.js` borné entre `5` et `50` connexions (défaut `10` par processus), `prepare: false` pour compatibilité PgBouncer en mode transaction, `statement_timeout: 30000` ms, `idle_in_transaction_session_timeout: 60000` ms.
  - Côté PgBouncer (`deploy/pgbouncer/pgbouncer.ini`) : `pool_mode = transaction`, `max_client_conn = 300`, `default_pool_size = 20`, `reserve_pool_size = 5`, authentification `scram-sha-256`.
  - Tuning PostgreSQL (`deploy/postgres/99-scodi-tuning.conf`) : calibré pour un VPS SSD 8 vCPU / 22-24 Go RAM (`shared_buffers = 4GB`, `effective_cache_size = 14GB`, `work_mem = 16MB`, `random_page_cost = 1.1`).

### 4.2 Couches de cache
1. **Redis 7 (`server/lib/redisClient.ts`)** :
   - Sessions HTTP `connect-redis` (préfixe `scodi:sess:`).
   - Rate-limiting distribué `rate-limit-redis` (`scodi:rl:*`) et script Lua atomique `checkDistributedRateLimit` (OTP, API partenaires).
   - Verrous distribués Lua `acquireDistributedLock` (cron de maintenance 30 min).
   - Cache de révocation instantanée `singleSession.ts` et `token_version` (`deviceSecurity.ts`).
   - Adaptateur multi-instances Socket.IO + canal Pub/Sub `scodi:socket:control`.
2. **Cache mémoire local Node (`server/lib/ttlCache.ts`)** :
   - 7 instances `TtlCache` locales au processus (`userDomainsCache` 2 min, `domaines` 30 s, `geoLayersCache` 2 min, `resolveAdminAreas` 10 min, `huntingReports` 5-10 min, `emailDomainValidation` 10 min). *Limite identifiée : non synchronisées entre instances Node multiples.*
3. **Cache HTTP et Navigateur / Offline** :
   - `httpMediaCache.ts` : `ETag` SHA-1 + `304 Not Modified` sur les photos et le bootstrap carnet.
   - IndexedDB `permis-chasse-offline-db` v7 (19 stores, cache API 30j, carnet 7j, photos LRU 50 Mo).
   - Service Worker PWA `permis-chasse-cache-v11` (`client/public/service-worker.js`).

### 4.3 Files d'attente (Queues)
- **BullMQ (`server/lib/jobQueue.ts` + `server/worker.ts`)** : file `scodi-background` adossée à Redis (4 tentatives, backoff exponentiel 2 s, concurrence worker 4 par défaut).
- **État réel** : seuls 2 types de jobs existent (`media:audit-s3` et `maintenance:purge-expired`), et seul `media:audit-s3` est réellement appelé en production (`huntingReports.controller.ts:365`). Les envois SMTP, notifications push, appels Telegram et générations PDF restent exécutés en ligne dans le processus Express.

### 4.4 CDN
- **État réel (`[FAIT VÉRIFIÉ]`)** : **Aucun CDN externe** (Cloudflare, CloudFront ou OVH CDN) n'est configuré dans le code ou les gabarits Nginx. Tous les assets statiques (`/assets/*`), bundles OTA (`/ota/bundles/*.zip`), couches GeoJSON et médias S3 (proxifiés par Express) sont servis directement depuis le VPS unique `51.161.161.181`.

---

## 5. Services externes intégrés

| Service externe | Fichiers d'intégration | Protocole / Sécurité | Usage métier |
|---|---|---|---|
| **SMTP transactionnel** | `server/utils/mailer.ts` | SMTP TLS (`SMTP_*` et `RESET_SMTP_*`, timeouts 10-15 s) | Envoi des codes OTP à 6 chiffres (reset mot de passe, activation, changement d'e-mail), alertes sécurité et formulaire support |
| **Stockage Objet S3** | `server/lib/objectStorage.ts` | AWS SDK v3 S3 (compatible OVH Object Storage / MinIO) | Stockage des pièces justificatives chasseurs, photos d'espèces/prélèvements et pièces jointes messagerie (`s3://<key>`) |
| **Firebase Cloud Messaging (FCM)** | `server/services/notification.service.ts` | `firebase-admin` (`serviceAccountKey.json` hors Git) | Notifications push natives Android/iOS avec deep-link hybride |
| **Web Push VAPID** | `server/controllers/push.controller.ts`, `notification.service.ts` | `web-push` (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) | Notifications push navigateur Web/PWA |
| **Telegram Bot API** | `server/lib/partnerTelegram.ts`, `partner-gateway.routes.ts` | HTTPS `api.telegram.org` (timeout 12-15 s) + webhook secret vérifié par `timingSafeEqual` | Télécommande privée SuperAdmin : validation/rejet en 1 clic des paiements et appareils partenaires + relais messagerie support |
| **API CITES Species+** | `server/controllers/cites.controller.ts:4966` | HTTPS `api.speciesplus.net/api/v1/taxon_concepts` (`X-Authentication-Token`) | Synchronisation officielle de la taxonomie internationale CITES |
| **Fournisseurs Paiement UEMOA** | `server/lib/partnerBilling.ts` | Liens marchands Wave (`pay.wave.com`), Orange Money, Tigo/Yas et Alias/QR PI-SPI BCEAO | Règlement des abonnements API partenaires (mode preuve manuelle actif ; endpoint webhook `/webhooks/payments/:provider` en `501` prêt pour extension) |
| **Serveurs de tuiles cartographiques** | `server/routes/sigWorkbench.routes.ts:2255` | Proxy HTTPS liste blanche (OSM, OpenTopoMap, Esri ArcGIS, Google Maps `mt0-3`) | Fonds de carte SIG et export d'impression cartographique sans blocage CORS |

---

## 6. Hébergement, Infrastructure et Configuration de production

- **Hébergement Production** : VPS Linux OVH (`51.161.161.181`), domaine principal `https://syscodi.org` (`deploy/`, `.agents/skills/scodi-cicd-deploy/SKILL.md`).
- **Topologie des processus (`deploy/systemd/` et `deploy/nginx/`)** :
  - **Nginx** en frontal HTTPS (TLS 1.2/1.3, HSTS, `gzip_static on`, `client_max_body_size 55m`, buffers dédiés 8 Mo pour GeoJSON).
  - **Mode mono-instance** (`scodi-api.service`, port `3000`) ou **mode cluster horizontal** (`scodi-api@.service` sur ports `3000`, `3002`, `3003` avec load-balancing `least_conn` HTTP et `ip_hash` Socket.IO dans `scodi-scale.conf.example`).
  - **Instance Staging isolée** (`scodi-bench`, port `3001`, base `scodi_staging`).
  - **Worker BullMQ** (`scodi-worker.service`).
- **Pipeline CI/CD GitHub Actions (`.github/workflows/`)** :
  - `ci.yml` : compilation `shared` + `tsc` serveur/client + validation OpenAPI + tests Jest + tests Vitest + build complet + `npm audit` (bloquant sur `critical`) + scan de secrets **Gitleaks v8.30.1**.
  - `deploy.yml` : déploiement automatique sur Staging après succès CI sur `main`, et déploiement Production manuel protégé par confirmation `DEPLOY-PRODUCTION`, vérification SHA-256 de l'archive, bascule atomique de lien symbolique `/opt/scodi/current` et script de surveillance/rollback automatique `check-5xx-and-rollback.sh`.
  - `db-migrate.yml` : exécution contrôlée de migrations SQL avec sauvegarde `pg_dump` préalable obligatoire et vérification post-migration `02_verify_schema.sql`.
  - `build-ios-ipa.yml` : compilation macOS des archives iOS `.ipa`.
- **Sauvegardes (`deploy/backup/scodi-pg-backup.sh`)** : `pg_dump --format=custom --compress=9` vérifié par `pg_restore --list`, archive `uploads`, empreintes `SHA256SUMS`, rétention 7 jours / 4 semaines et synchronisation externe optionnelle via `rclone`.
- **Garde-fous de configuration production (`server/lib/productionConfig.ts`, `securitySecrets.ts`, `server/config.ts`)** :
  - Interdiction stricte de démarrer en `NODE_ENV=production` sans `DATABASE_URL`, `JWT_SECRET` (ou `JWT_TOKEN`) et `SESSION_SECRET`.
  - Cookies `httpOnly: true`, `secure: true`, `sameSite: 'lax'` par défaut, `trust proxy = 1`.

---

## 7. Anomalies techniques et écarts de dépendances identifiés

1. **Divergences de versions entre workspaces (`package.json` racine vs `client/` vs `server/`)** :
   - `react` : `^18.3.1` à la racine vs `^18.2.0` dans `client/package.json`.
   - `@tanstack/react-query` : `^5.90.5` à la racine vs `^5.17.19` dans `client/package.json`.
   - `framer-motion` : `^11.13.1` à la racine vs `^12.23.12` dans `client/package.json`.
   - `lucide-react` : `^0.453.0` à la racine vs `^0.294.0` dans `client/package.json`.
   - `sonner` : `^2.0.7` à la racine vs `^1.7.4` dans `client/package.json`.
   - `pg` : `^8.16.0` à la racine vs `^8.11.3` dans `server/package.json`.
2. **Bibliothèques redondantes ou mortes installées** :
   - **Routeurs** : `wouter` (actif) ET `react-router-dom` (mort, 2 fichiers orphelins).
   - **Toasts** : `sonner` (actif) ET `react-toastify` (0 import) ET `@radix-ui/react-toast` (0 import).
   - **Hachage mot de passe** : `bcrypt` natif (utilisé via `passwordHash.ts`) ET `bcryptjs` pur JS (encore appelé directement dans 6 fichiers serveur).
   - **Drivers SQL** : `postgres` (actif), `pg` (scripts/session store) ET `@neondatabase/serverless` (inutilisé).
   - **HTTP Client** : `fetch` natif (actif partout) ET `axios` (0 import actif, `client/src/lib/axios.ts` mort) ET `node-fetch` (inutile sous Node 22).
   - **Polices/Icônes** : `material-icons` (`1.81 Mo` de polices compilées dans `client/dist/assets/` pour **0 composant React utilisateur**).
   - **Polyfills** : `core-js` (`import 'core-js/stable'` dans `polyfills.ts`) alourdissant inutilement le bundle principal moderne.
   - **Paquets parasites** : paquet npm `install` (`^0.13.0`) présent dans `dependencies` racine et client ; `passport` / `passport-local` non utilisés.
3. **Anomalies Docker et scripts de déploiement** :
   - `Dockerfile:22` exécute `npm run build` (qui ne compile que `shared` et `server`, **oubliant `npm run build:client`**) et copie tout `/app` (avec `devDependencies` et sources) dans l'image finale.
   - `deploy/scripts/deploy-ci-release.sh` ne redémarre pas `scodi-worker.service` et surveille `/var/log/nginx/access.log` au lieu de `/var/log/nginx/scodi_access.log`.
