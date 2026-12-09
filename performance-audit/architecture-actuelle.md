# Architecture Actuelle de SYSCoDi

**Date de l'audit passif :** 2026-12-01  
**Périmètre analysé :** Code source complet (`server/`, `client/`, `shared/`, `migrations/`, `deploy/`, `docs/`), sans aucune modification ni action intrusive sur la production (`https://syscodi.org` / `51.161.161.181`).

---

## 1. Vue d'ensemble de la topologie en production

L'architecture actuelle repose sur un **VPS OVHcloud unique** (`51.161.161.181`, domaine `https://syscodi.org`) hébergeant en colocation l'ensemble de la pile : Reverse Proxy Nginx, processus unique Node.js (`scodi-api`), PostgreSQL 16 + PostGIS, fichiers statiques PWA/OTA et pièces jointes persistantes.

```mermaid
flowchart TB
    subgraph Clients["Clients (2 000 comptes cibles)"]
        WEB["Navigateurs / PWA\nhttps://syscodi.org"]
        MOB_AL["APK Android EF Alerte\ncom.eforets.alerte"]
        MOB_CH["APK/IPA SN Chasse\ncom.eforets.chasse"]
    end

    subgraph VPS["VPS OVHcloud Unique (51.161.161.181)"]
        NGX["Nginx Reverse Proxy + TLS 1.2/1.3\n(sans upstream keepalive)"]
        STATIC["Fichiers statiques PWA & OTA\n/opt/scodi/current/client/dist\n/opt/scodi/current/client/dist/ota"]
        NODE["scodi-api (1 seul processus Node.js 22 LTS)\nExpress 4 + Socket.IO 4.8 (Map RAM)\ncompression() + express-rate-limit (RAM)\nbcryptjs (JS pur)"]
        POOL["Pool postgres.js : max=10 (prepare:false)\n+ 2 pools isolés max=1"]
        PG["PostgreSQL 16 + PostGIS\n127.0.0.1:5432 (scodi_prod)\nTables métier + session + api_telemetry_events\n+ idempotency_keys + message_attachment_blobs (BYTEA)"]
        DISK["Stockage local disque\n/var/lib/scodi/uploads\n/var/backups/scodi"]
    end

    WEB & MOB_AL & MOB_CH -->|HTTPS 443 + WSS| NGX
    NGX -->|/ & /assets & /ota| STATIC
    NGX -->|/api & /api/v1 & /socket.io\n(127.0.0.1:3000)| NODE
    NODE --> POOL --> PG
    NODE -->|fs.writeFileSync| DISK
    PG -->|pg_dump quotidien| DISK
```

---

## 2. Inventaire détaillé des composants

### 2.1 Serveur VPS & Système (`deploy/` & `docs/INFRASTRUCTURE_VPS.md`)
- **Hébergement :** VPS OVHcloud (`51.161.161.181`), domaine `https://syscodi.org`.
- **OS cible :** Ubuntu 22.04/24.04 LTS avec `chrony`, `ufw` (ports `22`, `80`, `443` uniquement ; ports `3000` et `5432` fermés vers l'extérieur), `fail2ban` (`sshd`, `maxretry=5`, `bantime=1h`).
- **Arborescence :**
  - Releases applicatives : `/opt/scodi/releases/<timestamp>-<sha>` (conservation `N` et `N-1`), lien atomique `/opt/scodi/current`.
  - Uploads persistants : `/var/lib/scodi/uploads` (monté par lien symbolique hors release).
  - Sauvegardes : `/var/backups/scodi` (`daily/` 7 jours, `weekly/` 4 semaines).
  - Configuration système : `/etc/scodi/scodi.env` (`root:scodi`, `0640`/`0600`).
- **Ressources matérielles exactes du VPS (vCPU, RAM, NVMe/SSD, bande passante) :** **BLOCKED** (accès SSH non ouvert dans cette session ; script lecture seule prêt dans `scripts-monitoring/audit-vps-passif.sh`).

### 2.2 Reverse Proxy Nginx (`deploy/nginx/scodi.conf.example`)
- **Terminaison TLS :** TLS 1.2 / 1.3 (`ssl_session_cache shared:SSL:10m`, HTTP/2 activé), `server_tokens off`.
- **Compression :** `gzip on`, `gzip_min_length 1024`, types `text/plain`, `text/css`, `application/json`, `application/javascript`, `image/svg+xml`.
- **Limite upload :** `client_max_body_size 50M`.
- **Routage :**
  - `/ota/(alerte|chasse)/manifest.json` : `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`.
  - `/ota/bundles/` : `Cache-Control: public, max-age=31536000, immutable`.
  - `/assets/` : `expires 30d`, `Cache-Control: public, immutable`.
  - `/api/` : `proxy_pass http://127.0.0.1:3000`, `proxy_http_version 1.1`, timeouts `120s`.
  - `/socket.io/` : `proxy_pass http://127.0.0.1:3000`, `Upgrade`/`Connection "upgrade"`, `proxy_read_timeout 86400s`.
- **Points faibles identifiés dans la configuration modèle :**
  - **Absence de bloc `upstream` avec `keepalive` et `proxy_set_header Connection ""`** pour `/api/` : Nginx ouvre et ferme une nouvelle connexion TCP loopback vers `127.0.0.1:3000` à chaque requête API (risque d'accumulation `TIME_WAIT` et d'épuisement des ports éphémères à fort RPS).
  - **Absence de réglage explicite `worker_connections` / `worker_rlimit_nofile`** dans le vhost (par défaut Ubuntu `worker_connections 768` : insuffisant pour 1 000-2 000 WebSockets simultanés, car chaque connexion proxifiée consomme 2 descripteurs de fichiers = 4 000 FD minimum).
  - **Absence de `proxy_cache`** pour les endpoints référentiels publics (`/api/v1/domaines/public/active`, `/api/v1/zones?lite=1`, `/api/v1/themes/active`).

### 2.3 Backend Node.js (`scodi-api`) (`deploy/systemd/scodi-api.service` & `server/`)
- **Runtime :** Node.js 22 LTS (`v22.23.5` / `npm 10.9.9` vérifiés en local), unité `systemd` exécutant **un seul processus** (`/usr/bin/node /opt/scodi/current/dist/server/index.js`) sous l'utilisateur non privilégié `scodi`.
- **Durcissement systemd :** `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, `ProtectHome=true`, `ReadWritePaths=/var/lib/scodi/uploads /opt/scodi/current/logs`.
- **Pipeline middlewares Express (`server/index.ts` & `server/routes/index.ts`) :**
  1. `helmet` (sécurité HTTP, HSTS en prod) + `globalEncodingFixer`.
  2. `cors` (whitelist stricte `CORS_ORIGIN` / `FRONTEND_URL` + origines Capacitor).
  3. `compression()` (**double compression** GZIP côté Node.js alors que Nginx compresse déjà).
  4. `express.json({ limit: '10mb' })` + `express.urlencoded({ limit: '10mb' })`.
  5. `express-session` avec `rolling: true` et `CustomPGStore` (table `session` en PostgreSQL ; `connect-redis` est installé mais inactif sans `REDIS_URL`).
  6. `express-rate-limit` **en mémoire** : `authLimiter` = `20 req / 15 min / IP` ; `apiLimiter` = `300 req / min / IP`.
  7. Middleware global session/JWT (`server/index.ts:223-317`).
  8. Middleware `Cache-Control: no-store, no-cache...` sur **100 % des routes `/api`** (`server/index.ts:341-349`).
  9. `apiTelemetryMiddleware` (buffer 1 000 événements, flush par lots de 100 ou toutes les 5s dans `api_telemetry_events`).
  10. `idempotencyMiddleware` (verrouillage distribué PostgreSQL sur `idempotency_keys` pour les mutations avec `X-Idempotency-Key`, TTL 72h).
- **Double montage API :** `/api/v1` (`X-API-Version: v1`) et `/api` (`X-API-Version: legacy`).
- **Tâche cron interne (`server/index.ts:646-677`) :** exécutée toutes les 30 minutes (purge `idempotency_keys` + tentative de chargement de `scripts/auto-approve-declarations.ts`, fichier absent du dépôt).

### 2.4 Temps réel Socket.IO (`server/index.ts:491-535` & `server/services/notification.service.ts`)
- **Configuration :** `new Server(server, { cors: corsOptions, pingInterval: 10000, pingTimeout: 5000 })`.
- **Stockage des sockets :** `Map<number, string[]>` (`userSockets`) **en mémoire locale** du processus unique.
- **Limitation majeure :** sans `@socket.io/redis-adapter`, toute tentative de passer à 2+ processus Node.js (cluster ou 2e serveur) casse la délivrance des notifications temps réel.
- **Sécurité :** `socket.on('authenticate', (userId: number) => ...)` ne vérifie pas cryptographiquement le JWT (risque connu et documenté dans `docs/VALIDATION_SECURITE_ET_MOBILE.md`).
- **Fréquence keep-alive :** `pingInterval: 10000` (10s au lieu de 25s par défaut) multiplie par 2,5 le trafic de contrôle WebSocket.

### 2.5 Base de données PostgreSQL 16 + PostGIS (`server/db.ts`, `shared/schema.ts`, `deploy/sql/`)
- **Driver et pools :**
  - Pool principal (`server/db.ts:22-31`) : `postgres` (`postgres.js`) avec **`max: 10`**, `idle_timeout: 20`, `connect_timeout: 10`, **`prepare: false`**.
  - Pools secondaires isolés : `permitCategories.routes.ts:7` (`max: 1`) et `species.routes.ts:9` (`max: 1`).
- **Extensions :** `postgis`, `unaccent` (`deploy/sql/00_extensions_superuser.sql`).
- **Tables & objets :** plus de 50 tables métier, 3 vues actives (`agents_regionaux`, `agents_secteurs`, `users_agents_labels`), 18 triggers métier (dont `receipt_registry`, protection admins/superadmins, calculs géométriques sur `protected_zones`, `arrondissements`, `communes`).
- **Stockage de binaires en base :** `message_attachment_blobs` (`BYTEA`) stocke les pièces jointes directement dans PostgreSQL en plus du disque local (`fs.writeFileSync`), ce qui fait croître la taille de la base, le cache `shared_buffers` et le temps de `pg_dump`.
- **Indexation :** index B-tree ajoutés récemment (`migrations/0080`) sur `permits`, `hunters`, `taxes`, `messages(recipient_id, is_read)`, `notifications(user_id, is_read)` ; index GIST présents sur `regions`, `departements`, `communes`, `arrondissements`, `zones`, `protected_zones`, `eco_geographie_zones`, `localites`. **Index critiques manquants** sur `user_domains(user_id)`, `messages(sender_id, created_at)`, `messages(parent_message_id)`, `notifications(user_id, created_at DESC)`, `history(entity_type, operation, entity_id)`, `alerts(sender_id)`.

### 2.6 Trafic de fond généré par les applications Web et Mobiles (EF Alerte & SN Chasse)
L'audit du code client (`client/src/hooks/`) révèle un trafic périodique automatique par utilisateur connecté :
- `useLauncherBadge.ts:79-82` : 2 requêtes toutes les **30 s** (`/api/alerts/unread-count` + `/api/messages/unread-count`) = **4 req/min/utilisateur**.
- `useSessionHeartbeat.ts:11,196` : 1 requête toutes les **60 s** (`/api/auth/heartbeat`, avec `UPDATE active_sessions`) = **1 req/min/utilisateur**.
- `useInternalMessaging.ts:334-336` : 2 requêtes toutes les **5 s** (`/api/messages/inbox` + `/api/messages/sent` avec N+1) tant que la messagerie est ouverte = **24 req/min/utilisateur**.
- `MapPage.tsx:1165,1239` : `/api/alerts/map` toutes les **60 s** + compteur toutes les **120 s** lorsque la carte est affichée.

---

## 3. État Git, Sauvegardes et Possibilités de Rollback (Prérequis Sécurité § 2)

| Contrôle préliminaire | Constat vérifié | Statut |
| --- | --- | --- |
| **État Git & branches** | Branche locale active : `syscodi-seo-mobile-step7` (`HEAD` = `d0b113d`). Autres branches : `main`, `backup-v123`, `acd94219`. Arbre de travail local non propre (modifications non commitées dans `server/`, `client/`, `deploy/`, `docs/`). | **PASS** (documenté ; aucun fichier modifié par cet audit) |
| **Sauvegardes automatiques** | Script `deploy/backup/scodi-pg-backup.sh` conforme : `pg_dump --format=custom --compress=9`, contrôle `pg_restore --list`, archive `uploads.tar.gz`, copie config masquée (`<REDACTED>`), `SHA256SUMS`, rétention 7j / 4 semaines, support `rclone`. **Intégrité effective sur le VPS `51.161.161.181` non vérifiable sans accès SSH.** | **BLOCKED** (à vérifier via `audit-vps-passif.sh` sur le VPS) |
| **Test de restauration isolé** | Script `deploy/backup/scodi-pg-restore.sh` équipé d'un garde-fou refusant catégoriquement `scodi_prod` et ciblant uniquement `^scodi_.*restore_test$`. | **PASS** (script vérifié ; exécution réelle sur VPS à confirmer) |
| **Rollback applicatif** | `deploy/scripts/deploy-release.sh rollback` bascule atomiquement le symlink `/opt/scodi/current` vers la release `N-1`, redémarre `scodi-api` et contrôle `/api/v1/health` (RTO < 15 secondes sans changement de schéma). | **PASS** |
| **Rollback base de données** | Aucune migration automatique dans `deploy-release.sh`. Retour arrière DB documenté dans `docs/ACCOUNTS_BACKUP_ROLLBACK_RUNBOOK.md` (arrêt API, validation sur `scodi_restore_test`, restauration contrôlée). | **PASS** |
| **Environnement de préproduction** | **Aucun environnement de préproduction détecté** dans le dépôt ou la configuration. Les tests actifs k6 sont donc différés jusqu'à mise en place d'un clone préproduction isolé. | **BLOCKED** |
