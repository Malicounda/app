# RAPPORT DES CORRECTIONS P0 — SYSCoDi

**Date :** 2026-12-01  
**Branche Git :** `syscodi-seo-mobile-step7` (`HEAD` : `d0b113d`, aucune fusion dans `main`)  
**Périmètre :** Corrections logicielles ciblées P0 dans le dépôt local uniquement.  
**Protection de la production :** **100 % respectée** — aucune modification sur le VPS `51.161.161.181`, aucun déploiement sur `https://syscodi.org`, aucun redémarrage de service, aucune migration SQL exécutée en production, aucune modification d'APK publiés, aucun test de charge sur la production.

---

## 1. Problèmes confirmés (vérification directe dans le code source)

Chaque point signalé dans `performance-audit/rapport-performance-syscodi.md` a été vérifié directement dans les fichiers sources avant toute intervention. Deux N+1 supplémentaires non listés initialement (`getGroupReadsWithUsers` dans `messages.routes.ts` et les rafales PostGIS/`readBy` dans `alerts.controller.ts`) ont également été découverts et corrigés.

| # | Problème | Statut vérification | Preuve exacte (fichier & lignes avant correction) |
| --- | --- | --- | --- |
| 1 | **N+1 explosif sur `GET /api/permits`** (admin + agents) | **Confirmé (pire qu'estimé : jusqu'à 4×N requêtes)** | `server/routes/permits.routes.ts:781-834`, `:874-928`, `:88-207` : `Promise.all(permits.map(computeValidityAndExpiry))` lançait jusqu'à 4 requêtes SQL par permis (`hunting_campaigns`, `settings`, `permit_categories`, `hunting_campaign_category_periods`). |
| 2 | **Double N+1 sur `GET /api/messages/sent`** | **Confirmé (2 boucles N+1)** | `server/routes/messages.routes.ts:479-492` (`Promise.all(storage.getMessagesByParent)`) **et** `:542-560` (`Promise.all(storage.getGroupReadsWithUsers)`). |
| 3 | **Thundering-herd PostGIS sur `territorialKpi.routes.ts`** | **Confirmé** | `server/routes/territorialKpi.routes.ts:507-548` : `speciesGeoCache` stockait la valeur *après* `await` dans `Promise.all`, provoquant des appels PostGIS parallèles dupliqués pour les mêmes coordonnées ; `prodRes` et `plantRes` (`:968-983`) exécutés séquentiellement. |
| 4 | **N+1 PostGIS & `readBy` sur les alertes** | **Confirmé (découverte additionnelle)** | `server/controllers/alerts.controller.ts:1389-1428` (`getReceivedAlerts` lançait `resolveAdministrativeAreas` sur chaque alerte même déjà enrichie, sans `LIMIT`) et `:1574-1649` (`getSentAlerts` lançait `resolveAdministrativeAreas` + 1 requête 4-JOIN `readBy` par alerte). |
| 5 | **Absence de pagination sur les listes volumineuses** | **Confirmé** | `permits.routes.ts:772`, `hunters.routes.ts:55,562`, `messages.routes.ts:409,460`, `alerts.controller.ts:1323` : aucune prise en charge `limit`/`offset`. |
| 6 | **Appels répétés à `isSuperAdmin` (3× par requête, 6 SQL)** | **Confirmé** | `auth.middleware.ts:27` + `domain.middleware.ts:37` + `storage.getUserDomainsByUserId` (`storage.ts:3077`) appelaient tous `storage.isSuperAdmin` qui exécutait elle-même 2 requêtes SQL (`users` puis `super_admins`). |
| 7 | **Écritures sessions répétitives + absence de purge** | **Confirmé** | `server/index.ts:173` (`rolling: true`) forçait `INSERT ... ON CONFLICT DO UPDATE` sur `session` à chaque requête ; `CustomPGStore` ne purgeait jamais les sessions expirées. |
| 8 | **Polling messagerie agressif (5 s)** | **Confirmé** | `client/src/hooks/useInternalMessaging.ts:334-336` : appelait `/messages/inbox` + `/messages/sent` toutes les 5 s même onglet caché, alors que Socket.IO émet déjà `messaging-refresh-all` (`client/src/hooks/use-notifications.ts:315`). |
| 9 | **Opérations synchrones / bloquantes Event Loop** | **Confirmé** | `auth.controller.ts` utilisait `bcryptjs` (JS pur mono-thread) ; `messageAttachmentStorage.ts:176,205-240` utilisait `fs.writeFileSync`/`fs.readFileSync`/`fs.existsSync` et réécrivait le blob `BYTEA` en DB à chaque lecture disque ; `server/index.ts:573` instanciat `express.static()` à chaque requête non-API ; `statuses.controller.ts:106-257` faisait des `console.log(..., JSON.stringify(...))` dans des boucles. |
| 10 | **Double compression HTTP Node.js + Nginx** | **Confirmé** | `server/index.ts:143` activait `compression()` inconditionnellement alors que `deploy/nginx/scodi.conf.example:52` active déjà `gzip on`. |
| 11 | **Pools PostgreSQL secondaires `max: 1`** | **Confirmé** | `permitCategories.routes.ts:7` et `species.routes.ts:9` ouvraient chacun un pool `postgres(..., { max: 1 })` isolé hors `server/db.ts`. |
| 12 | **Absence de borne sur `POST /api/sync/batch`** | **Confirmé** | `server/routes/sync.routes.ts:246-265` acceptait un tableau `items` de taille illimitée. |

---

## 2. Corrections réalisées

1. **Anti-N+1 `GET /api/permits` + pagination rétrocompatible (`server/routes/permits.routes.ts`, `server/lib/pagination.ts`) :**
   - Ajout de `loadValidityBatchContext()` + `computeValidityAndExpiryWithContext()` : charge campagne active, config touriste (si nécessaire), catégories (`IN (...)`) et périodes de campagne (`IN (...)`) **une seule fois en O(1) (≤ 4 requêtes SQL)** pour toute la page (branches admin et agent/sub-agent).
   - Prise en charge sécurisée de `?limit=&offset=` / `?page=` (en-têtes `X-Pagination-Limit`, `X-Pagination-Offset`, `X-Pagination-Count`) tout en conservant un tableau JSON pur pour ne casser aucun client Web/mobile.

2. **Anti-N+1 double sur `GET /api/messages/sent` + pagination `/inbox` et `/sent` (`server/storage.ts`, `server/routes/messages.routes.ts`) :**
   - Ajout de `storage.getMessagesByParentIds(parentIds)` et `storage.getGroupReadsWithUsersByMessageIds(messageIds)` utilisant `inArray(...)`.
   - `GET /api/messages/sent` exécute désormais **2 requêtes batch** au lieu de `N + M` requêtes parallèles, avec repli défensif si un mock ne définit pas la méthode batch.
   - Pagination optionnelle `?limit=&offset=` propagée jusqu'au SQL (`getMessagesBySender`, `getMessagesByRecipient`).

3. **Anti-N+1 PostGIS & `readBy` sur les alertes + `territorialKpi` (`server/controllers/alerts.controller.ts`, `server/routes/territorialKpi.routes.ts`) :**
   - `getReceivedAlerts` : pagination bornée (`defaultLimit: 200`, `maxLimit: 500`), aucun appel PostGIS si `region/departement/commune/arrondissement` sont déjà stockés en base, et déduplication par promesse en vol (`Map<string, Promise>`) sur les coordonnées manquantes.
   - `getSentAlerts` : chargement des accusés de lecture `readBy` en **1 requête batch** (`WHERE n.alert_id IN (...) AND n.is_read = true`) au lieu de `N` requêtes, sélection des colonnes territoriales stockées et déduplication PostGIS en vol.
   - `territorialKpi.routes.ts` : remplacement du cache valeur par un cache de promesses en vol (`speciesGeoPromiseCache`) et parallélisation de `prodRes` et `plantRes` via `Promise.all`.

4. **Pagination optionnelle sur `GET /api/hunters` & `GET /api/hunters/all` (`server/routes/hunters.routes.ts`) :**
   - Ajout de `?limit=&offset=` (max `1000`, `defaultLimit: null` pour préserver les vues existantes sans troncature surprise), et durcissement de l'échappement SQL sur `region` et `Number(userId)`.

5. **Déduplication `isSuperAdmin` & `user_domains` (`server/storage.ts`, `server/routes/middlewares/auth.middleware.ts`, `server/routes/middlewares/domain.middleware.ts`, `server/routes/sync.routes.ts`) :**
   - Consolidation de `storage.isSuperAdmin(userId)` de **2 requêtes SQL → 1 requête `LEFT JOIN`** (`users LEFT JOIN super_admins`).
   - Mémorisation **strictement scopée à la requête HTTP** (`req.__superAdminChecked` et `req.__userDomainsChecked`) : `isSuperAdmin` n'est plus appelée qu'**1 seule fois** (au lieu de 3×) et `domain.middleware.ts` passe `{ skipSuperAdminCheck: true }` à `storage.getUserDomainsByUserId()`. **Zéro fenêtre de cache périmé : une révocation prend effet immédiatement dès la requête suivante.**
   - Borne de sécurité `MAX_SYNC_BATCH_ITEMS = 100` ajoutée sur `POST /api/sync/batch`.

6. **Optimisation des sessions PostgreSQL (`server/utils/sessionStore.ts`, `server/index.ts`) :**
   - Passage de `rolling: true` à `rolling: false` : évite un `INSERT/UPDATE` complet + `Set-Cookie` sur chaque requête non mutante.
   - Throttling de `CustomPGStore.touch()` à **5 minutes par `sid`** (pour des sessions de 30 jours) via une `Map` bornée (10 000 entrées max), avec purge automatique horaire des sessions expirées (`DELETE FROM session WHERE expire <= CURRENT_TIMESTAMP`). `set()` et `destroy()` restent **100 % immédiats**.

7. **Polling messagerie client (`client/src/hooks/useInternalMessaging.ts`) :**
   - Intervalle de secours relevé de `5 s` → `45 s`, suspendu quand `document.visibilityState === 'hidden'`, et rafraîchi immédiatement au retour au premier plan (`visibilitychange`). La réception temps réel reste instantanée via l'événement Socket.IO `messaging-refresh-all` déjà câblé dans `use-notifications.ts:315`.

8. **Suppression des blocages Event Loop & double compression (`server/lib/passwordHash.ts`, `server/controllers/auth.controller.ts`, `server/lib/messageAttachmentStorage.ts`, `server/lib/productionConfig.ts`, `server/index.ts`, `server/controllers/statuses.controller.ts`) :**
   - `passwordHash.ts` utilise `bcrypt` natif (threadpool libuv non bloquant, 100 % compatible `$2a$`/`$2b$`) avec repli automatique transparent sur `bcryptjs`.
   - `messageAttachmentStorage.ts` migré vers `fs.promises` (zéro `writeFileSync`/`readFileSync`/`existsSync`) + déduplication du backfill `BYTEA` (évite de réécrire la pièce jointe en DB à chaque téléchargement).
   - `shouldCompressInNode()` désactive la compression Express lorsque la requête arrive derrière Nginx en production (`X-Forwarded-For`/`X-Forwarded-Proto`), évitant la double compression CPU (surchargeable via `DISABLE_APP_COMPRESSION` / `ENABLE_APP_COMPRESSION`).
   - `express.static(clientDir)` hissé hors du middleware par requête ; `pingInterval` Socket.IO aligné sur `25 000 ms` (`pingTimeout: 20 000 ms`) ; logs debug `JSON.stringify` de `statuses.controller.ts` conditionnés à `DEBUG_STATUSES=true`.

9. **Consolidation des pools PostgreSQL & proposition d'index (Phase 3) :**
   - Suppression des 2 pools secondaires `max: 1` dans `permitCategories.routes.ts` et `species.routes.ts` : réutilisation directe du pool partagé `{ db, pg }` de `server/db.ts`.
   - `server/db.ts` conserve le défaut conservateur `max: 10` (aucune augmentation arbitraire) tout en permettant un réglage borné via `DB_POOL_MAX` (`[5..50]`) lors des tests sur base de préproduction.
   - Création du script SQL autonome (non exécuté) `performance-audit/scripts-monitoring/proposed-indexes-p0.sql` avec 9 index `CREATE INDEX CONCURRENTLY`, leur coût, leur utilité, les commandes `EXPLAIN (ANALYZE, BUFFERS)` et leur rollback `DROP INDEX CONCURRENTLY`.

---

## 3. Fichiers modifiés et créés

### Fichiers applicatifs modifiés
- `server/db.ts` — pool borné configurable `DB_POOL_MAX` (défaut `10`) + export `sqlClient`.
- `server/index.ts` — filtre anti-double-compression, `rolling: false`, `express.static` hissé, Socket.IO `pingInterval: 25000 / pingTimeout: 20000`.
- `server/storage.ts` — `getMessagesByParentIds`, `getGroupReadsWithUsersByMessageIds`, pagination optionnelle messages, `isSuperAdmin` en 1 requête `LEFT JOIN`, `skipSuperAdminCheck` sur `getUserDomainsByUserId`.
- `server/utils/sessionStore.ts` — throttling `touch()` (5 min), cache borné, purge horaire `pruneExpired()`.
- `server/lib/productionConfig.ts` — ajout `shouldCompressInNode()`.
- `server/lib/messageAttachmentStorage.ts` — I/O disque 100 % asynchrone (`fs.promises`) + déduplication backfill `BYTEA`.
- `server/controllers/auth.controller.ts` — migration vers `passwordHash.ts` (`bcrypt` natif + fallback `bcryptjs`).
- `server/controllers/alerts.controller.ts` — pagination `getReceivedAlerts`/`getSentAlerts`, batch `readBy`, déduplication PostGIS en vol.
- `server/controllers/statuses.controller.ts` — garde `DEBUG_STATUSES=true` autour des logs debug verbeux.
- `server/routes/middlewares/auth.middleware.ts` — déduplication `isSuperAdmin` scopée requête (`__superAdminChecked`).
- `server/routes/middlewares/domain.middleware.ts` — réutilisation `__superAdminChecked` + `__userDomainsChecked` + `skipSuperAdminCheck: true`.
- `server/routes/permits.routes.ts` — élimination N+1 via `loadValidityBatchContext` + pagination optionnelle.
- `server/routes/messages.routes.ts` — élimination double N+1 dans `GET /sent` + pagination optionnelle `/inbox` et `/sent`.
- `server/routes/hunters.routes.ts` — pagination optionnelle `GET /` et `GET /all` + échappement SQL `region`.
- `server/routes/territorialKpi.routes.ts` — déduplication promesses PostGIS (`speciesGeoPromiseCache`) + parallélisation `prodRes`/`plantRes`.
- `server/routes/sync.routes.ts` — réutilisation `__superAdminChecked` + borne `MAX_SYNC_BATCH_ITEMS = 100`.
- `server/routes/permitCategories.routes.ts` — suppression du pool `max: 1`, réutilisation `{ db, pg }`.
- `server/routes/species.routes.ts` — suppression du pool `max: 1`, réutilisation `{ db, pg }`.
- `client/src/hooks/useInternalMessaging.ts` — polling secours `5 s` → `45 s`, pause onglet caché + reprise sur `visibilitychange`.

### Nouveaux fichiers créés
- `server/lib/pagination.ts` — utilitaire de pagination sécurisé et rétrocompatible.
- `server/lib/passwordHash.ts` — wrapper `bcrypt` natif non bloquant avec fallback `bcryptjs`.
- `server/__tests__/p0Performance.test.ts` — 8 tests automatisés de non-régression, sécurité et comptage SQL.
- `performance-audit/scripts-monitoring/proposed-indexes-p0.sql` — proposition d'index `CONCURRENTLY` + `EXPLAIN (ANALYZE, BUFFERS)` + rollback.
- `performance-audit/rapport-corrections-p0.md` — présent rapport.

---

## 4. Résultats des tests

| Vérification | Commande exécutée | Résultat | Détails |
| --- | --- | --- | --- |
| **Baseline tests avant P0** | `npm test` | **PASS** | 9/9 suites, **62/62 tests réussis** (56,1 s) |
| **Suite P0 dédiée** | `jest server/__tests__/p0Performance.test.ts` | **PASS** | 1/1 suite, **8/8 tests réussis** |
| **Suite complète après P0** | `npm test` | **PASS** | **10/10 suites, 70/70 tests réussis, 0 échec** (87,8 s) |
| **Compilation TypeScript serveur** | `npm run build:server` (`tsc`) | **PASS** | Code retour `0`, 0 erreur de compilation |
| **Validation syntaxe TS client** | `esbuild.transformSync` sur `useInternalMessaging.ts` | **PASS** | `useInternalMessaging.ts TS syntax OK` |
| **Plans `EXPLAIN (ANALYZE, BUFFERS)` sur base PostgreSQL** | *Non exécuté* | **NOT TESTED** | Aucune instance PostgreSQL locale (`psql` absent du poste Windows) ni base de préproduction connectée ; commandes prêtes dans `proposed-indexes-p0.sql`. |

> **Incident détecté puis corrigé durant la validation :** lors du premier passage complet de `npm test`, `apiCenter.test.ts` et `apiV1.compat.test.ts` ont échoué sur un export nommé `sqlClient` absent de leurs mocks `../db.js`. La refonte immédiate de `permitCategories.routes.ts` et `species.routes.ts` sur les exports standards `{ db, pg }` a rétabli **10/10 suites vertes**.

---

## 5. Mesures avant / après

> **Distinction stricte :** seules les grandeurs effectivement mesurées en exécution isolée (tests Jest instrumentés et micro-benchmark Node.js v22.23.5) sont présentées comme mesurées ; aucune latence PostgreSQL réelle ni métrique k6 n'est extrapolée comme mesurée.

| Indicateur mesuré | Avant P0 | Après P0 | Gain mesuré | Preuve |
| --- | --- | --- | --- | --- |
| Appels `storage.isSuperAdmin` par requête domaine (`GET /api/reboisement/ping`) | **3 appels** (6 SQL : 2/appel) | **1 appel** (1 SQL `LEFT JOIN`) | **-66,7 % appels / -83,3 % SQL** | `p0Performance.test.ts` test #1 + `storage.ts:3076` |
| Requêtes DB sur `GET /api/permits` pour 50 permis | **101 à 201 requêtes** (`1 + 50×(2..4)`) | **≤ 5 requêtes O(1)** (mesuré : 40 ms en mock) | **-95 % à -97,5 % requêtes SQL** | `p0Performance.test.ts` test #2 |
| Appels enfants/lectures sur `GET /api/messages/sent` (30 indiv. + 10 groupes) | **40 appels N+1** (`30 + 10`) | **2 appels batch** (mesuré : 29 ms en mock) | **-95 % appels DB** | `p0Performance.test.ts` test #3 |
| Appels PostGIS sur `GET /api/alerts/received` (3 complètes + 5 GPS identiques) | **8 appels PostGIS** | **1 appel PostGIS** (mesuré : 14 ms en mock) | **-87,5 % appels PostGIS** | `p0Performance.test.ts` test #4 |
| Requêtes `UPDATE session` sur 20 appels `CustomPGStore.touch()` consécutifs | **20 écritures SQL** | **1 écriture SQL** (fenêtre 5 min) | **-95 % écritures session** | `p0Performance.test.ts` test #5 |
| Vérification de 10 mots de passe concurrents (coût bcrypt 10, Node v22.23.5) | **`834,5 ms`** (`bcryptjs` JS pur) | **`244,6 ms`** (`bcrypt` natif C++ threadpool) | **3,41× plus rapide (-70,7 % temps total)** | Benchmark Node.js exécuté le 2026-12-01 |
| Fréquence polling de secours messagerie (onglet actif / onglet caché) | **24 req/min** (actif & caché) | **2,67 req/min actif / 0 caché** | **-89 % actif / -100 % arrière-plan** | `useInternalMessaging.ts:331-355` |
| Pools PostgreSQL isolés `max: 1` | **2 pools bloquants** | **0 pool isolé** (pool unique partagé) | **100 % éliminés** | `permitCategories.routes.ts`, `species.routes.ts` |

---

## 6. Contrôles de sécurité et non-régression (Phase 4)

- **Authentification & isolation multi-domaines :** tous les tests de `security.multiDomain.test.ts`, `apiCenter.test.ts` et `p0Performance.test.ts` (test #1) confirment que la déduplication scopée à la requête HTTP **ne crée aucune fenêtre de cache périmé** : un domaine révoqué ou un mauvais `X-Domain` retourne immédiatement `403`, un anonyme reçoit `401`.
- **Sessions & déconnexion :** `CustomPGStore.destroy()` reste synchrone côté base (suppression SQL immédiate + éviction du cache throttle), garantissant une invalidation instantanée à la déconnexion. Les cookies `HttpOnly`, `Secure` et `SameSite=lax` (`productionConfig.test.ts`) sont inchangés.
- **Validation des entrées & pagination :** `parsePaginationParams` rejette/ignore les valeurs négatives ou non numériques et borne `limit` à `maxLimit` (`500` ou `1000`). `hunters.routes.ts` échappe désormais les apostrophes sur `region` et force `Number(userId)`. `POST /api/sync/batch` rejette par `400` tout lot > 100 mutations.
- **Compatibilité API & applications mobiles (`EF Alerte`, `SN Chasse`) :**
  - Les réponses de `GET /api/permits`, `/api/hunters`, `/api/messages/inbox`, `/api/messages/sent`, `/api/alerts/received/:userId` et `/api/alerts/sent/:userId` restent des **tableaux JSON** identiques (métadonnées de pagination dans les en-têtes `X-Pagination-*`).
  - Les deux montages `/api/v1` et `/api` passent `apiV1.compat.test.ts` sans régression.
  - Les hashes de mots de passe existants (`bcryptjs` `$2a$`/`$2b$`) sont vérifiés avec succès par `bcrypt` natif (test #6).

---

## 7. Risques et limites

1. **Absence de mesure sur PostgreSQL réel (`EXPLAIN ANALYZE`) et de tests de charge k6 :** le poste local ne dispose ni de PostgreSQL ni de k6, et aucun environnement de préproduction n'est encore provisionné. Les gains réels en latence p95 et en débit (100–300 utilisateurs simultanés) devront être confirmés sur une préproduction représentative.
2. **Avertissement Jest open-handles préexistant :** le message Jest *"A worker process has failed to exit gracefully"* provient des timers internes de certains tests existants (`idempotency.test.ts` / `apiTelemetry.test.ts`) et n'est pas introduit par les corrections P0 (`CustomPGStore` utilise `.unref()` et désactive les tâches de fond quand `NODE_ENV=test`).
3. **Déploiement `bcrypt` natif sur VPS Ubuntu :** `bcrypt` est installé dans le `package.json` racine (`^6.0.0`). Si une image serveur minimale rencontrait un souci de binaire natif, `server/lib/passwordHash.ts` bascule automatiquement et silencieusement sur `bcryptjs` sans panne.
4. **Pagination par défaut sur `GET /api/alerts/received/:userId` (`defaultLimit: 200`) :** si un utilisateur possède plus de 200 alertes reçues et que le frontend ne demande pas encore `?offset=200`, seules les 200 plus récentes sont retournées par défaut (aligné sur le comportement existant `LIMIT 100` de `getSentAlerts`).

---

## 8. Modifications non réalisées et raisons

| Modification non réalisée | Raison |
| --- | --- |
| **Exécution des 9 index SQL (`proposed-indexes-p0.sql`)** | Interdiction formelle d'exécuter des migrations en production et absence de base de test locale ; script livré prêt à valider en préproduction avec rollback `CONCURRENTLY`. |
| **Cache Redis (`user_domains`, GeoJSON PostGIS, Socket.IO Redis Adapter) et PgBouncer** | Interdiction d'installer Redis/PgBouncer en production dans ce lot P0 ; relève de la Phase P1 sur préproduction. |
| **Augmentation de `DB_POOL_MAX` au-delà de `10`** | Conformément à la consigne *"Ne pas augmenter arbitrairement le nombre de connexions"*, le défaut reste à `10` et devient configurable via `DB_POOL_MAX` après mesure sur préproduction. |
| **Refonte SQL complète de `territorialKpi.routes.ts` (pousser les 8 agrégations en `GROUP BY` SQL) et réécriture PostGIS `protectedZones`/`zones`/`regions`** | Risque fonctionnel élevé sans base PostGIS réelle pour valider l'exactitude des calculs multi-domaines et géométries ; à traiter en Phase P1 avec base de test PostGIS et tests d'intégration SQL. |
| **Correction de `rateLimit` (`authLimiter` 20/15m/IP) et durcissement JWT Socket.IO** | Hors périmètre P0 pur / nécessite coordination client mobile et tests d'intégration sur préproduction. |
| **Fusion dans `main` / déploiement VPS / build APK** | Strictement interdit sans autorisation explicite. |

---

## 9. Recommandation pour la prochaine phase (Phase P1 — Préproduction & Validation réelle)

1. **Collecter les métriques passives du VPS de production** (`51.161.161.181`) avec les 3 scripts lecture seule de `performance-audit/scripts-monitoring/` (`audit-vps-passif.sh`, `audit-postgres-passif.sql`, `audit-nginx-passif.sh`).
2. **Provisionner un environnement de préproduction isolé** (clone anonymisé de `scodi_prod`) et y déployer la branche courante incluant ces corrections P0.
3. **Valider les 9 index proposés (`proposed-indexes-p0.sql`)** avec `EXPLAIN (ANALYZE, BUFFERS)` avant/après sur la base de préproduction.
4. **Lancer les campagnes k6 progressives** (`performance-audit/scenarios-k6/run-progressive-stages.sh`, paliers 10 → 50 → 100 → 200 → 300 VUs) avec `monitor-load-test.sh` pour obtenir les premières courbes mesurées reproductibles.
5. **Enchaîner sur le lot P1** (Redis local pour sessions/GeoJSON/Socket.IO Adapter, PgBouncer, tuning Nginx `upstream keepalive` + `worker_connections 4096`, multi-workers Node.js) uniquement sur la base des goulots mesurés en préproduction.
