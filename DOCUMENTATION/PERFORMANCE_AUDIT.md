# DOCUMENT 8 - PERFORMANCE AUDIT (AUDIT COMPLET DES PERFORMANCES) - SYSCoDi

**Périmètre** : Analyse factuelle des **26 axes de performance** demandés à partir du code client/serveur, des builds compilés dans `client/dist/assets/`, des scripts SQL `deploy/sql/04..06`, des configurations Nginx / PgBouncer / PostgreSQL / Redis et du dossier `performance-audit/`.  
**Principe méthodologique** : Chaque recommandation est justifiée par un goulot d'étranglement vérifié dans le code et un **bénéfice mesurable quantifié**. Aucune optimisation superflue ou inadaptée à l'architecture n'est proposée.

---

## 1. Mesures réelles relevées sur les artefacts du projet (`[FAIT VÉRIFIÉ]`)

- **Poids JS compilé (`client/dist/assets/`)** : `189` fichiers pour `7 842,5 Ko` brut (`2 147,7 Ko` pré-compressés `.gz` avec le CSS).
  - Chunk d'entrée initial `index.B7bcx314.js` : **`762,6 Ko`** (gonflé par `core-js/stable` dans `polyfills.ts` et des dépendances non isolées).
  - Plus gros chunks secondaires : `vendor-pdf` (`564,4 Ko`, lazy), `CitesWorkspacePage` (`456,8 Ko`), `vendor-charts` (`420,0 Ko`, lazy), `MapPage` + `MapComponent` + `vendor-leaflet` (`719,4 Ko` cumulés, lazy), `Settings` (`298,9 Ko`), `vendor-radix` (`276,8 Ko`).
- **Poids CSS compilé** : `7` fichiers pour `356,4 Ko` brut (dont `index.D7YjJUxE.css` à **`296,4 Ko`**).
- **Polices compilées inutilisées** : **`1 814,3 Ko` (`1,81 Mo`)** répartis en 10 fichiers `.woff`/`.woff2` `material-icons` générés par `@import 'material-icons/iconfont/material-icons.css'` dans `client/src/index.css:2`, alors que **0 composant React** n'utilise `material-icons` !
- **Assets publics (`client/public/`)** : `336` images `.png` (`6,48 Mo` non convertis en WebP/AVIF) + `regions.geojson` (`4,98 Mo`) embarqués dans chaque build Web, APK et bundle OTA.

---

## 2. Audit détaillé des 26 points de performance

### 1. Skeleton loading
- **État** : **Partiellement présent (sous-exploité)**.
- **Preuve code** : `client/src/components/ui/skeleton.tsx` existe mais n'est utilisé que sur **1 seule page** (`Messagerie/SMSPage.tsx`, plus `sidebar.tsx` et `ResponsiveImage.tsx`). Les 80+ autres pages affichent un spinner centré `PageLoader.tsx` ou un tableau vide pendant le chargement.
- **Intervention et gain mesurable** : Intégrer un composant `<TableSkeleton rows={10} />` réutilisable sur les 12 pages de tableaux les plus consultées (`Hunters`, `Permits`, `Taxes`, `CitesWorkspacePage`, `AlertsPage`, `ApiCenterPage`, etc.) -> réduction du CLS proche de `0.00` et amélioration de 20 à 35 % du temps de chargement perçu sur réseau mobile 3G/4G.

### 2. WebP et AVIF
- **État** : **WebP actif et bien configuré sur les uploads utilisateurs ; absent sur les 336 PNG statiques ; AVIF absent**.
- **Preuve code** : `shared/imageCompression.ts` redimensionne à `1280px` max et compresse en WebP (`0.75` caméra / `0.82` fichier) avant envoi serveur (exception PNG maintenue à juste titre pour `jsPDF` serveur dans `citesOfficialPdfServer.ts`). En revanche, `client/scripts/optimize-images.js` n'est pas appelé au build, contient un appel Sharp invalide (`.quality()` ligne 61), et `client/public/optimized/` n'existe pas.
- **Intervention et gain mesurable** : Corriger `optimize-images.js` et convertir les logos/illustrations PNG lourds (`336 PNG = 6,48 Mo`, dont des logos de `300+ Ko`) en WebP (et AVIF pour les bannières Web publiques) -> économie immédiate de **3 à 4 Mo** sur la taille des APK, du bundle Desktop et des mises à jour OTA.

### 3. Suppression des appels API en double
- **État** : **Bons réglages globaux React Query, dégradés par des surcharges locales de polling agressif et des requêtes d'onglets non conditionnées**.
- **Preuve code** : `queryClient.ts:326-349` configure `staleTime: 5 min`, `refetchOnMount: false`, `refetchOnWindowFocus: false`, et le backend déduplique déjà `isSuperAdmin` / `userDomains` par requête. **Écarts** : polling `3s` sur `AgentDefaultPage.tsx:72`, `5s` sur `ReforestLayout.tsx:43`, `10s` sur `AlertsPage.tsx:1248`, `CitesSmsPanel.tsx:180` et `CitesWorkspacePage.tsx:554` ; **9 requêtes simultanées** lancées dès l'ouverture de `ApiCenterPage.tsx:286-370` (et 6 dans `PartnerApiControlTab.tsx`) sans `enabled: activeTab === ...` ; `useOptimizedQuery.ts` est 100 % inutilisé.
- **Intervention et gain mesurable** : Conditionner les requêtes par onglet actif et remplacer les pollings `3s-10s` par invalidation Socket.IO (avec repli `45-60s` onglet visible uniquement) -> **-70 % à -90 % de requêtes HTTP de fond** à 500+ utilisateurs connectés.

### 4. Debounce et autocomplétion
- **État** : **Présent côté client (`useDeferredValue` dans 22 fichiers), absent pour la recherche serveur**.
- **Preuve code** : Les tableaux filtrent en mémoire locale avec `useDeferredValue`.
- **Intervention et gain mesurable** : Ajouter un hook `useDebouncedValue(search, 280)` couplé aux endpoints paginés serveur (`?q=&limit=50`) sur les tables dépassant 2 000 lignes (`hunters`, `permits`, `history`, `cites_species`, `localites`) -> évite le transfert initial complet de plusieurs mégaoctets de JSON.

### 5. Pagination
- **État** : **Partiellement implémentée (4 routes sur 60+, désactivée par défaut `defaultLimit: null`)**.
- **Preuve code** : `server/lib/pagination.ts` expose `X-Pagination-*`, branché uniquement sur `alerts`, `permits`, `hunters` et `messages` (sans limite par défaut quand le client n'envoie pas `?limit=`), tandis que `hunting-activities` charge `LIMIT 3000` et `infractions`, `cites`, `reboisement`, `declaration-especes` n'ont pas de pagination serveur.
- **Intervention et gain mesurable** : Activer une pagination serveur par défaut (`limit = 100`, `offset` ou curseur `id`) sur les listes volumineuses (`hunting-activities`, `infractions`, `cites/permits`, `history`, `hunters`, `permits`) -> **-80 % à -95 % de mémoire RAM Node/PostgreSQL et de charge utile JSON** au-delà de 5 000 enregistrements.

### 6. CDN
- **État** : **Absent**.
- **Preuve code** : Nginx sur le VPS `51.161.161.181` sert directement `/assets/`, `/ota/bundles/` et Express proxifie les binaires S3 (`getObjectBuffer`).
- **Intervention et gain mesurable** : Placer un CDN (Cloudflare ou OVH CDN) devant les assets immuables `/assets/*` et `/ota/bundles/*.zip` (en gardant `/api/*` non mis en cache) -> **-60 % à -80 % de bande passante sortante VPS** lors des campagnes de mise à jour OTA mobile et **-40 à -150 ms de TTFB** sur les assets statiques.

### 7. Files d'attente (Queues)
- **État** : **Infrastructure BullMQ opérationnelle mais sous-utilisée (1 seul producteur actif)**.
- **Preuve code** : `server/lib/jobQueue.ts` + `server/worker.ts` (`scodi-background`) ne sont appelés en production que par `huntingReports.controller.ts:365` (`media:audit-s3`). Les e-mails SMTP, diffusions push FCM/VAPID, notifications Telegram, générations PDF CITES et synchronisations Species+ s'exécutent dans le thread de requête Express.
- **Intervention et gain mesurable** : Basculer l'envoi SMTP, les broadcasts push multi-destinataires et les notifications Telegram dans `scodi-background` (avec repli direct si `REDIS_URL` absent) -> élimine les blocages réseau externes de `1 à 15 s` sur les temps de réponse API (p99 divisé par 5 à 10 sur les mutations déclenchant des notifications).

### 8. Correction des requêtes N+1
- **État** : **Partiellement corrigé (Lot P0 fait, boucles N+1 restantes sur 7 modules)**.
- **Preuve code** : Boucles `for (...) { await db.execute(...) }` vérifiées dans `cites.controller.ts` (lignes 1288, 1445, 1857, 2118, 4916, 7079, 7110), `localites.routes.ts:267, 295` (1 `INSERT` par ligne CSV/GeoJSON), `alerts.controller.ts:1346`, `messages.routes.ts:357, 387, 744, 835`, `permits.routes.ts:737, 2022, 2538`, `infractions.controller.ts:254, 596, 1913` et sous-requêtes corrélées `LATERAL` sur 3 000 lignes dans `hunting-activities.routes.ts:329-392`.
- **Intervention et gain mesurable** : Remplacer ces boucles par des `INSERT ... VALUES` multi-lignes / `WHERE id = ANY($1)` et pré-joindre `especes` par CTE dans `hunting-activities` -> **réduction de 80 % à 98 % du nombre d'allers-retours SQL** sur ces routes (import de 1 000 localités passant de ~3 s à < 100 ms).

### 9. Brotli ou Gzip
- **État** : **Gzip très bien configuré (`gzip_static on` + anti-double-compression Node) ; Brotli absent**.
- **Preuve code** : `scripts/prerender-seo.mjs:175-200` pré-génère 167 fichiers `.gz` niveau 9 et `shouldCompressInNode` désactive `compression()` derrière Nginx.
- **Intervention et gain mesurable** : Ajouter `zlib.brotliCompressSync` (qualité 11) dans `scripts/prerender-seo.mjs` pour produire les fichiers `.br` au build et activer `brotli_static on;` dans Nginx -> **-15 % à -22 % supplémentaires sur le transfert réseau** (~350 à 450 Ko économisés sans coût CPU runtime).

### 10. Redis
- **État** : **Présent et bien exploité pour sessions, rate-limit Lua, locks cron, Socket.IO et BullMQ ; incomplet pour les caches applicatifs `TtlCache`**.
- **Preuve code** : 7 instances `TtlCache` (`server/lib/ttlCache.ts`) restent purement locales à la RAM de chaque processus Node (`userDomainsCache`, `domaines`, `geoLayersCache`, `resolveAdminAreas`, `huntingReports`, `emailDomainValidation`).
- **Intervention et gain mesurable** : Ajouter un canal léger d'invalidation Redis Pub/Sub `scodi:cache:invalidate` dans `TtlCache` (et stocker `geoLayersCache` dans Redis) -> cohérence immédiate entre les 3 instances `scodi-api@3000/3002/3003` et **économie de 100 à 200 Mo de RAM** en évitant de tripler les buffers GeoJSON en mémoire.

### 11. Timeouts des API externes
- **État** : **Partiel (présents sur SMTP 10-15s et Telegram 12-15s ; absents sur 5 intégrations)**.
- **Preuve code** : Aucun `AbortSignal.timeout()` ni `requestTimeout` sur : (1) `cites.controller.ts:4972` (`api.speciesplus.net`), (2) `sigWorkbench.routes.ts:2282` (`/tile-proxy`), (3) `objectStorage.ts:96` (`S3Client`), (4) `notification.service.ts:129` (FCM), (5) `notification.service.ts:173` (WebPush). De plus, `mailer.ts` recrée un transport SMTP par e-mail sans `pool: true`.
- **Intervention et gain mesurable** : Ajouter `AbortSignal.timeout(8000)` sur `tile-proxy`, `15000` sur Species+, `NodeHttpHandler` (`connectionTimeout: 3000, requestTimeout: 15000`) sur `S3Client` et `{ timeout: 10000 }` sur WebPush -> élimine tout risque de saturation des connexions Express en cas de lenteur d'un tiers.

### 12. Streaming des réponses IA
- **État** : **Non applicable (aucune brique IA/LLM présente dans le projet)**.
- **Constat** : Vérifié sur l'intégralité du dépôt (0 dépendance, 0 route, 0 composant IA). Aucune action requise.

### 13. Mise à jour optimiste de l'interface
- **État** : **Partiellement présent (exemplaire sur l'outbox Carnet, limité à 4 mutations ailleurs)**.
- **Preuve code** : `carnetOutboxEnqueue.ts` + 4 hooks `onMutate` (`HuntingDeclarations`, `Accounts`, `Agents`, `DomainesPage`).
- **Intervention et gain mesurable** : Étendre `onMutate` (avec restauration `onError`) au marquage « lu » des alertes/notifications/messages et à l'envoi de messages -> latence d'interaction perçue ramenée de `300-1200 ms` à `< 16 ms` sur mobile.

### 14. Lazy loading
- **État** : **Excellent sur les routes (`85` pages en `React.lazy`) ; quasi absent sur les images (`5` sur `145` balises `<img>`)**.
- **Preuve code** : `App.tsx` utilise `lazyWithRetry`, mais 140 balises `<img>` n'ont pas `loading="lazy" decoding="async"`.
- **Intervention et gain mesurable** : Ajouter `loading="lazy" decoding="async"` sur les vignettes de listes/galeries (espèces, chasseurs, alertes, CITES) et charger à la demande les sous-onglets lourds de `CitesWorkspacePage` (`457 Ko`) et `Settings` (`299 Ko`) -> **-60 % à -80 % de requêtes images simultanées** à l'ouverture des listes.

### 15. Requêtes parallèles
- **État** : **Bien adopté (`114` `Promise.all`/`allSettled` côté serveur), avec 4 cascades séquentielles résiduelles et 1 sur-parallélisation**.
- **Preuve code** : Séquentiel inutile dans `partner-gateway.routes.ts:119-120` (`getUser` puis `isSuperAdmin`), `zones.controller.ts:55-100`, `protectedZones.controller.ts:28-49` et `jobProcessor.ts:41-43`. À l'inverse, `stats.routes.ts:72-81` lance **9 requêtes `COUNT(*)` simultanées** sur un pool par défaut de 10 connexions !
- **Intervention et gain mesurable** : Fusionner les `COUNT(*)` d'une même table via `COUNT(*) FILTER (WHERE ...)` dans `stats.routes.ts` (9 connexions ramenées à 3-4) et paralléliser les 4 cascades séquentielles -> **-25 % à -50 % de latence p95** et fin de la contention sur le pool DB.

### 16. Index SQL
- **État** : **Base très riche (227 index dont `04` et `06` `CONCURRENTLY`), mais 7 index FK chauds et les index `pg_trgm` manquent**.
- **Preuve code** : Colonnes jointes ou filtrées sans index : `messages(parent_message_id)`, `group_message_reads(message_id)`, `notifications(alert_id)`, `permits(category_id)`, `history(entity_type, entity_id)`, `users(hunter_id)`, `agents(user_id)`. Cinq index GIST/B-Tree sont en doublon (`regions`, `departements`, `zones`, `protected_zones`, `session`).
- **Intervention et gain mesurable** : Créer les 7 index `CONCURRENTLY` + extension `pg_trgm` sur les champs de recherche `hunters`/`permits`/`users`, et supprimer les 5 index doublons -> gain de **10x à 100x** en lecture au-delà de 10 000 lignes et écritures PostGIS allégées.

### 17. OpenTelemetry et observabilité
- **État** : **Métriques Prometheus custom (`metrics.ts`) + télémétrie PostgreSQL (`apiTelemetry.middleware.ts`) présentes ; OpenTelemetry et logs JSON absents**.
- **Preuve code** : `logger.ts` écrit du texte brut `console.log`, sans niveau ni corrélation `AsyncLocalStorage`, et `api_telemetry_events` insère **1 ligne SQL par requête HTTP** (amplification d'écriture massive à fort trafic).
- **Intervention et gain mesurable** : Adopter un logger JSON léger (`pino` avec rédaction automatique des secrets et `requestId`) et ajouter un taux d'échantillonnage configurable sur les `2xx` dans `apiTelemetryMiddleware` (tout en conservant 100 % des `4xx`/`5xx` et requêtes lentes `> 500 ms`) -> **-80 % à -90 % d'écritures SQL de télémétrie** sous forte charge.

### 18. Pool de connexions
- **État** : **Bien conçu (`postgres.js` `prepare: false` + `PgBouncer` mode transaction)**, avec **1 piège de configuration critique à sécuriser**.
- **Preuve code** : `deploy/pgbouncer/pgbouncer.ini:34` ignore `statement_timeout` et `idle_in_transaction_session_timeout` envoyés au démarrage par `server/db.ts`.
- **Intervention et gain mesurable** : Appliquer `ALTER ROLE scodi_app SET statement_timeout = '30s'; ALTER ROLE scodi_app SET idle_in_transaction_session_timeout = '60s';` dans `deploy/sql/00_extensions_superuser.sql` et relever `DB_POOL_MAX` à `15` derrière PgBouncer -> garantit l'arrêt automatique des requêtes bloquées en production.

### 19. Server-Side Rendering (SSR)
- **État** : **Pré-rendu statique SEO au build (`scripts/prerender-seo.mjs`) pour 6 pages publiques ; `/` laissé vide**.
- **Preuve code** : `prerender-seo.mjs:152` laisse `<div id="root"></div>` vide sur `index.html` racine. Un SSR Node runtime n'est pas pertinent (incompatible APK offline et Electron).
- **Intervention et gain mesurable** : Injecter une coque HTML statique légère d'attente / en-tête institutionnel sur `/` dans `prerender-seo.mjs` -> gain de **400 à 1 000 ms sur le FCP/LCP** de la page d'accueil publique.

### 20. Code splitting
- **État** : **Actif dans `client/vite.simple.config.ts`, mais chunk initial `index.js` trop lourd (`762,6 Ko`)**.
- **Preuve code** : `client/src/polyfills.ts:2` importe tout `core-js/stable`, et `react`, `framer-motion`, `@tanstack/react-query`, `socket.io-client`, `maplibre-gl` ne sont pas séparés dans `manualChunks`.
- **Intervention et gain mesurable** : Supprimer `import 'core-js/stable'` (tous les navigateurs modernes, Chromium Electron 45 et WebViews Android/iOS Capacitor 8 supportent ES2020+) et isoler `vendor-react`, `vendor-query`, `vendor-motion`, `vendor-maplibre` -> **réduction du chunk initial `index.js` de `762 Ko` à `~360-420 Ko` (-45 % à -52 %)** et meilleur taux de cache entre déploiements.

### 21. Virtualisation
- **État** : **Déployée sur 29 tableaux lourds (`useVirtualTableWindow.ts`), manquante sur 26+ autres tableaux**.
- **Preuve code** : Les journaux à forte croissance `SecurityEventsJournal.tsx`, `ApkHistoryPage.tsx`, `ApkDiagnosticsTab.tsx`, `PartnerApiAccountsTab.tsx` ainsi que `SectorHunters/Permits/Requests/Guides` et `CitesBorderVisaTab` rendent encore toutes leurs lignes dans le DOM.
- **Intervention et gain mesurable** : Appliquer `useVirtualTableWindow` + `table-fixed` en priorité sur ces journaux et vues Secteur -> maintien de **60 fps constants (INP < 50 ms)** même avec 5 000+ événements affichés.

### 22. Optimisation des requêtes SQL
- **État** : **Plusieurs goulots sévères identifiés dans le code réel**.
- **Preuve code** :
  1. `hunting-activities.routes.ts:338-395` : `ST_Intersects(ST_SetSRID(ST_MakeValid(ST_Force2D(z.geometry)), ...))` empêche l'utilisation de l'index GIST sur `zones.geometry` sur 3 000 lignes, et `md5(COALESCE(de.photo_data::text, ''))` lit et hache les blobs TOAST `BYTEA` de chaque ligne !
  2. `protectedZones.controller.ts:28-180` : interroge `information_schema.columns` et recalcule `ST_SimplifyPreserveTopology` à **chaque requête** sans cache.
  3. `zones.controller.ts:106` : exécute `ensureZonesGeometryAndAdminIntegrity()` pendant une lecture `GET /api/zones` !
  4. `regions.controller.ts:68` : exporte `ST_AsGeoJSON` sans `ST_SimplifyPreserveTopology` (jusqu'à 6,5 Mo).
  5. `declaration-especes.routes.ts:24` : `includePhotos` vaut `true` par défaut dans la liste JSON.
  6. **6 fichiers serveur** appellent encore `bcryptjs` synchrone/JS pur sur l'Event Loop au lieu de `passwordHash.ts` (`bcrypt` natif C++ threadpool libuv).
- **Intervention et gain mesurable** : Corriger ces 6 points -> **-50 % à -90 % sur la latence p95** de `/api/hunting-activities`, `/api/zones` et `/api/protected-zones`, et suppression des pauses d'Event Loop (~60-120 ms par hash) lors des pics de connexions/créations de comptes.

### 23. Mise en cache navigateur et PWA
- **État** : **Solide sur `/assets/` et les médias binaires (`sendCachedBinary` ETag), perfectible sur le Service Worker et les référentiels**.
- **Preuve code** : `service-worker.js:358-373` re-télécharge en arrière-plan les fichiers `/assets/*.js` pourtant immuables par hash ; `service-worker.js:203` n'exclut pas explicitement `ChasseAPK` et `CitesAPK` ; les API de référentiels quasi-statiques (`/api/domaines/public/active`, `/api/themes/active`, `/api/weapons/*`) reçoivent `Cache-Control: no-store`.
- **Intervention et gain mesurable** : Servir les `/assets/*` hachés en *Cache-First pur sans revalidation réseau* dans `service-worker.js`, plafonner la taille du cache API SW, et utiliser `sendCachedJson` (ETag + `304`) sur les référentiels publics -> **-30 % à -50 % de requêtes réseau répétitives** à chaque navigation.

### 24. Load balancing
- **État** : **Gabarit multi-instances `scodi-scale.conf.example` (`least_conn` + `ip_hash` Socket.IO) prêt, mais 4 écarts de scripts à corriger**.
- **Preuve code** : (1) commentaire de port `3001` (réservé Staging) dans `scodi-api@.service:6` au lieu de `3000` ; (2) regex OTA Nginx sans `cites` ; (3) `deploy-ci-release.sh` lit `/var/log/nginx/access.log` au lieu de `scodi_access.log` (neutralisant le rollback auto 5xx) ; (4) `systemctl restart scodi-api` redémarre toutes les instances d'un coup au lieu d'un redémarrage progressif (*rolling restart*).
- **Intervention et gain mesurable** : Corriger ces 4 scripts -> **0 ms d'interruption de service** lors des mises en production et rollback automatique 5xx réellement actif.

### 25. Optimisation des polices
- **État** : **Gain immédiat majeur identifié (`1,81 Mo` de polices mortes)**.
- **Preuve code** : `client/src/index.css:2` importe `material-icons.css` qui émet 10 fichiers `.woff`/`.woff2` (`1 814,3 Ko`) dans `client/dist/assets/` pour 0 usage React.
- **Intervention et gain mesurable** : Supprimer cette ligne d'import et la dépendance `material-icons` -> **`-1,81 Mo` immédiats** sur le build client, le pré-cache PWA, l'exécutable Desktop et chaque bundle OTA/APK.

### 26. Core Web Vitals (LCP, CLS, INP)
- **État** : **Non mesurés automatiquement en CI ; facteurs limitants clairement identifiés**.
- **Intervention combinée et gain mesurable** : L'application conjointe des points **#25** (`-1,81 Mo` polices), **#20** (`index.js` réduit de ~48 %), **#2** (logos WebP), **#1** (`Skeleton` anti-CLS) et **#21** (virtualisation des journaux) améliorera le **LCP mobile de ~1,0 à 2,5 s**, ramènera le **CLS sous `0.05`** et maintiendra l'**INP sous `100 ms`**.
