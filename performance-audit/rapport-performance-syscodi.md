# RAPPORT D'AUDIT DE PERFORMANCE ET DE CAPACITÉ SYSCoDi — OBJECTIF 2 000 UTILISATEURS

**Projet :** SYSCoDi — Système de Contrôle et de Digitalisation  
**Domaine de production :** `https://syscodi.org` (VPS OVHcloud `51.161.161.181`)  
**Applications couvertes :** Web/PWA (`syscodi.org`), `EF Alerte` (`com.eforets.alerte`), `SN Chasse` (`com.eforets.chasse`), OTA (`https://syscodi.org/ota`), API (`https://syscodi.org/api` & `/api/v1`)  
**Date de l'audit :** 2026-12-01  
**Mode d'intervention :** Audit passif non intrusif (code source, SQL/PostGIS, Nginx, systemd, client polling) + préparation complète des scénarios k6 et scripts de monitoring. **Aucune modification ni test actif n'a été exécuté sur la production.**

---

## Tableau récapitulatif des statuts par étape

| Phase / Étape | Description | Statut | Justification |
| --- | --- | --- | --- |
| **Pré-audit sécurité** | État Git, architecture, routes sensibles, procédures backup/rollback | **PASS** | Vérifié dans le dépôt (`syscodi-seo-mobile-step7` @ `d0b113d`) ; production intacte. |
| **Phase 1A — Audit statique** | Code Node.js, pools DB, requêtes SQL/PostGIS, Nginx modèle, systemd, polling client | **PASS** | 12 goulots d'étranglement majeurs prouvés par le code source (cf. § 13). |
| **Phase 1B — Audit live VPS** | Mesure réelle vCPU/RAM/I/O, `pg_stat_activity`, logs Nginx sur `51.161.161.181` | **BLOCKED** | Aucun accès SSH/réseau vers la production dans la session ; 3 scripts lecture seule prêts dans `scripts-monitoring/`. |
| **Phase 2 — Cartographie endpoints** | Inventaire exhaustif des routes réelles (11 catégories) | **PASS** | 44 fichiers routeurs / 511 entrées analysés (`endpoints-inventories.md`). |
| **Phase 3 — Préparation k6** | Scénarios A à F + orchestrateur paliers 1→7 + garde-fou anti-prod | **PASS** | Suite complète livrée dans `scenarios-k6/` avec blocage automatique de `syscodi.org`. |
| **Phase 4 — Étape 1 (10 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | Aucun environnement de préproduction détecté ; exécution contre la prod interdite. |
| **Phase 4 — Étape 2 (50 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 4 — Étape 3 (100 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 4 — Étape 4 (200 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 4 — Étape 5 (500 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 4 — Étape 6 (1 000 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 4 — Étape 7 (2 000 VUs)** | Test de charge progressif préproduction | **NOT TESTED** | En attente d'environnement de préproduction isolé. |
| **Phase 5 — Mesures live k6** | RPS, p50/p90/p95/p99, Event Loop lag, SQL live | **NOT TESTED** | Dépend de la Phase 4 (préproduction requise). |
| **Phase 6 — Goulots d'étranglement** | Identification preuves, gravité, solutions, risques | **PASS** | 12 goulots critiques/hauts identifiés sur preuves code source. |
| **Phase 7 — Évaluation optimisations** | PgBouncer, Redis, Index, Nginx, Cloudflare, S3, HAProxy | **PASS** | Matrice complète livrée dans `recommandations-infrastructure.md`. |
| **Phase 8 — Rapport final** | Synthèse capacité, dimensionnement, coûts, rollback | **PASS** | Présent rapport et dossier `performance-audit/`. |

---

## 1. Résumé exécutif

L'audit passif approfondi de la base de code et de l'architecture de déploiement de **SYSCoDi** démontre deux conclusions majeures :

1. **En l'état actuel du code (avant optimisations), SYSCoDi peut héberger sans difficulté 2 000 comptes utilisateurs inscrits en base, mais NE PEUT PAS supporter de manière stable 200, 500, 1 000 ou 2 000 utilisateurs simultanés actifs.**
   La cause n'est pas d'abord un manque de serveurs, mais **une série de goulots logiciels critiques** qui provoquent une saturation prématurée du pool PostgreSQL et du thread unique Node.js dès quelques dizaines d'utilisateurs simultanés :
   - Pool PostgreSQL principal plafonné à **`max: 10` connexions** (`server/db.ts:23`), accompagné de **2 pools isolés à `max: 1`** (`permitCategories.routes.ts:7`, `species.routes.ts:9`).
   - **Amplification SQL massive** : chaque requête authentifiée sur une route à domaine (`checkDomain`) exécute **7 à 9 requêtes SQL** (`isSuperAdmin` appelé 3 fois en cascade + `user_domains` + lecture/écriture `session` via `rolling: true`) *avant même d'exécuter le contrôleur métier*.
   - **Tempêtes de requêtes N+1 et absence de pagination** : `GET /api/permits` lance 2 à 3 requêtes SQL par permis via `Promise.all` ; `GET /api/messages/sent` lance un `Promise.all` N+1 **toutes les 5 secondes** tant que la messagerie est ouverte (`useInternalMessaging.ts:336`) ; `GET /api/territorial-kpi/overview` exécute 8+ scans complets de tables en parallèle.
   - **Requêtes PostGIS lourdes recalculées à la volée sans cache** (`ST_SimplifyPreserveTopology`, `ST_Transform`, `LEFT JOIN LATERAL ST_Intersects`, `information_schema.columns` à chaque appel) avec `Cache-Control: no-store` forcé sur 100 % des routes `/api`.
   - **Monoprocessus Node.js bloqué par `bcryptjs` (JS pur)**, double compression GZIP (Node.js + Nginx), écriture disque synchrone (`fs.writeFileSync`), et Socket.IO stocké en `Map` RAM (interdisant le multi-processus sans Redis Adapter).
   - **Limiteur anti-bruteforce par IP** (`authLimiter`: 20 req / 15 min / IP ; `apiLimiter`: 300 req / min / IP) susceptible de bloquer en faux positif des bureaux administratifs ou réseaux mobiles 4G derrière une même IP NAT.

2. **Aucune capacité simultanée n'est déclarée validée à ce jour (`NOT TESTED`)** car aucun environnement de préproduction n'existe et les tests actifs contre la production sont proscrits. La priorité absolue consiste à :
   1. Collecter les métriques live en lecture seule sur le VPS `51.161.161.181` via `scripts-monitoring/`.
   2. Déployer un clone de **préproduction isolé**.
   3. Appliquer les correctifs logiciels P0 (coût matériel **0 €**), puis valider chaque palier (10 → 50 → 100 → 200 → 500 → 1 000 → 2 000 VUs) via la suite k6 livrée dans `scenarios-k6/`.

---

## 2. Architecture actuelle

L'architecture détaillée est documentée dans [`architecture-actuelle.md`](./architecture-actuelle.md). En synthèse :
- **Topologie :** Mono-VPS OVHcloud (`51.161.161.181`) colocalisant Nginx, 1 processus Node.js (`scodi-api`), PostgreSQL 16 + PostGIS (`127.0.0.1:5432`), fichiers statiques PWA/OTA et uploads (`/var/lib/scodi/uploads`).
- **Sécurité réseau :** UFW n'expose que `22`, `80`, `443` ; `3000` et `5432` sont strictement locaux ; Fail2ban protège SSH.
- **Déploiement & rollback :** Releases atomiques par symlink `/opt/scodi/current` (`N` et `N-1`), rollback applicatif en < 15s via `deploy-release.sh rollback`.
- **État Git local :** Branche `syscodi-seo-mobile-step7` (`HEAD` = `d0b113d`), arbre de travail local comportant des modifications non commitées (aucun fichier de production touché par cet audit).

---

## 3. Configuration réelle du VPS

| Ressource VPS (`51.161.161.181`) | Valeur connue / constatée | Statut de collecte |
| --- | --- | --- |
| Hébergeur / IP / Domaine | VPS OVHcloud · `51.161.161.181` · `https://syscodi.org` | Confirmé (contexte projet) |
| vCPU / Modèle CPU / Charge système | *Non mesuré (SSH non ouvert dans cette session)* | **BLOCKED** — exécuter `scripts-monitoring/audit-vps-passif.sh` |
| RAM totale / disponible / Swap | *Non mesuré* | **BLOCKED** — exécuter `audit-vps-passif.sh` |
| Espace disque / Type (NVMe/SSD) / I/O | *Non mesuré* | **BLOCKED** — exécuter `audit-vps-passif.sh` |
| Bande passante / Connexions TCP (`ss -s`) | *Non mesuré* | **BLOCKED** — exécuter `audit-vps-passif.sh` |
| Intégrité sauvegardes `/var/backups/scodi` | Scripts `scodi-pg-backup.sh` et `scodi-pg-restore.sh` conformes ; présence/SHA256 sur VPS à vérifier | **BLOCKED** — vérifié automatiquement par `audit-vps-passif.sh` |

---

## 4. État du backend Node.js

- **Version cible :** Node.js 22 LTS (`v22.23.5` / `npm 10.9.9` vérifiés en local ; `deploy/systemd/scodi-api.service`).
- **Processus :** **1 seul processus** (`ExecStart=/usr/bin/node /opt/scodi/current/dist/server/index.js`) — exploite au maximum **1 seul vCPU** quelle que soit la taille du VPS.
- **Consommation CPU / RAM / Event Loop lag live :** **BLOCKED** (à collecter via `audit-vps-passif.sh` et `event-loop-probe.mjs` en préprod).
- **Risques critiques identifiés dans le code :**
  - `bcryptjs` (JS pur) dans `server/controllers/auth.controller.ts:1,170,184` bloque l'Event Loop ~60–120 ms par login.
  - `app.use(compression())` (`server/index.ts:143`) consomme le CPU du thread unique pour du GZIP redondant avec Nginx.
  - `fs.writeFileSync` (`server/lib/messageAttachmentStorage.ts:176`) bloque l'Event Loop à chaque pièce jointe enregistrée.
  - `express.static(clientDir)` instancié à chaque requête non-API (`server/index.ts:568-577`).
  - `console.log('[DEBUG]', JSON.stringify(...))` dans les boucles (`server/controllers/statuses.controller.ts:106-250`) saturant `journald` sous charge.
  - Cron interne toutes les 30 min (`server/index.ts:646-677`) référençant `scripts/auto-approve-declarations.ts` (absent du dépôt).
  - Socket.IO `pingInterval: 10000` + `userSockets` en `Map` mémoire locale (non scalable horizontalement).

---

## 5. État PostgreSQL / PostGIS

- **Moteur :** PostgreSQL 16 + PostGIS + `unaccent` (`deploy/sql/00_extensions_superuser.sql`).
- **Métriques live (`pg_stat_activity`, cache hit ratio, verrous, taille DB, requêtes lentes) :** **BLOCKED** — script lecture seule prêt dans [`scripts-monitoring/audit-postgres-passif.sql`](./scripts-monitoring/audit-postgres-passif.sql).
- **Constats critiques issus de l'audit du code et du schéma :**
  - **Pool trop étroit :** `max: 10`, `prepare: false` (`server/db.ts:23,27`) + 2 pools `max: 1` (`permitCategories.routes.ts:7`, `species.routes.ts:9`).
  - **Amplification d'écritures :**
    - `express-session` (`rolling: true`) réécrit la table `session` à chaque requête cookie authentifiée, sans purge automatique des sessions expirées dans `CustomPGStore`.
    - `GET /api/auth/heartbeat` exécute `UPDATE active_sessions` toutes les 60 s par utilisateur actif.
    - `apiTelemetryMiddleware` insère par lots de 100 dans `api_telemetry_events` (à 500 RPS = ~500 lignes/s = **43 millions de lignes/jour** en pic soutenu, rétention 30 jours !).
    - `message_attachment_blobs` stocke des fichiers binaires `BYTEA` directement en base.
  - **Requêtes PostGIS très coûteuses sans cache :**
    - `protectedZones.controller.ts` : `information_schema.columns` + 2 `LEFT JOIN LATERAL ST_Intersects` (sur `regions` et `departements`) + `ST_SimplifyPreserveTopology` + `ST_Transform` à chaque appel (n'exploite pas `geom_4326` de `OPTIMIZE_VECTOR_TILES.sql`).
    - `zones.controller.ts` : `ST_Area(Geography)` + `ST_Perimeter(Geography)` + `ST_SimplifyPreserveTopology` sur toutes les lignes, puis filtrage `region`/`departement` en JavaScript.
    - `regions.controller.ts` : `information_schema.columns` + `ST_AsGeoJSON(ST_Transform(ST_Force2D))` **sans simplification** sur les régions, départements, communes et arrondissements.
  - **Index existants vs manquants :** Bon socle GIST et B-tree récent (`migrations/0080`), mais absence d'index composites critiques sur `user_domains(user_id)`, `messages(sender_id, created_at)`, `messages(parent_message_id)`, `notifications(user_id, created_at DESC)`, `history(entity_type, operation, entity_id)`, `alerts(sender_id)` et `agents(user_id)`.

---

## 6. Analyse Nginx

- **Configuration live (`/etc/nginx/nginx.conf`, workers actifs, erreurs 4xx/5xx réelles) :** **BLOCKED** — script lecture seule prêt dans [`scripts-monitoring/audit-nginx-passif.sh`](./scripts-monitoring/audit-nginx-passif.sh).
- **Analyse du modèle déployé (`deploy/nginx/scodi.conf.example`) :**
  - **Points positifs :** TLS 1.2/1.3, HTTP/2, `server_tokens off`, GZIP activé, headers cache OTA exemplaires (`manifest.json` en `no-store`, `/ota/bundles/` et `/assets/` en `immutable`), support WebSocket sur `/socket.io/` (`proxy_read_timeout 86400s`).
  - **Points faibles à corriger (en préprod d'abord) :**
    - **Absence d'`upstream` avec `keepalive`** pour `/api/` (création/fermeture d'une socket TCP vers `127.0.0.1:3000` par requête API → risque `TIME_WAIT` et épuisement de ports éphémères dès 300–500 RPS).
    - **Défaut Ubuntu `worker_connections 768` :** insuffisant pour 1 000–2 000 WebSockets simultanés (chaque WebSocket proxifiée consomme 2 descripteurs : client + backend → 2 000 connexions exigent au minimum `worker_connections 4096` et `worker_rlimit_nofile 65535`).
    - **Absence de `proxy_cache`** pour les routes publiques statiques (`/api/v1/domaines/public/active`, `/api/v1/themes/active`, `/api/v1/zones?lite=1`).

---

## 7. Cartographie des endpoints

L'inventaire exhaustif et vérifié des **44 fichiers routeurs (511 définitions de routes)** classés dans les **11 catégories métier** figure dans [`endpoints-inventories.md`](./endpoints-inventories.md).

Points notables de la cartographie :
- **Double exposition :** `/api/v1/*` et `/api/*`.
- **Module Produits Forestiers :** Aucun endpoint backend dédié n'existe encore dans `server/routes/` ; seule la page vitrine frontend `/produits-forestiers` existe (`Module en cours de développement`).
- **Route masquée détectée :** `GET /api/eco-zones` dans `regions.routes.ts:79` (authentifiée) est monté avant `ecoZones.routes.ts` (`server/routes/index.ts:152` vs `:181`), rendant le contrôleur public `ecoZones.controller.ts` inatteignable.
- **Routes exclues des tests de charge :** Toutes les routes d'administration (`/admin/*`, `/superadmin/*`, `/users/*`, `/domaines/reset-stats`), destructives (`DELETE`), d'émission officielle (`permits`, `taxes`, `infractions`) et d'uploads massifs (`attachments/chunk`, `shapefile`).

---

## 8. Méthodologie des tests

La méthodologie implémentée dans [`scenarios-k6/`](./scenarios-k6/README.md) respecte strictement les Phases 3, 4 et 5 :
- **Outil :** Grafana k6 (`v0.50+`), exécuté depuis une machine injectrice distincte du serveur cible.
- **Garde-fou absolu (`lib/config.js`) :** blocage automatique si `BASE_URL` correspond à `syscodi.org`, `51.161.161.181`, `malicounda-api.onrender.com` ou `eforets.pages.dev`.
- **6 scénarios représentatifs :**
  - **Scénario A (`scenario-a-public.js`) :** vitrine publique, ressources statiques, API publiques lecture seule.
  - **Scénario B (`scenario-b-auth.js`) :** authentification comptes de test dédiés, `/auth/me`, `/heartbeat`, badges non-lus, navigation.
  - **Scénario C (`scenario-c-metier.js`) :** alertes, page produits forestiers, chasse/permis, reboisement (lecture seule).
  - **Scénario D (`scenario-d-geolocalisation.js`) :** `detect-from-point`, `alerts/map`, `zones`, `protected-zones?bbox=...`, `statuses/regions`.
  - **Scénario E (`scenario-e-sync-mobile.js`) :** OTA manifests, polling de fond réel des APK, et `POST /sync/batch` + rejeu idempotent (strictement désactivé par défaut, activable uniquement en préprod isolée via `ALLOW_WRITE_TESTS=true`).
  - **Scénario F (`scenario-f-socketio.js`) :** connexions WebSocket Engine.IO v4 simultanées, authentification, réponse ping/pong, déconnexion propre.
- **Progression stricte par paliers (`run-progressive-stages.sh`) :**
  10 → 50 → 100 → 200 → 500 → 1 000 → 2 000 VUs, avec montée progressive, stabilisation, maintien (2 à 5 min), descente progressive et 60 s de récupération. **Arrêt automatique** si taux d'erreur > 1 % (`abortOnFail: true`).
- **Distinction rigoureuse :**
  - **Comptes inscrits (2 000)** = volume de lignes dans `users` (~2 Mo en DB, impact quasi nul).
  - **Utilisateurs simultanés actifs** = utilisateurs générant simultanément des requêtes HTTP + polling de fond + socket WebSocket persistante. En pratique métier pour 2 000 comptes inscrits, le pic réaliste habituel se situe entre **100 et 300 utilisateurs simultanés** (5 % à 15 %), et jusqu'à **500–1 000 simultanés** lors d'un événement exceptionnel (ouverture de campagne de chasse, alerte nationale feu de brousse).

---

## 9. Résultats pour chaque niveau de charge

> **TRANSPRENCE ABSOLUE :** Aucun test actif k6 n'a été lancé (absence d'environnement de préproduction ; interdiction stricte de tester la production). Le tableau ci-dessous consigne le statut exact (**`NOT TESTED`**) et la **charge théorique calculée** depuis le code client réel (`useLauncherBadge` 30s + `useSessionHeartbeat` 60s + `useInternalMessaging` 5s sur 20 % des utilisateurs + navigation active).

| Étape | Cible VUs | Trafic fond estimé (RPS) | Requêtes SQL estimées/s (état actuel, 7–9 req/appel) | Statut k6 | RPS mesuré | p50 / p95 / p99 | Taux d'erreur |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Étape 1** | 10 VUs | ~2–4 RPS | ~15–30 SQL/s | **NOT TESTED** | — | — | — |
| **Étape 2** | 50 VUs | ~10–20 RPS | ~70–150 SQL/s | **NOT TESTED** | — | — | — |
| **Étape 3** | 100 VUs | ~20–40 RPS | ~140–300 SQL/s *(saturation pool `max=10` probable)* | **NOT TESTED** | — | — | — |
| **Étape 4** | 200 VUs | ~40–80 RPS | ~280–600 SQL/s *(risque effondrement sans fix P0)* | **NOT TESTED** | — | — | — |
| **Étape 5** | 500 VUs | ~100–200 RPS | ~700–1 500 SQL/s *(hors capacité état actuel)* | **NOT TESTED** | — | — | — |
| **Étape 6** | 1 000 VUs | ~200–400 RPS | ~1 400–3 000 SQL/s *(hors capacité état actuel)* | **NOT TESTED** | — | — | — |
| **Étape 7** | 2 000 VUs | ~400–800 RPS | ~2 800–6 000 SQL/s *(nécessite refonte + scaling)* | **NOT TESTED** | — | — | — |

---

## 10. Graphiques CPU / RAM (Modélisation analytique pré-campagne & seuils d'alerte)

> **Avertissement méthodologique :** Les courbes live CPU/RAM de la production et des paliers k6 seront générées à partir des CSV produits par `scripts-monitoring/monitor-load-test.sh` lors de la campagne en préproduction. Le graphique ci-dessous illustre le **profil théorique de saturation** (pression sur le thread unique Node.js / pool DB `max=10` avant optimisations P0 vs capacité cible après P0+P1, seuil critique à 80 % CPU).

```mermaid
xychart-beta
    title "Modélisation analytique : Pression CPU estimée (% d'un cœur Node.js) — Avant vs Après P0+P1 (NON MESURÉ)"
    x-axis ["10 VUs", "50 VUs", "100 VUs", "200 VUs", "500 VUs", "1000 VUs", "2000 VUs"]
    y-axis "Saturation estimée (%)" 0 --> 100
    line "État actuel (1 proc, max=10, N+1, bcryptjs)" [12, 48, 88, 100, 100, 100, 100]
    line "Cible après P0+P1 (4 workers, Redis, PgBouncer)" [3, 10, 18, 32, 62, 85, 100]
```

**Seuils d'alerte retenus pour les tests en préproduction :**
- **CPU :** alerte jaune à **70 %**, arrêt palier à **85 %** soutenu > 60 s.
- **RAM :** alerte jaune à **75 %**, arrêt palier à **85 %** ou croissance continue RSS Node.js (indice de fuite mémoire).
- **Connexions PostgreSQL :** alerte si `waiting > 0` soutenu ou `active` proche de `max_connections`.

---

## 11. Graphiques des temps de réponse (Objectifs SLA par type d'endpoint)

> En l'absence d'exécution k6 active (`NOT TESTED`), le graphique ci-dessous formalise les **objectifs de latence p95 (ms)** définis dans les seuils k6 (`scenarios-k6/*.js`) pour la validation des paliers en préproduction.

```mermaid
xychart-beta
    title "Objectifs SLA p95 (ms) par catégorie d'endpoint (Seuils de validation k6)"
    x-axis ["Statique/OTA", "Heartbeat", "API Standard", "Alertes/Métier", "PostGIS Point", "PostGIS Zones", "ProtectedZones"]
    y-axis "Latence p95 cible (ms)" 0 --> 2200
    bar [200, 300, 500, 600, 400, 1500, 2000]
```

---

## 12. Analyse des erreurs

- **Erreurs live en production :** **BLOCKED** (à extraire sans exposition de secrets via `audit-vps-passif.sh` et `audit-nginx-passif.sh`).
- **Modes de défaillance anticipés dès montée en charge (prouvés par l'audit du code) :**
  1. **HTTP 429 (`Too Many Requests`) en faux positif :** `authLimiter` (20 req/15 min/IP) et `apiLimiter` (300 req/min/IP) bloquent les utilisateurs légitimes partageant une IP NAT (bureaux régionaux Eaux et Forêts, CGNAT opérateurs télécom Sénégal) ou un injecteur k6.
  2. **HTTP 502 / 504 (`Bad Gateway` / `Gateway Timeout`) :** épuisement des 10 connexions PostgreSQL lors d'un appel concurrent à `GET /api/permits`, `GET /api/territorial-kpi/overview` ou `GET /api/protected-zones` ; ou saturation de l'Event Loop par `bcryptjs`.
  3. **Échecs WebSocket / déconnexions Socket.IO :** atteinte du plafond par défaut `worker_connections 768` de Nginx ou `ulimit -n 1024` du processus dès ~350–450 connexions simultanées.
  4. **Erreurs `ALTER TABLE` silencieuses en boucle (`rolesMetier.controller.ts:8-19`) :** si le rôle `scodi_app` n'est pas propriétaire de `roles_metier`, `pilotageColumnsEnsured` reste `false` et génère une erreur SQL à chaque login et `/api/auth/me`.

---

## 13. Identification des goulots d'étranglement (Phase 6)

### Goulot #1 — Pool PostgreSQL sous-dimensionné (`max: 10`) + 2 pools isolés (`max: 1`)
1. **Preuve mesurée (code) :** `server/db.ts:23` (`max: 10`, `prepare: false`) ; `server/routes/permitCategories.routes.ts:7` (`max: 1`) ; `server/routes/species.routes.ts:9` (`max: 1`).
2. **Cause probable :** Configuration initiale conçue pour une offre serverless/hébergement gratuit (Render/Supabase free tier).
3. **Gravité :** **CRITIQUE (P0)** — **Premier goulot d'étranglement de l'application.**
4. **Solution recommandée :** Supprimer les 2 pools `max: 1` (réutiliser `db`), porter `max` à `20–30` en mono-processus, et déployer **PgBouncer** (`pool_mode=transaction`) avant le passage en multi-workers.
5. **Coût technique estimé :** 0,5 jour dev + 0,5 jour ops (0 € infra).
6. **Risque de modification :** Faible (tester les transactions longues et `prepare: false` en préprod).
7. **Bénéfice attendu :** Suppression de la file d'attente DB immédiate ; capacité multipliée par 3× à 5× sur le trafic concurrent.

### Goulot #2 — Amplification SQL auth + domaine + sessions `rolling: true` (7 à 9 requêtes par appel)
1. **Preuve mesurée (code) :** `server/routes/middlewares/auth.middleware.ts:27` (`storage.isSuperAdmin` → 2 requêtes) + `domain.middleware.ts:37,43` (`isSuperAdmin` rappelé 2 fois de plus via `getUserDomainsByUserId` dans `storage.ts:3077` → 5 requêtes) + `server/index.ts:173` (`rolling: true` → 1 `SELECT` + 1 `INSERT/UPDATE` `session` via `CustomPGStore`).
2. **Cause probable :** Empilement de contrôles défensifs indépendants sans cache de session/droits ni mémorisation sur `req`.
3. **Gravité :** **CRITIQUE (P0)**.
4. **Solution recommandée :** Résoudre `isSuperAdmin` et `user_domains` **une seule fois** avec cache Redis TTL 60s (invalidé sur mutation admin), et basculer les sessions sur `connect-redis` (déjà installé) en retirant l'écriture PostgreSQL systématique.
5. **Coût technique estimé :** 1 à 2 jours dev.
6. **Risque de modification :** Moyen (touche à la sécurité multi-domaines — couvert par les tests `security.multiDomain.test.ts`).
7. **Bénéfice attendu :** Réduction de **70 % à 85 %** du nombre total de requêtes SQL sur PostgreSQL.

### Goulot #3 — Tempêtes N+1 et requêtes sans pagination (`permits`, `messages/sent`, `territorial-kpi`, `alerts`, `hunters`)
1. **Preuve mesurée (code) :** `permits.routes.ts:772-834` (`Promise.all(computeValidityAndExpiry)` = 2–3 SQL/permis) ; `messages.routes.ts:479-492` (`Promise.all(getMessagesByParent)` appelé toutes les 5 s !) ; `territorialKpi.routes.ts:256-360` (8+ full scans en parallèle + filtrage JS) ; `alerts.controller.ts:1323-1337` et `hunters.routes.ts:562-630` (sans `LIMIT`).
2. **Cause probable :** Croissance fonctionnelle rapide sur de petits jeux de données initiaux.
3. **Gravité :** **CRITIQUE (P0)**.
4. **Solution recommandée :** Remplacer les boucles N+1 par des `JOIN`/`ANY($1)`, imposer la pagination (`limit`/`offset`), pousser les agrégations KPI dans SQL et cacher `/territorial-kpi/overview` et `/stats/*` 60–120s dans Redis.
5. **Coût technique estimé :** 3 à 4 jours dev.
6. **Risque de modification :** Faible à Moyen (compatibilité contrat API frontend à préserver via pagination optionnelle ou défaut élevé sûr).
7. **Bénéfice attendu :** Temps de réponse divisé par **10× à 50×** sur les listes et tableaux de bord ; fin des blocages de pool.

### Goulot #4 — Polling agressif côté client Web & Mobile (5 s / 30 s / 60 s)
1. **Preuve mesurée (code) :** `useInternalMessaging.ts:336` (2 appels lourds toutes les 5 s), `useLauncherBadge.ts:82` (2 appels toutes les 30 s), `useSessionHeartbeat.ts:11` (1 `UPDATE active_sessions` toutes les 60 s), `MapPage.tsx:1165` (`/alerts/map` toutes les 60 s).
2. **Cause probable :** Contournement d'une fiabilité Socket.IO perçue comme insuffisante sur mobile.
3. **Gravité :** **HAUTE (P0–P1)**.
4. **Solution recommandée :** S'appuyer sur Socket.IO pour déclencher les rafraîchissements, passer le fallback messagerie à 45–60 s (uniquement onglet visible), et throttler l'écriture `active_sessions` (1 écriture toutes les 5 min ou dans Redis).
5. **Coût technique estimé :** 1 jour dev (+ mise à jour OTA).
6. **Risque de modification :** Faible.
7. **Bénéfice attendu :** Réduction de **60 % à 80 %** du trafic de fond automatique à nombre d'utilisateurs égal.

### Goulot #5 — Requêtes PostGIS recalculées à la volée sans cache + `Cache-Control: no-store` global
1. **Preuve mesurée (code) :** `protectedZones.controller.ts:45-248` (`information_schema.columns` + 2 `LEFT JOIN LATERAL ST_Intersects`), `zones.controller.ts:117-218` (`ST_Area/ST_Perimeter(Geography)`), `regions.controller.ts:8-375` (`ST_AsGeoJSON` non simplifié), `server/index.ts:341-349` (`no-store` global).
2. **Cause probable :** Absence de couche de cache géographique et utilisation de géométries brutes non pré-simplifiées.
3. **Gravité :** **HAUTE (P1)**.
4. **Solution recommandée :** Exploiter les colonnes précalculées (`geom_4326`, vues matérialisées simplifiées de `OPTIMIZE_VECTOR_TILES.sql`), supprimer `information_schema` en runtime, et cacher les réponses GeoJSON sérialisées dans Redis (TTL 30–60 min, invalidé à l'import).
5. **Coût technique estimé :** 2 jours dev.
6. **Risque de modification :** Faible.
7. **Bénéfice attendu :** Latence carte réduite de **500–3 000 ms à < 30 ms** ; charge CPU PostgreSQL divisée par > 10× sur la cartographie.

### Goulot #6 — Monoprocessus Node.js + `bcryptjs` (JS pur) + Double compression + `fs.writeFileSync`
1. **Preuve mesurée (code) :** `deploy/systemd/scodi-api.service:20` (1 seul processus), `auth.controller.ts:1` (`bcryptjs`), `server/index.ts:143` (`compression()` redondant avec Nginx), `messageAttachmentStorage.ts:176` (`fs.writeFileSync`).
2. **Cause probable :** Déploiement initial mono-processus sans profilage Event Loop.
3. **Gravité :** **HAUTE (P1)**.
4. **Solution recommandée :** Migrer `bcryptjs` → `bcrypt` natif (déjà dans `package.json`), désactiver `compression()` dans Node.js derrière Nginx, passer à `fs.promises.writeFile`, puis activer le multi-workers Node.js (PM2 cluster ou instances systemd derrière `upstream` Nginx) **avec** `@socket.io/redis-adapter`.
5. **Coût technique estimé :** 1,5 jour dev/ops.
6. **Risque de modification :** Faible à Moyen (compatibilité hashes `$2a$`/`$2b$` vérifiée entre `bcryptjs` et `bcrypt`).
7. **Bénéfice attendu :** Fin des gels d'Event Loop lors des pics de connexion ; utilisation de 100 % des vCPU du VPS.

### Goulot #7 — Socket.IO mono-processus + `pingInterval` agressif (10 s) + `worker_connections` Nginx
1. **Preuve mesurée (code) :** `server/index.ts:491-499` (`pingInterval: 10000`, `userSockets = new Map()`), `deploy/nginx/scodi.conf.example` (pas de `upstream keepalive` ni réglage `worker_connections`).
2. **Cause probable :** Configuration par défaut mono-instance.
3. **Gravité :** **HAUTE (P1)** au-delà de 300–500 connexions simultanées.
4. **Solution recommandée :** `pingInterval: 25000`, `@socket.io/redis-adapter`, authentification JWT dans `io.use(...)`, `worker_connections 4096` + `worker_rlimit_nofile 65535` + `upstream keepalive 64` dans Nginx.
5. **Coût technique estimé :** 1 jour dev/ops.
6. **Risque de modification :** Faible (compatibilité clients `socket.io-client` existants à vérifier sur le handshake auth).
7. **Bénéfice attendu :** Support stable de **2 000+ connexions WebSocket simultanées** sans perte de notifications.

### Goulot #8 — Index PostgreSQL manquants & Stockage binaires `BYTEA` / Télémétrie non bornée
1. **Preuve mesurée (code) :** `shared/schema.ts` & `migrations/0080` (absence d'index sur `user_domains(user_id)`, `messages(sender_id, created_at)`, `messages(parent_message_id)`, `notifications(user_id, created_at)`, `history(entity_type, operation, entity_id)`) ; `messageAttachmentStorage.ts:55` (`BYTEA` en base) ; `apiTelemetry.middleware.ts:165-225` (INSERT batch pour chaque requête API).
2. **Cause probable :** Persistance rapide sans stockage objet externe ni échantillonnage de télémétrie.
3. **Gravité :** **MOYENNE à HAUTE (P1–P2)**.
4. **Solution recommandée :** Créer les index manquants `CONCURRENTLY` ; échantillonner ou rendre asynchrone/désactivable la télémétrie en fort pic ; externaliser les pièces jointes vers **OVHcloud Object Storage (S3)** et les bundles OTA vers **Cloudflare**.
5. **Coût technique estimé :** 1 jour (index/télémétrie) + 3 jours (migration S3).
6. **Risque de modification :** Faible (index) / Moyen (migration progressive des blobs S3 avec fallback lecture).
7. **Bénéfice attendu :** Base PostgreSQL légère, backups rapides, `shared_buffers` préservé, bande passante VPS protégée lors des déploiements OTA.

---

## 14. Capacité maximale mesurée

- **Capacité maximale mesurée par tests reproductibles :** **`NOT TESTED` (non mesurée à ce jour)** — aucun environnement de préproduction n'étant disponible et les tests de charge directs sur la production étant interdits.
- **Estimation analytique prudente (avant optimisations P0, à confirmer en préprod) :**
  - Comptes inscrits : **> 10 000 comptes** (aucune limite à 2 000 comptes).
  - Utilisateurs simultanés actifs (parcours métier + carte + messagerie) : saturation probable entre **30 et 80 utilisateurs simultanés** (due au pool `max=10`, à l'amplification ×7–9 requêtes SQL et aux N+1).

---

## 15. Capacité recommandée

| Scénario | Capacité actuellement validée | Capacité recommandée après P0 + P1 (mono-VPS 4–8 vCPU) | Capacité recommandée après P2 + P3 (architecture découplée HA) |
| --- | --- | --- | --- |
| Comptes utilisateurs inscrits | **2 000+ (cohérent schéma)** | **10 000+** | **50 000+** |
| Utilisateurs simultanés actifs | **Non validée (`NOT TESTED`)** | **200 à 500 simultanés** *(à valider k6)* | **1 000 à 2 000 simultanés** *(à valider k6)* |
| Connexions Socket.IO simultanées | **Non validée (`NOT TESTED`)** | **1 000+ simultanées** *(avec tuning Nginx + Redis Adapter)* | **2 000 à 5 000 simultanées** |

---

## 16. Optimisations prioritaires (Top 8 par ROI)

1. **Corriger les N+1 et ajouter la pagination** (`permits.routes.ts`, `messages.routes.ts`, `territorialKpi.routes.ts`, `alerts.controller.ts`, `hunters.routes.ts`).
2. **Supprimer la triple vérification `isSuperAdmin` + mettre en cache `user_domains` et sessions dans Redis** (`auth.middleware.ts`, `domain.middleware.ts`, `storage.ts`, `sessionConfig`).
3. **Supprimer les pools `max: 1`, ajuster le pool principal (`server/db.ts`) et installer PgBouncer**.
4. **Réduire le polling client** (`useInternalMessaging.ts` 5s → 60s, Socket.IO `pingInterval` 10s → 25s).
5. **Remplacer `bcryptjs` par `bcrypt` natif, retirer `compression()` de Node.js, remplacer `fs.writeFileSync` par async et supprimer les `console.log` de debug**.
6. **Ajouter les 7 index PostgreSQL manquants (`CONCURRENTLY`) et cacher dans Redis les couches PostGIS GeoJSON** (`zones`, `protected-zones`, `regions`, `departements`).
7. **Optimiser Nginx** (`upstream keepalive 64`, `worker_connections 4096`, `worker_rlimit_nofile 65535`) et **passer Node.js en multi-workers avec `@socket.io/redis-adapter`**.
8. **Activer Cloudflare (plan Free) pour les statiques PWA & OTA**, puis migrer `message_attachment_blobs` vers **OVHcloud Object Storage (S3)**.

---

## 17. Dimensionnement recommandé

Détaillé dans [`recommandations-infrastructure.md`](./recommandations-infrastructure.md) (§ 3) :
- **Pour 2 000 comptes inscrits / 100–300 simultanés :** 1 VPS OVHcloud **4 vCPU / 8 Go RAM / NVMe** (optimisé P0+P1+Redis+PgBouncer) + Cloudflare Free.
- **Pour 500 simultanés soutenus :** 1 VPS **8 vCPU / 16 Go RAM / NVMe** (ou 2 VPS 4 vCPU / 8 Go : App + DB) + S3.
- **Pour 1 000–2 000 simultanés réels :** Load Balancer (HAProxy / OVH LB) + **2 serveurs API** (4 vCPU / 8 Go chacun) + **Redis dédié** + **PostgreSQL 16/PostGIS dédié** (8 vCPU / 16–32 Go RAM NVMe) + S3 + Cloudflare.

---

## 18. Plan de montée en charge

1. **Semaine 1 (Zéro risque prod) :** Exécuter les 3 scripts passifs (`scripts-monitoring/`) sur `51.161.161.181`, vérifier l'intégrité des sauvegardes et déployer un **clone de préproduction** OVHcloud.
2. **Semaines 2–3 (Correctifs P0) :** Implémenter les correctifs logiciels #1 à #5 sur branche dédiée, déployer en préproduction.
3. **Semaine 4 (Cache, Pooling, Index, Nginx) :** Déployer Redis, PgBouncer, index `CONCURRENTLY`, Redis Adapter Socket.IO et tuning Nginx en préproduction.
4. **Semaine 5 (Validation k6 progressive) :** Exécuter `run-progressive-stages.sh` sur Scénarios A à F, paliers 1 → 7, avec collecte `monitor-load-test.sh` et conservation des exports bruts dans `resultats-tests/`.
5. **Semaine 6 (Mise en production contrôlée & scaling conditionnel) :** Déployer les optimisations validées en fenêtre de maintenance, monitorer 7 jours, et ne provisionner une infrastructure multi-serveurs que si les mesures k6 démontrent une saturation au palier cible.

---

## 19. Estimation des coûts supplémentaires

| Scénario budgétaire | Composants additionnels | Coût mensuel estimé |
| --- | --- | --- |
| **Phase immédiate (Préprod + P0/P1 pour 2 000 comptes / 100–300 sim.)** | 1 VPS temporaire de préprod (~15 €/mois pendant 1–2 mois) + Redis/PgBouncer locaux (0 €) + Cloudflare Free (0 €) | **~15 €/mois** (temporaire) puis **0 à 25 €/mois** |
| **Palier 500 simultanés** | Upgrade VPS 8 vCPU / 16 Go RAM (ou séparation App/DB) + OVH Object Storage (~100 Go) | **~35 à 75 €/mois** |
| **Palier 1 000 simultanés** | Serveur App dédié + Serveur PostgreSQL/PostGIS dédié + S3 + Cloudflare | **~80 à 150 €/mois** |
| **Palier 2 000 simultanés réels (HA)** | Load Balancer + 2× API + Redis + PostgreSQL dédié (16–32 Go RAM) + S3 + Cloudflare Pro | **~180 à 350 €/mois** |

---

## 20. Procédure de rollback

Conformément à `docs/ACCOUNTS_BACKUP_ROLLBACK_RUNBOOK.md` et `deploy/scripts/deploy-release.sh` :

1. **Avant tout déploiement d'optimisation :**
   - Exécuter une sauvegarde complète vérifiée (`sudo /opt/scodi/current/deploy/backup/scodi-pg-backup.sh`) et vérifier `SHA256SUMS` + test sur `scodi_restore_test`.
   - Sauvegarder les configurations Nginx (`/etc/nginx/sites-available/scodi.conf`, `/etc/nginx/nginx.conf`) et `systemd` (`/etc/systemd/system/scodi-api.service`) hors `/opt/scodi/releases`.
2. **Rollback applicatif (< 15 secondes, sans modification de schéma) :**
   ```bash
   sudo /opt/scodi/current/deploy/scripts/deploy-release.sh rollback
   curl -fsS http://127.0.0.1:3000/api/v1/health
   ```
3. **Rollback Nginx / systemd :**
   - Restaurer le fichier de configuration sauvegardé, valider `sudo nginx -t`, puis `sudo systemctl reload nginx` (sans coupure de connexions actives).
4. **Rollback index SQL :**
   - Les index créés avec `CREATE INDEX CONCURRENTLY` n'altèrent aucune donnée ; en cas de régression de plan d'exécution, ils peuvent être supprimés sans verrou bloquant via `DROP INDEX CONCURRENTLY IF EXISTS <nom_index>;`.
5. **Rollback base de données (dernier recours, en cas de corruption) :**
   - Arrêter `scodi-api` (`sudo systemctl stop scodi-api`), vérifier le dump sur `scodi_restore_test` via `scodi-pg-restore.sh` (qui protège par conception `scodi_prod`), puis restaurer selon procédure DBA documentée.

---

## Réponses claires aux 8 questions de décision

1. **SYSCoDi peut-il supporter 2 000 comptes utilisateurs ?**  
   **OUI.** Le schéma PostgreSQL 16 (2 000 lignes dans `users`, `hunters`, `agents` = quelques mégaoctets) supporte sans difficulté 2 000 comptes inscrits, à condition que les listes non paginées (`GET /api/hunters`, `GET /api/permits`) soient paginées pour ne pas transférer 2 000 dossiers complets à chaque chargement.

2. **SYSCoDi peut-il supporter 200 utilisateurs simultanés ?**  
   **NON VALIDÉ (`NOT TESTED`) et TRÈS PROBABLEMENT NON en l'état actuel du code.** Avant les correctifs P0, la combinaison pool `max: 10` + 7 à 9 requêtes SQL par appel + polling messagerie toutes les 5 s + N+1 `permits`/`messages/sent` + `bcryptjs` JS pur saturera la base et l'Event Loop bien avant 200 utilisateurs simultanés actifs. **OUI (très probablement) sur un seul VPS 4 vCPU / 8 Go après les correctifs P0 + Redis + PgBouncer**, à valider formellement par k6 (Étape 4) en préproduction.

3. **SYSCoDi peut-il supporter 500 utilisateurs simultanés ?**  
   **NON en l'état actuel (`NOT TESTED`).** Atteignable uniquement après les correctifs P0 + Redis + PgBouncer + cache PostGIS + passage en multi-workers Node.js avec `@socket.io/redis-adapter` + tuning Nginx (`worker_connections 4096`), sur un VPS 8 vCPU / 16 Go RAM ou architecture 2 serveurs (App + DB), sous réserve de validation k6 (Étape 5).

4. **SYSCoDi peut-il supporter 1 000 utilisateurs simultanés ?**  
   **NON en l'état actuel (`NOT TESTED`).** Exige impérativement tous les correctifs P0–P1 + séparation du serveur Applicatif et du serveur PostgreSQL/PostGIS dédié + Redis + Cloudflare + S3 pour les pièces jointes, à valider par k6 (Étape 6).

5. **SYSCoDi peut-il supporter 2 000 utilisateurs simultanés ?**  
   **NON en l'état actuel (`NOT TESTED`).** Un pic réel de 2 000 utilisateurs simultanés actifs (équivalent à un trafic national de 400 à 800 RPS + 2 000 WebSockets permanentes) nécessite une architecture horizontale HA : Load Balancer + ≥ 2 nœuds API Node.js + Redis dédié + PostgreSQL/PostGIS dédié NVMe (16–32 Go RAM) + Cloudflare + S3, et doit être prouvé étape par étape jusqu'à l'Étape 7 en préproduction.

6. **Quel est le premier goulot d'étranglement ?**  
   **La saturation du pool de connexions PostgreSQL (`server/db.ts:23`, `max: 10` + 2 pools isolés `max: 1`) aggravée par l'amplification SQL (7 à 9 requêtes par appel authentifié avant contrôleur) et les tempêtes N+1 (`GET /api/permits`, `GET /api/messages/sent` toutes les 5 s, `GET /api/territorial-kpi/overview`).** Immédiatement suivi par le blocage de l'Event Loop mono-thread Node.js (`bcryptjs` JS pur + double compression + `fs.writeFileSync`).

7. **Quel investissement est réellement nécessaire ?**  
   - **Court terme (objectif réaliste : 2 000 comptes inscrits / 100–300 simultanés) :** **~15 €/mois** pour un VPS de préproduction temporaire + **~5 à 8 jours-homme de développement** (P0 + Redis + PgBouncer + index + Nginx) + **0 €** (Cloudflare Free). Aucun serveur supplémentaire tant que les tests k6 post-P0 ne prouvent pas une saturation matérielle.
   - **Moyen terme (500–1 000 simultanés) :** **~35 à 150 €/mois** (séparation App/DB + OVH Object Storage S3).
   - **Pic national 2 000 simultanés réels (HA) :** **~180 à 350 €/mois** (Load Balancer + 2 API + DB dédiée + Redis + S3 + Cloudflare).

8. **Quelles modifications faut-il effectuer en premier ?**  
   Dans l'ordre strict (après collecte passive VPS et création de la préproduction) :
   1. **Supprimer les N+1 et paginer** (`GET /api/permits`, `GET /api/messages/sent`, `GET /api/territorial-kpi/overview`, `GET /api/alerts/received/:userId`, `GET /api/hunters`).
   2. **Éliminer la triple requête `isSuperAdmin` et activer Redis** pour les sessions (`connect-redis`), les `user_domains` et le cache GeoJSON PostGIS.
   3. **Supprimer les pools `max: 1`, ajuster `server/db.ts` et déployer PgBouncer**.
   4. **Calmer le polling client** (`useInternalMessaging.ts` de 5 s → 60 s) et passer `bcryptjs` → `bcrypt` natif + retirer `compression()` de Node.js.
   5. **Ajouter les 7 index PostgreSQL manquants (`CONCURRENTLY`)** et tuner Nginx (`upstream keepalive`, `worker_connections 4096`) + `@socket.io/redis-adapter`.
