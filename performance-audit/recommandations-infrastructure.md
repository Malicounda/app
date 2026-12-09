# Recommandations d'Optimisation et d'Infrastructure - SYSCoDi

**Date :** 2026-12-01  
**Principe directeur :** *Ne jamais recommander de nouvelle infrastructure matérielle tant que les goulots logiciels évidents ne sont pas corrigés et que des mesures k6 en préproduction n'ont pas prouvé une saturation physique réelle.*  
**Statut de déploiement :** Évaluation uniquement - **aucune modification n'a été appliquée en production**.

---

## 1. Évaluation détaillée des 12 leviers d'optimisation (Phase 7)

| # | Optimisation évaluée | Pertinence immédiate | Niveau de charge où elle devient nécessaire | Coût mensuel estimé | Complexité / Risque | Décision recommandée |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **Optimisation Node.js (code, pools, bcrypt, polling, caching)** | **CRITIQUE (P0)** | **Dès aujourd'hui (< 100 sim.)** | **0 €** (temps dev) | Faible-Moyen | **À FAIRE EN PREMIER** avant tout achat matériel. |
| 2 | **Optimisation des requêtes SQL (N+1, pagination, suppression `information_schema` runtime)** | **CRITIQUE (P0)** | **Dès aujourd'hui (< 100 sim.)** | **0 €** | Faible | **À FAIRE EN PREMIER** (élimine jusqu'à 95 % des requêtes parasites). |
| 3 | **Optimisation des index PostgreSQL / PostGIS (+ colonnes `geom_4326` précalculées)** | **HAUTE (P0-P1)** | **Dès 100-200 sim.** | **0 €** | Faible (`CONCURRENTLY`) | **RECOMMANDÉ** après validation sur `scodi_restore_test` / préprod. |
| 4 | **Redis pour le cache + sessions (`connect-redis`) + rate-limit partagé** | **HAUTE (P1)** | **Dès 200-300 sim.** | **0 €** (local VPS) ou ~15-25 €/mois (managé) | Faible | **RECOMMANDÉ** : `redis` et `connect-redis` sont déjà dans `package.json` et branchés dans `server/index.ts:184` ! |
| 5 | **Redis Adapter pour Socket.IO (`@socket.io/redis-adapter`)** | **HAUTE (P1)** | **Dès le passage à 2+ workers Node.js (> 300 sim.)** | **0 €** (réutilise Redis) | Faible-Moyen | **INDISPENSABLE** dès que Node.js passe en mode cluster / multi-instance. |
| 6 | **PgBouncer (pooling PostgreSQL en mode `transaction`)** | **HAUTE (P1)** | **Dès 200-500 sim. ou multi-workers Node.js** | **0 €** (installé sur VPS) | Faible | **RECOMMANDÉ** : stabilise les connexions PostgreSQL même avec 4-8 workers Node.js. |
| 7 | **Compression & Tuning Nginx (`upstream keepalive`, `worker_connections`, suppression `compression()` Node.js)** | **HAUTE (P1)** | **Dès 200 sim.** | **0 €** | Très faible | **RECOMMANDÉ** : libère le CPU mono-thread Node.js et évite l'épuisement des sockets TCP. |
| 8 | **CDN Cloudflare (statiques PWA, `/assets/*`, `/ota/bundles/*`, protection DDoS)** | **MOYENNE→HAUTE (P2)** | **Dès 500-2 000 mobiles (surtout lors des push OTA)** | **0 € (Free)** à **20 $/mois (Pro)** | Faible | **RECOMMANDÉ** (plan Free suffisant au départ) pour décharger la bande passante VPS lors des mises à jour OTA (2 000 × 10 Mo = 20 Go). |
| 9 | **Stockage objet S3 / OVHcloud Object Storage (pour pièces jointes, photos, PV)** | **MOYENNE→HAUTE (P2)** | **Dès croissance > 10 Go de médias ou > 500 sim.** | **~5-15 €/mois** (pour 100-500 Go) | Moyen | **RECOMMANDÉ À MOYEN TERME** : sortir les binaires de `message_attachment_blobs` (PostgreSQL `BYTEA`) et du disque local. |
| 10 | **Deuxième serveur backend (scaling horizontal API)** | **CONDITIONNEL (P3)** | **Uniquement si CPU > 70 % mesuré à 500-1 000 sim. APRÈS optimisations P0-P1** | **~25-60 €/mois** (2e VPS OVH) | Moyen | **NE PAS DÉPLOYER AVANT PREUVE K6.** Un seul VPS 4-8 vCPU optimisé avec cluster Node.js + Redis suffit largement pour 500-1 000 sim. |
| 11 | **Load Balancer HAProxy (ou OVH Load Balancer)** | **CONDITIONNEL (P3)** | **Uniquement avec ≥ 2 serveurs backend (cible 1 000-2 000 sim. ou Haute Disponibilité)** | **~10-30 €/mois** (VPS dédié ou LB managé OVH) | Moyen | **NE PAS DÉPLOYER AVANT PREUVE K6** ou exigence officielle de HA sans coupure. |
| 12 | **Réplication PostgreSQL (Read Replica)** | **CONDITIONNEL (P3)** | **Uniquement si PostgreSQL > 70 % CPU en lecture APRÈS cache Redis + index + fix N+1** | **~40-100 €/mois** (2e nœud ou Managed DB OVH) | Élevé | **PRÉMATURÉ AUJOURD'HUI.** À 2 000 utilisateurs, le cache Redis + index réduisent de > 80 % la charge de lecture PostgreSQL. |

---

## 2. Analyse approfondie par catégorie d'optimisation

### 2.1 Priorité P0 - Correctifs logiciels à fort impact (0 € d'infrastructure)
Avant d'investir le moindre euro dans de nouveaux serveurs, 7 défauts du code actuel brident artificiellement SYSCoDi bien en dessous des capacités physiques du VPS :

1. **Corriger l'amplification SQL auth + domaine (7 à 9 requêtes → 0 à 1 requête)**
   - Inclure `isSuperAdmin` (vérifié via JWT signé courte durée ou cache Redis TTL 60s) et mettre en cache `user_domains` par `userId` (TTL 60-300s, invalidé lors de toute modification admin).
   - Désactiver `rolling: true` sur `express-session` (ou basculer vers `connect-redis` pour supprimer les écritures PostgreSQL `INSERT/UPDATE session` sur chaque requête).
2. **Éliminer les tempêtes N+1 et requêtes sans pagination**
   - `GET /api/permits` (`permits.routes.ts:772-834`) : charger la campagne active et la map des `permit_categories` **une seule fois** hors boucle (ou en `JOIN` SQL), et imposer une pagination (`limit=50` par défaut, max `200`).
   - `GET /api/messages/sent` (`messages.routes.ts:479-492`) : remplacer `Promise.all(getMessagesByParent)` par **une seule requête** `WHERE parent_message_id = ANY($1)` + pagination.
   - `GET /api/territorial-kpi/overview` (`territorialKpi.routes.ts:256-360`) : pousser les filtres territoriaux et agrégations (`COUNT`, `SUM`, `GROUP BY`) dans PostgreSQL et cacher le résultat 60-120s dans Redis.
   - `GET /api/alerts/received/:userId` et `GET /api/hunters` : ajouter pagination `limit`/`offset` ou cursor.
3. **Remplacer le polling client agressif par Socket.IO + intervalles raisonnables**
   - `useInternalMessaging.ts:336` : passer le polling de `5 s` à `30-60 s` (fallback uniquement) et s'appuyer sur l'événement Socket.IO déjà existant pour rafraîchir à la réception d'un message.
   - `server/index.ts:493` : relever `pingInterval` de `10 000 ms` à `25 000 ms` et `pingTimeout` à `20 000 ms`.
4. **Remplacer `bcryptjs` (JS pur) par `bcrypt` (natif C++ libuv threadpool)**
   - `bcrypt` est déjà présent dans `package.json` (`"bcrypt": "^6.0.0"`). Son utilisation déporte le hachage hors du thread principal de l'Event Loop.
5. **Supprimer les requêtes `information_schema` runtime et les `console.log` de debug**
   - `protectedZones.controller.ts:45`, `regions.controller.ts:8,96,175,287` : supprimer la détection dynamique de colonnes à chaque appel HTTP (schéma connu ou cache mémoire au démarrage).
   - `statuses.controller.ts:106-250` : supprimer les `console.log('[DEBUG]', JSON.stringify(...))` dans les boucles.
6. **Supprimer les pools isolés `max: 1` et redimensionner le pool principal**
   - `permitCategories.routes.ts:7` et `species.routes.ts:9` : réutiliser le pool partagé `server/db.ts`.
   - `server/db.ts:23` : porter `max` de `10` à `20-30` (ou `15` par worker derrière PgBouncer) et vérifier l'activation de `prepare: true` (désactivé uniquement avec PgBouncer en mode `transaction`).
7. **Corriger le middleware `express.static` recréé par requête & double compression**
   - `server/index.ts:568-577` : instancier `express.static(clientDir)` **une seule fois** hors du callback middleware.
   - Retirer `app.use(compression())` en production derrière Nginx (laisser Nginx gérer GZIP/Brotli en C).
   - Remplacer `fs.writeFileSync` (`messageAttachmentStorage.ts:176`) par `fs.promises.writeFile`.
   - Borner `items.length <= 50` dans `POST /api/sync/batch`.

### 2.2 Priorité P1 - Index PostgreSQL/PostGIS & Cache Redis & Tuning Nginx
1. **Index PostgreSQL recommandés (à appliquer en `CREATE INDEX CONCURRENTLY` après test préprod) :**
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_user_domains_user_active ON user_domains (user_id) WHERE active IS DISTINCT FROM false;`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_sender_created ON messages (sender_id, created_at DESC);`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_parent_id ON messages (parent_message_id) WHERE parent_message_id IS NOT NULL;`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC);`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_history_entity_op ON history (entity_type, operation, entity_id);`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_alerts_sender_created ON alerts (sender_id, created_at DESC);`
   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agents_user_id ON agents (user_id);`
   - Appliquer et exploiter `geom_4326` + géométries simplifiées précalculées (voir `scripts/sql/OPTIMIZE_VECTOR_TILES.sql`) dans `protectedZones.controller.ts`, `zones.controller.ts` et `regions.controller.ts` (éliminant les `LEFT JOIN LATERAL ST_Intersects` temps réel).
2. **Redis local (sur le VPS en Phase 1, puis dédié si multi-nœuds) :**
   - Sessions (`REDIS_URL` déjà supporté par `server/index.ts:184`).
   - Cache GeoJSON (`/api/v1/zones`, `/api/v1/protected-zones`, `/api/v1/regions`, `/api/v1/departements`, `/api/v1/eco-zones`) avec TTL 10-60 min et invalidation lors d'un import shapefile.
   - Cache référentiels (`domaines/public/active`, `themes/active`, `permit-categories`, `species`, `weapons/*`, `settings/campaign`).
   - Cache droits (`user_domains` + `isSuperAdmin`, TTL 60s).
   - Store partagé `rate-limit-redis` + `@socket.io/redis-adapter`.
3. **Tuning Nginx (sans toucher à la prod avant validation préprod) :**
   - `worker_processes auto;`
   - `worker_rlimit_nofile 65535;`
   - `worker_connections 4096;` (supporte > 2 000 WebSockets + trafic HTTP simultané).
   - Bloc `upstream scodi_api { server 127.0.0.1:3000; keepalive 64; }` + `proxy_set_header Connection "";` sur `/api/`.
   - Désactiver `no-store` global pour les endpoints publics statiques ou utiliser `Cache-Control: public, max-age=300` sur les référentiels non sensibles.

---

## 3. Dimensionnement cible recommandé par palier de charge

> **Rappel :** Ces dimensionnements sont des **estimations d'architecture basées sur l'audit statique** et devront être confirmés par les mesures CPU/RAM/latence k6 sur préproduction.

| Profil de charge cible | Architecture recommandée | Dimensionnement VPS / Cloud (OVHcloud) | Coût mensuel additionnel estimé |
| --- | --- | --- | --- |
| **Palier A : 2 000 comptes inscrits / 100-300 simultanés** | **Mono-VPS optimisé** (Nginx + 2-4 workers Node.js + Redis local + PgBouncer + PostgreSQL 16/PostGIS + Cloudflare Free pour statiques/OTA) | 1 VPS **4 vCPU / 8 Go RAM / 80-160 Go NVMe** (ex. gamme OVHcloud VPS Comfort / VPS-2 ou VPS-3) + 1 VPS de préproduction temporaire pour les tests | **~0 à 15 €/mois** (si VPS actuel déjà ≥ 4 vCPU / 8 Go ; sinon ~15-25 €/mois pour upgrade VPS + ~0 € Cloudflare Free) |
| **Palier B : 500 utilisateurs simultanés soutenus** | **Mono-VPS supérieur ou bi-serveur** (App + Redis séparé de DB, ou 1 VPS puissant 8 vCPU / 16 Go RAM) + Object Storage S3 pour médias | 1 VPS **8 vCPU / 16 Go RAM / 160 Go NVMe** (ou 2 VPS 4 vCPU / 8 Go : 1 App+Nginx+Redis, 1 PG+PostGIS+PgBouncer) + OVH Object Storage (~100 Go) | **~35 à 75 €/mois** |
| **Palier C : 1 000 utilisateurs simultanés soutenus** | **Architecture 2 tiers découplée** : 1 serveur Web/API/Nginx (4-8 vCPU, 8-16 Go RAM, 4-6 workers Node + Redis Adapter) + 1 serveur PostgreSQL/PostGIS dédié (4-8 vCPU, 16 Go RAM, NVMe) + S3 + Cloudflare | 2 serveurs dédiés (App + DB) + S3 + Cloudflare | **~80 à 150 €/mois** |
| **Palier D : 2 000 utilisateurs simultanés réels (pic national)** | **Architecture Hautement Disponible (HA)** : Load Balancer (HAProxy / OVH LB, sticky sessions Socket.IO) + **2 nœuds API Node.js** (4 vCPU / 8 Go chacun) + **Redis dédié** + **PostgreSQL 16/PostGIS dédié** (8 vCPU / 16-32 Go RAM, NVMe, réplica lecture si mesuré nécessaire) + S3 + Cloudflare Pro | 1 LB + 2 nœuds API + 1 nœud DB (ou Managed DB) + S3 + Cloudflare | **~180 à 350 €/mois** |

---

## 4. Plan de montée en charge par phases

```mermaid
flowchart LR
    P0["Phase 0 (Semaine 1)\nAudit passif VPS live\n+ Clonage Préprod"] --> P1["Phase 1 (Semaines 2-3)\nCorrectifs P0 Code/SQL\n(N+1, auth, polling, bcrypt)"]
    P1 --> P2["Phase 2 (Semaine 4)\nRedis + PgBouncer\n+ Index + Tuning Nginx"]
    P2 --> P3["Phase 3 (Semaine 5)\nCampagne k6 Préprod\n10 -> 50 -> 100 -> 200 -> 500 VUs"]
    P3 --> P4["Phase 4 (Semaine 6+)\nDécision infra sur mesures\n(Cloudflare, S3, 2e nœud si > 500 sim.)"]
```

1. **Étape 0 (Prérequis immédiat - 1 à 2 jours) :** Exécuter les scripts lecture seule (`scripts-monitoring/audit-vps-passif.sh`, `audit-postgres-passif.sql`, `audit-nginx-passif.sh`) sur le VPS `51.161.161.181`, vérifier l'intégrité des backups, puis créer un **environnement de préproduction isolé** (VPS temporaire OVH à ~10-15 €/mois) restauré depuis une sauvegarde anonymisée.
2. **Étape 1 (Quick wins logiciels - 1 à 2 semaines) :** Appliquer les correctifs P0 sur une branche dédiée, tester en préproduction avec k6 (Étapes 1 à 4 : 10 → 200 VUs).
3. **Étape 2 (Couche cache & pooling - 1 semaine) :** Déployer Redis (sessions + cache GeoJSON/référentiels + Socket.IO Adapter), PgBouncer, index SQL `CONCURRENTLY`, tuning Nginx + cluster Node.js (PM2 ou systemd multi-instances). Relancer k6 jusqu'à 500 puis 1 000 VUs.
4. **Étape 3 (Déchargement médias & OTA - 1 semaine) :** Activer Cloudflare devant `syscodi.org` (en conservant `no-store` sur `/ota/*/manifest.json` et en cachant `/ota/bundles/*` et `/assets/*`), puis migrer progressivement `message_attachment_blobs` vers OVHcloud Object Storage (S3).
5. **Étape 4 (Dimensionnement 1 000-2 000 simultanés - sur preuve k6 uniquement) :** Découpler PostgreSQL sur un serveur dédié et/ou ajouter un 2e nœud API derrière HAProxy uniquement si les courbes CPU/RAM/p95 du palier 500-1 000 VUs le justifient.
