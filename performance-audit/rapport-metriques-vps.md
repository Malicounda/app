# Rapport de Collecte Passive du VPS de Production — SYSCoDi (Mission P1 — Étape 2)

- **Cible :** VPS OVHcloud `51.161.161.181` (hostname `vps-8fcd4844`) — `https://syscodi.org`
- **Horodatage UTC de la collecte :**
  - `audit-vps-passif.sh` : `2026-12-01T12:20:42Z` (code retour `0`)
  - `audit-nginx-passif.sh` : `2026-12-01T12:21:03Z` (code retour `0`)
  - `audit-postgres-passif.sql` (base `scodi_prod`) : `2026-12-01T12:21:41Z` → `2026-12-01T12:22:02Z` (code retour `0`)
- **Mode d'exécution :** 100 % lecture seule, scripts exécutés par flux `stdin` SSH (`sudo bash -s` et `sudo -u postgres psql -d scodi_prod -X -f -`) — **aucun fichier écrit sur le VPS, aucune installation, aucune modification, aucune migration, aucun redémarrage de service, aucun test de charge**.
- **Confidentialité :** aucun mot de passe, token, clé privée, secret applicatif ni donnée personnelle collecté ou affiché (`/etc/scodi/scodi.env` jamais lu).

---

## 1. Vérification préalable des 3 scripts (Audit Lecture Seule)

Avant toute exécution sur `51.161.161.181`, les trois scripts ont été relus intégralement :

| Script | Contrôle lecture seule | Contrôle anti-fuite de secrets | Verdict |
|---|---|---|---|
| `performance-audit/scripts-monitoring/audit-vps-passif.sh` (97 lignes) | Uniquement `uname`, `lscpu`, `uptime`, `vmstat`, `free`, `df`, `lsblk`, `iostat`, `ss`, `ulimit -n`, `sysctl` (sans `-w`), `node -v`, `npm -v`, `systemctl status/cat/show/is-active`, `ps`, `journalctl \| grep -icE`, `ls`, `find`, `sha256sum -c`, `readlink`. Zéro écriture, zéro redémarrage. | Filtrage systématique `grep -v -iE 'DATABASE_URL\|SECRET\|PASSWORD\|TOKEN\|KEY=\|SMTP_PASS'` et `sed` `<REDACTED>` sur `ps`. | **VALIDÉ LECTURE SEULE** |
| `performance-audit/scripts-monitoring/audit-postgres-passif.sql` (175 lignes) | Uniquement `SELECT` (`pg_settings`, `pg_stat_activity`, `pg_locks`, `pg_stat_database`, `pg_stat_user_tables`, `pg_indexes`, `pg_stat_user_indexes`, `count(*)`) et bloc `DO` `RAISE NOTICE` sur `pg_extension`. Zéro `ALTER`/`SET`/`CREATE`/`INSERT`/`UPDATE`/`DELETE`. | Aucune lecture de colonnes de mots de passe, tokens ou PII. | **VALIDÉ LECTURE SEULE** |
| `performance-audit/scripts-monitoring/audit-nginx-passif.sh` (70 lignes) | Uniquement `nginx -v`, `nginx -t` (test syntaxe sans reload), `grep` sur `/etc/nginx/nginx.conf` et `/etc/nginx/sites-enabled/`, `ps`, `pgrep`, `ls /proc/<pid>/fd`, `tail` + agrégation de compteurs sur les logs. | Ne lit jamais de clé TLS privée ; supprime les query strings des URLs en erreur. | **VALIDÉ LECTURE SEULE** |

---

## 2. Synthèse des Ressources Disponibles (Mesurées)

### 2.1 Serveur VPS (`vps-8fcd4844`)

| Ressource | Valeur mesurée | Utilisation actuelle | État |
|---|---|---|---|
| **OS / Noyau** | Ubuntu 24.04.5 LTS — Linux `6.8.0-136-generic x86_64` | Uptime `1 day, 18:02` | Sain |
| **CPU** | **8 vCPU** (`Intel Core Haswell no TSX @ 2.0 GHz`, KVM) | Load `0.00, 0.00, 0.00` — `99,88 % idle` | **Très large marge** |
| **RAM** | **22 GiB utilisables (`24 026 872 kB`, offre 24 Go)** | **1,1 GiB utilisés** / **21 GiB disponibles** (`18,1 GiB` page cache) | **Très large marge** |
| **Swap** | **0 B** (désactivé) | 0 B | **À surveiller** (risque OOM Killer sur pic brutal) |
| **Stockage `/`** | **193 GiB** (`ext4` sur `/dev/sda` 200 Go) | **34 GiB utilisés (18 %)** / **160 GiB libres** | Sain (26 releases à purger plus tard) |
| **Latence I/O disque** | `r_await = 0,20 ms`, `w_await = 0,20–0,38 ms`, `%util = 0,05–0,50 %` | Quasi nulle | **Rapide (SSD/NVMe virtualisé)** |
| **Réseau & pare-feu** | Ports publics : `22`, `80`, `443` uniquement ; `3000` et `5432` strictement sur `127.0.0.1` | 10 connexions TCP `ESTAB`, 10 `TIME-WAIT` | **Durcissement réseau conforme** |
| **Services critiques** | `nginx`, `postgresql`, `scodi-api`, `fail2ban`, `chrony`, `ufw` | Tous `active` | Sain |
| **Sauvegardes & Rollback** | Dernière sauvegarde `20261201T021501Z` (`scodi_prod.dump`, `uploads.tar.gz`, configs) | **SHA-256 : 5/5 `OK`** ; 26 releases disponibles | **Intégrité vérifiée** |

### 2.2 Runtime Node.js (`scodi-api`)

| Métrique | Valeur mesurée | Observation |
|---|---|---|
| **Versions** | Node.js `v22.23.5`, npm `10.9.9` | Aligné avec la cible LTS |
| **Processus actifs** | **1 seul processus** (`/usr/bin/node /opt/scodi/current/dist/server/index.js`, PID `102491`, user `scodi`) | **N'exploite qu'1 vCPU sur 8** (12,5 % du CPU VPS) |
| **Mémoire / CPU** | `153,9 MiB` cgroup (`peak: 186,7 MiB`), `215 400 kB` RSS, `0,2 %` CPU | Très faible sous charge actuelle |
| **Limites systemd** | `LimitNOFILE=524288`, `TasksMax=28110`, `MemoryMax=infinity`, `CPUQuota=infinity` | Limites OS larges et saines pour `scodi-api` |
| **Release active** | `/opt/scodi/releases/20261201T1005Z-splash-modals-guide-partner-api` (démarrée à `10:06:10 UTC`) | **Ne contient pas encore** les correctifs P0 / pré-P1 |
| **Compteur erreurs 24h** | `1 163` lignes correspondant au motif `error\|exception\|unhandled\|ECONNREFUSED\|timeout\|500` | À corréler avec les déploiements et erreurs 401/500 applicatives |

### 2.3 PostgreSQL 16.15 & PostGIS 3.4.2 (`scodi_prod`)

| Paramètre / Métrique | Valeur mesurée | Référence recommandée (serveur 24 Go / 8 vCPU) |
|---|---|---|
| **Versions** | PostgreSQL `16.15`, PostGIS `3.4.2`, GEOS `3.12.1`, PROJ `9.4.0` | À jour |
| **Taille base** | **73 MB** | Très compacte actuellement |
| **Connexions actuelles** | `2` (`1 active` + `1 idle ClientRead`), `0` transaction longue `> 5s`, `0` deadlock | Charge instantanée quasi nulle |
| **Cache Hit Ratio** | **99,94 %** (`8 357 231` hits / `4 994` reads) | Excellent (toute la base de 73 Mo tient en RAM) |
| **`max_connections`** | `100` (`configuration file`) | Correct pour 1 process (`DB_POOL_MAX=20`), insuffisant sans PgBouncer en multi-workers |
| **`shared_buffers`** | **`128 MB`** (`16384 × 8 kB`, valeur par défaut Ubuntu) | **Sous-dimensionné** (0,5 % de la RAM au lieu de 4–6 Go) |
| **`effective_cache_size`** | `4 GB` (`default`) | **Sous-dimensionné** (vs 16–18 Go disponibles) |
| **`work_mem` / `maintenance_work_mem`** | `4 MB` / `64 MB` (`default`) | Conservateur pour agrégations & tris PostGIS sous charge |
| **`random_page_cost` / `effective_io_concurrency`** | `4` / `1` (`default`, profil HDD) | **Profil HDD** alors que la latence disque mesurée est `0,20–0,38 ms` (profil SSD/NVMe : `1.1` / `200`) |
| **`statement_timeout` / `idle_in_transaction_session_timeout`** | `0` / `0` (`default`) | **Aucune protection** contre requête ou transaction bloquée |
| **`log_min_duration_statement` / `shared_preload_libraries`** | `-1` / vide | **`pg_stat_statements` inactif**, requêtes lentes non journalisées |

**Volumétrie actuelle mesurée sur `scodi_prod` :**
- `users` : `8` | `hunters` : `1` | `permits` : `1` | `messages` : `41` | `alerts` : `0` | `notifications` : `0`
- `session` : `26` | `active_sessions` : `131` | `idempotency_keys` : `135` | `message_attachment_blobs` : `4` (`9,2 MB`)
- **`api_telemetry_events` : `21 700` lignes (`6,4 MB`)**

### 2.4 Nginx `1.24.0`

| Paramètre / Métrique | Valeur mesurée | Observation |
|---|---|---|
| **Syntaxe & workers** | `nginx -t` OK — `worker_processes auto;` (**8 workers actifs**, ~13 Mo RSS chacun) | Aligné sur les 8 vCPU |
| **`worker_connections`** | **`768`** (défaut Ubuntu) | **Plafond bas** pour 1 000–2 000 connexions + WebSockets |
| **FD limit par worker** | **Soft `1 024`** / Hard `524 288` (`21–23` FDs ouverts actuellement) | **`worker_rlimit_nofile` absent** → plafond effectif **~380–500 connexions proxifiées/worker** |
| **`multi_accept`** | Commenté (`# multi_accept on;`) | Non optimisé pour rafales de connexions |
| **`gzip` / `gzip_types`** | `gzip on;` **mais `gzip_types` est commenté !** | **CRITIQUE :** Nginx ne compresse actuellement **que `text/html`**, pas `application/json` ni `application/javascript` ni GeoJSON ! |
| **Codes HTTP (`scodi_access.log`, 9 572 requêtes récentes)** | `7 124`×`200`, `1 547`×`304`, `158`×`101` (WS), `479`×`401`, **`195`×`502`**, `12`×`404`, `9`×`400`, `8`×`500`, `4`×`499`, `4`×`403` | **`195` erreurs `502` = `195` erreurs upstream (`scodi_error.log`)**, très probablement causées par les redémarrages lors des 26 déploiements récents ; `479`×`401` concentrés sur `/api/messages/unread-count` (`106`) et `/api/alerts/unread-count` (`48`) |
| **Directives vhost** | Section 4 vide (`grep -rnE` sur `/etc/nginx/sites-enabled/` ne suit pas les symlinks ou vhost placé dans `/etc/nginx/conf.d/` ; fichier `syscodi.org.conf` confirmé dans la sauvegarde) | À inspecter en lecture seule ultérieurement si besoin (aucune commande hors des 3 scripts n'a été lancée) |

---

## 3. Limites & Goulots Réels Observés (Preuves Factuelles)

1. **Goulot critique #1 — `gzip_types` commenté dans `/etc/nginx/nginx.conf` (interaction directe avec P0) :**
   - Dans `nginx.conf`, seul `gzip on;` est actif ; `gzip_types` est commenté, donc les réponses JSON (`/api/...`) et JS ne sont **pas compressées par Nginx**.
   - **Action obligatoire avant déploiement P0 en production :** comme la correction P0 `shouldCompressInNode()` coupe la compression Node.js derrière Nginx (`x-forwarded-for`), il faudra **impérativement activer `gzip_types` dans Nginx** (validé d'abord en préproduction) ou définir temporairement `ENABLE_APP_COMPRESSION=true` tant que Nginx ne compresse pas `application/json`.
2. **Goulot critique #2 — Nginx bridé à `worker_connections 768` et `Max open files 1024` (soft) :**
   - En mode reverse proxy (1 socket client + 1 socket upstream + Socket.IO persistant), la limite soft `1 024` FDs/worker et `768` connexions/worker créera des rejets `502` / `too many open files` lors de montées à 1 000–2 000 utilisateurs simultanés (même si le VPS a 8 vCPU / 24 Go RAM).
3. **Goulot critique #3 — PostgreSQL 16 sur réglages d'usine (`shared_buffers = 128 MB`, `random_page_cost = 4`, `statement_timeout = 0`, `pg_stat_statements` absent) :**
   - Le VPS dispose de **24 Go de RAM**, mais PostgreSQL n'en utilise que `128 Mo` pour `shared_buffers`.
   - Déjà observables sur la petite base actuelle :
     - `api_telemetry_events` (`21 700` lignes) : **`601` `seq_scan` / `8 322 325` lignes scannées** (`13 847` lignes/scan) — nécessitera un index adapté (`created_at`, `path_pattern`, etc.) validé en préproduction.
     - `public.session` (`34 783` `seq_scan`) et `public.users` (`28 425` `seq_scan`) — confirment l'intérêt majeur des correctifs P0 (`CustomPGStore` throttlé + déduplication `isSuperAdmin`).
     - **4 index GiST en doublon** (`departements`, `protected_zones`, `regions`, `zones`) qui doublent le coût des écritures spatiales.
     - `public.hunting_guides` : **15 MB pour 1 seule ligne** (`6 dead_rows`) → présence probable d'images binaires/base64 volumineuses en base (`photo` + TOAST).
4. **Goulot critique #4 — Node.js mono-processus sur 8 vCPU :**
   - Le matériel (8 vCPU / 24 Go RAM) est sous-exploité à 12,5 % côté applicatif ; 1 seul processus Node.js plafonnera sur son Event Loop unique bien avant la saturation matérielle du VPS (notamment sur login `bcrypt`, sérialisation JSON et Socket.IO au-delà de 300–500 VUs).
5. **Observation critique #5 — Volumétrie actuelle de production insuffisante pour des tests de charge réalistes :**
   - `scodi_prod` ne contient aujourd'hui que **8 utilisateurs, 1 chasseur, 1 permis, 41 messages et 0 alerte**. Une préproduction restaurée depuis le dump seul ne permettrait pas de mesurer le comportement à **2 000 utilisateurs**. Il faudra **générer un jeu de données synthétiques réaliste en préproduction** (2 000 comptes, chasseurs, permis, messages, alertes, notifications) en plus de l'anonymisation.
6. **Points opérationnels secondaires :**
   - `Swap: 0B` (recommandation : prévoir un swap minimal de 2–4 Go avec `vm.swappiness=10` en filet de sécurité anti-OOM lors d'une fenêtre de maintenance ultérieure).
   - **26 releases** accumulées dans `/opt/scodi/releases` (prévoir la rotation automatique à 5 releases).
   - **479 erreurs `401`** dans `scodi_access.log` dominées par le polling `/api/messages/unread-count` (`106`) et `/api/alerts/unread-count` (`48`) → vérifier côté client que ces pollings s'arrêtent proprement dès réception d'un `401`.

---

## 4. Recommandations de Dimensionnement (Mise à Jour Post-Mesure)

### 4.1 Production actuelle (`51.161.161.181`)
- **Matériel actuel mesuré : 8 vCPU / 24 Go RAM / 200 Go disque rapide.**
- **Conclusion capacitaire (estimation technique à valider par k6 en préprod) :**
  - **Aucun upgrade matériel du VPS de production n'est nécessaire** pour la cible **100 à 300 utilisateurs simultanés** (et probablement jusqu'à **500–1 000 VUs** après optimisation logicielle + configuration).
  - La priorité absolue est **logicielle et de configuration** (à valider d'abord intégralement en préproduction) :
    1. Déploiement des correctifs P0 + pré-P1 (`syscodi-seo-mobile-step7`).
    2. Tuning **Nginx** (`worker_rlimit_nofile 65535`, `worker_connections 4096`, `multi_accept on`, activation `gzip_types` pour JSON/JS/CSS/GeoJSON, `keepalive` upstream).
    3. Tuning **PostgreSQL 16** adapté à 24 Go RAM (`shared_buffers = 4GB`, `effective_cache_size = 16GB`, `work_mem = 16MB`, `maintenance_work_mem = 512MB`, `random_page_cost = 1.1`, `effective_io_concurrency = 200`, `statement_timeout = 30s`, `idle_in_transaction_session_timeout = 60s`, `log_min_duration_statement = 250ms`, `pg_stat_statements`), plus création `CONCURRENTLY` des index validés en Étape 4.
    4. Pour le palier **500 → 2 000 utilisateurs simultanés (Phase P2)** : multi-instances Node.js (ex. 4 workers sur les 8 vCPU) + **PgBouncer** (transaction pooling) + **Redis** (sessions + `@socket.io/redis-adapter`), sans même avoir besoin de changer immédiatement de serveur si les tests P1/P2 confirment la marge CPU/RAM.

### 4.2 Environnement de Préproduction Isolée (Prochaine étape — NON provisionnée)
- **Option A recommandée pour Étapes 4 & 5 (10 → 300 VUs) :**
  - **VPS Ubuntu 24.04 LTS isolé : 4 vCPU / 8 Go RAM / 80–160 Go NVMe** (~12–25 € HT/mois) + petite instance séparée générateur k6 (2 vCPU / 4 Go RAM, facturation horaire ~2–5 €).
  - **Indispensable :** restauration du dump anonymisé (`anonymize-preprod.sql`) **+ script de seeding synthétique** (2 000 utilisateurs, ~2 000 chasseurs, ~3 000 permis, ~20 000 messages, ~5 000 alertes / 50 000 notifications) pour que les plans `EXPLAIN (ANALYZE, BUFFERS)` et les tirs k6 soient représentatifs de l'objectif 2 000 utilisateurs.
- **Option A+ (si souhait d'un test à l'échelle 1:1 jusqu'à 1 000–2 000 VUs dès la préprod) :**
  - Clone temporaire **8 vCPU / 24 Go RAM** (identique à `vps-8fcd4844`, ~35–55 € HT pour 1 mois, résilié après campagne).

---

## 5. Résultats Bruts Nettoyés (Horodatés, Sans Secrets)

### 5.1 Sortie `audit-vps-passif.sh` (`2026-12-01T12:20:42Z`)

```text
========================================================================
 SYSCoDi — AUDIT PASSIF VPS & NODE.JS (LECTURE SEULE)
 Date UTC : 2026-12-01T12:20:42Z
 Hostname : vps-8fcd4844
========================================================================

### 1. SYSTÈME & CPU
Linux vps-8fcd4844 6.8.0-136-generic #136-Ubuntu SMP PREEMPT_DYNAMIC Wed Jul  1 21:53:05 UTC 2026 x86_64 x86_64 x86_64 GNU/Linux
PRETTY_NAME="Ubuntu 24.04.5 LTS"
VERSION_ID="24.04"
vCPU count : 8
CPU(s):                                  8
On-line CPU(s) list:                     0-7
Model name:                              Intel Core Processor (Haswell, no TSX)
BIOS Model name:                         pc-i440fx-9.2  CPU @ 2.0GHz
Thread(s) per core:                      1
Core(s) per socket:                      1
Socket(s):                               8
Hypervisor vendor:                       KVM
NUMA node0 CPU(s):                       0-7
 12:20:42 up 1 day, 18:02,  1 user,  load average: 0.00, 0.00, 0.00
procs -----------memory---------- ---swap-- -----io---- -system-- -------cpu-------
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st gu
 1  0      0 369200 1198984 21716052    0    0     8   321  138    0  0  0 100  0  0  0
 0  0      0 368700 1198984 21716320    0    0     0     0  143   99  0  0 100  0  0  0
 0  0      0 368700 1198984 21716320    0    0     0     0   96   89  0  0 100  0  0  0

### 2. MÉMOIRE RAM & SWAP
               total        used        free      shared  buff/cache   available
Mem:            22Gi       1.1Gi       360Mi        56Mi        21Gi        21Gi
Swap:             0B          0B          0B
MemTotal:       24026872 kB
MemFree:          368700 kB
MemAvailable:   22821436 kB
Cached:         18135208 kB
SwapCached:            0 kB
SwapTotal:             0 kB
SwapFree:              0 kB

### 3. DISQUE & STOCKAGE & I/O
Filesystem     Type   Size  Used Avail Use% Mounted on
tmpfs          tmpfs  2.3G  1.1M  2.3G   1% /run
/dev/sda1      ext4   193G   34G  160G  18% /
tmpfs          tmpfs   12G  1.1M   12G   1% /dev/shm
tmpfs          tmpfs  5.0M     0  5.0M   0% /run/lock
/dev/sda16     ext4   881M  117M  703M  15% /boot
/dev/sda15     vfat   105M  6.2M   99M   6% /boot/efi
tmpfs          tmpfs  2.3G   12K  2.3G   1% /run/user/1000
NAME ROTA  SIZE TYPE MODEL
sda     1  200G disk QEMU HARDDISK
avg-cpu: %user 0.08 | %system 0.04 | %iowait 0.00 | %steal 0.00 | %idle 99.88
sda (moyenne) : r/s=0.30 r_await=0.20ms | w/s=8.60 wkB/s=364.44 w_await=0.38ms | %util=0.05
sda (pic 1s)  : r/s=0.00 | w/s=192.00 wkB/s=1024.00 w_await=0.20ms | %util=0.50

### 4. RÉSEAU & CONNEXIONS ACTIVES
Total: 187 | TCP: 31 (estab 10, closed 10, orphaned 1, timewait 10)
Sockets par état TCP : 10 TIME-WAIT, 10 LISTEN, 10 ESTAB, 1 FIN-WAIT-1
Ports en écoute :
LISTEN 127.0.0.1:5432 (postgres)
LISTEN 127.0.0.1:3000 (node, pid=102491)
LISTEN 0.0.0.0:80 / [::]:80 (nginx)
LISTEN 0.0.0.0:443 / [::]:443 (nginx)
LISTEN 0.0.0.0:22 / [::]:22 (sshd)

### 5. LIMITES SYSTÈME (ULIMIT / SYSCTL)
ulimit -n (shell) : 1024
net.core.somaxconn = 4096
net.ipv4.ip_local_port_range = 32768 60999
net.ipv4.tcp_tw_reuse = 2
vm.swappiness = 60

### 6. NODE.JS & SERVICE scodi-api
node : v22.23.5 | npm : 10.9.9
scodi-api.service : active (running) since 2026-12-01 10:06:10 UTC (2h 14min)
MainPID=102491 | Memory=153.9M (peak 186.7M, RSS 215400 kB) | Tasks=11/28110 | CPU=18.177s (0.2%)
LimitNOFILE=524288 | MemoryMax=infinity | CPUQuotaPerSecUSec=infinity | Restart=always
ExecStart=/usr/bin/node /opt/scodi/current/dist/server/index.js
Erreurs récentes scodi-api (24h, comptage) : 1163

### 7. SERVICES CRITIQUES
nginx      : active
postgresql : active
scodi-api  : active
fail2ban   : active
chrony     : active
ufw        : active

### 8. SAUVEGARDES & RELEASES
Dernières sauvegardes : 20261129T203654Z .. 20261201T021501Z
SHA-256 (/var/backups/scodi/daily/20261201T021501Z) :
  ./config/scodi-api.service: OK
  ./config/scodi.env.keys: OK
  ./config/syscodi.org.conf: OK
  ./scodi_prod.dump: OK
  ./uploads.tar.gz: OK
Releases disponibles : 26 répertoires dans /opt/scodi/releases
Lien courant : /opt/scodi/releases/20261201T1005Z-splash-modals-guide-partner-api
```

### 5.2 Sortie `audit-postgres-passif.sql` (`2026-12-01T12:21:41Z`, base `scodi_prod`)

```text
=== 1. VERSIONS POSTGRESQL & POSTGIS ===
PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu, 64-bit
POSTGIS="3.4.2 c19ce56" [EXTENSION] PGSQL="160" GEOS="3.12.1-CAPI-1.18.1" PROJ="9.4.0"

=== 2. PARAMÈTRES CRITIQUES POSTGRESQL (LECTURE SEULE) ===
checkpoint_completion_target        | 0.9    |      | default
effective_cache_size                | 524288 | 8kB  | default (4 GB)
effective_io_concurrency            | 1      |      | default
idle_in_transaction_session_timeout | 0      | ms   | default
log_min_duration_statement          | -1     | ms   | default
maintenance_work_mem                | 65536  | kB   | default (64 MB)
max_connections                     | 100    |      | configuration file
max_parallel_workers                | 8      |      | default
max_parallel_workers_per_gather     | 2      |      | default
max_worker_processes                | 8      |      | default
random_page_cost                    | 4      |      | default
shared_buffers                      | 16384  | 8kB  | configuration file (128 MB)
shared_preload_libraries            |        |      | default
statement_timeout                   | 0      | ms   | default
synchronous_commit                  | on     |      | default
wal_buffers                         | 512    | 8kB  | default (4 MB)
work_mem                            | 4096   | kB   | default (4 MB)

=== 3 & 4. CONNEXIONS, TRANSACTIONS LONGUES & VERROUS ===
active : 1 | idle (ClientRead) : 1
Transactions > 5s : 0 | Verrous bloquants : 0 (1 AccessShareLock courant)

=== 5. CACHE HIT RATIO & STATISTIQUES BASE ===
scodi_prod | numbackends=2 | commits=128268 | rollbacks=276 | blks_read=4994 | blks_hit=8357231
cache_hit_ratio_pct = 99.94 % | temp_files=1 (5978 kB) | deadlocks=0

=== 6. TAILLE DE LA BASE & TOP TABLES ===
total_db_size : 73 MB
public.hunting_guides           | live=1     | dead=6  | total=15 MB   | seq=871   | idx=30    (3.3%)
public.especes                  | live=8     | dead=20 | total=9976 kB | seq=391   | idx=42    (9.7%)
public.message_attachment_blobs | live=4     | dead=14 | total=9192 kB | seq=8     | idx=18    (69.2%)
public.hunter_attachments       | live=1     | dead=7  | total=8368 kB | seq=13    | idx=159   (92.4%)
public.spatial_ref_sys          | live=8500  | dead=0  | total=7144 kB | seq=1     | idx=9356  (100.0%)
public.api_telemetry_events     | live=21700 | dead=0  | total=6408 kB | seq=601   | idx=433   (41.9%)
public.departements             | live=45    | dead=0  | total=776 kB  | seq=585   | idx=1     (0.2%)
public.regions                  | live=14    | dead=0  | total=424 kB  | seq=797   | idx=181   (18.5%)
public.active_sessions          | live=131   | dead=9  | total=120 kB  | seq=790   | idx=313   (28.4%)
public.users                    | live=8     | dead=22 | total=96 kB   | seq=28425 | idx=12081 (29.8%)
public.session                  | live=26    | dead=30 | total=96 kB   | seq=34783 | idx=17798 (33.8%)
public.history                  | live=304   | dead=0  | total=88 kB   | seq=233   | idx=3     (1.3%)

=== 7. TABLES À FORTS SEQ_SCAN ===
api_telemetry_events | live=21700 | seq_scan=601 | seq_tup_read=8322325 | avg=13847.5
active_sessions      | live=131   | seq_scan=790 | seq_tup_read=54196   | avg=68.6
history              | live=304   | seq_scan=233 | seq_tup_read=34417   | avg=147.7
idempotency_keys     | live=135   | seq_scan=321 | seq_tup_read=23179   | avg=72.2

=== 8. INDEX SPATIAUX GIST (18 index dont 4 doublons identifiés) ===
Doublons GiST repérés :
- departements    : departements_geom_idx == idx_departements_geom (geom)
- protected_zones : protected_zones_geom_idx == idx_protected_zones_geom (geom)
- regions         : regions_geom_idx == idx_regions_geom (geom)
- zones           : idx_zones_geom_gist == idx_zones_geometry (geometry)

=== 9. VOLUMÉTRIE TABLES CRITIQUES ===
users=8 | session=26 | active_sessions=131 | api_telemetry_events=21700 | idempotency_keys=135
message_attachment_blobs=4 | alerts=0 | notifications=0 | messages=41 | permits=1 | hunters=1

=== 10. pg_stat_statements ===
NOTICE: pg_stat_statements NON activé — activer en préproduction pour profiler les requêtes lentes.
```

### 5.3 Sortie `audit-nginx-passif.sh` (`2026-12-01T12:21:03Z`)

```text
========================================================================
 SYSCoDi — AUDIT PASSIF NGINX (LECTURE SEULE)
 Date UTC : 2026-12-01T12:21:03Z
========================================================================

### 1. VERSION & TEST SYNTAXE
nginx version: nginx/1.24.0 (Ubuntu)
nginx: the configuration file /etc/nginx/nginx.conf syntax is ok
nginx: configuration file /etc/nginx/nginx.conf test is successful

### 2. PARAMÈTRES GLOBAUX (/etc/nginx/nginx.conf)
worker_processes auto;
  worker_connections 768;
  # multi_accept on;
  gzip on;
  # gzip_vary on;
  # gzip_proxied any;
  # gzip_comp_level 6;
  # gzip_buffers 16 8k;
  # gzip_http_version 1.1;
  # gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript;

### 3. WORKERS & FD LIMITS
1 master (8000 kB RSS) + 8 workers www-data (~12.6–13.4 MB RSS chacun)
Open files par worker : 21–23 | Max open files : Soft 1024 / Hard 524288

### 4. DIRECTIVES VHOST
(aucune ligne retournée dans /etc/nginx/sites-enabled/ par grep -r)

### 5. CODES HTTP (/var/log/nginx/scodi_access.log, <= 50 000 lignes)
7124 200 | 1547 304 | 479 401 | 195 502 | 158 101 | 16 204 | 14 201 | 12 404 | 9 400 | 8 500 | 4 499 | 4 403 | 1 405 | 1 206

Top 15 chemins en erreur 4xx/5xx (sans query string) :
  106 401 GET /api/messages/unread-count
   48 401 GET /api/alerts/unread-count
   36 401 GET /api/themes/active
   32 502 GET /api/domaines/public/active
   25 502 GET /api/messages/unread-count
   23 502 GET /api/messages/sent
   19 502 GET /api/messages/inbox
   19 502 GET /api/messages/group/inbox
   18 401 GET /api/roles-metier
   18 401 GET /api/domaines
   18 401 GET /api/departements
   18 401 GET /api/agents
   18 401 GET /api/agent-grades
   18 401 GET /api/affectations
   15 502 GET /socket.io/

### 6. ERREURS NGINX (/var/log/nginx/scodi_error.log)
195 [error] | 150 [warn]
Occurrences upstream timed out / connection refused / too many open files : 195
```

---

## 6. Point d'Arrêt — Validation Humaine Requise

Conformément aux consignes, **toutes les opérations s'arrêtent ici** :
- **Aucune modification** n'a été apportée au VPS `51.161.161.181`.
- **Aucune préproduction** n'a été provisionnée.
- **Aucun test de charge** n'a été lancé.

Prochaines décisions attendues après votre validation de ce rapport :
1. Validation du profil de préproduction isolée (**Option A : 4 vCPU / 8 Go RAM** ~12–25 € HT/mois, ou **Option A+ : 8 vCPU / 24 Go RAM** à l'identique du VPS de production pour tests 1:1).
2. Autorisation de préparer le **script de seeding synthétique préprod** (2 000 utilisateurs + données métier réalistes, exécuté uniquement en préprod après `anonymize-preprod.sql`) afin que les **Étapes 4 (`EXPLAIN` + 9 index) et 5 (k6 10→300 VUs)** reflètent une vraie charge de 2 000 utilisateurs.
