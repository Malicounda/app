# Plan d'Architecture & de Sécurité - Préproduction Isolée SYSCoDi (Mission P1 - Étape 3, Révisé Audit Sécurité)

- **Date :** 2026-12-01 (révisé après audit statique de sécurité pré-provisionnement)
- **Profil retenu :** **Option A** - VPS dédié Ubuntu 24.04 LTS (**4 vCPU / 8 Go RAM / 80 à 160 Go NVMe**) + **générateur k6 séparé** (2 vCPU / 4 Go RAM, instancié uniquement lors de l'Étape 5)
- **Statut :** **ARCHITECTURE & SCRIPTS DURCIS - AUCUN SERVEUR PROVISIONNÉ, AUCUNE EXÉCUTION LANCÉE**
- **Règle absolue :** isolation réseau, système, cryptographique et applicative totale vis-à-vis de la production (`https://syscodi.org` / VPS `51.161.161.181` / hostname `vps-8fcd4844` / base `scodi_prod`).

---

## 1. Architecture Cible & Isolation Réseau Stricte (Option A)

```text
  [Poste Admin]                      [Générateur k6 séparé - Étape 5 uniquement]
   (<IP_ADMIN>)                       (2 vCPU / 4 Go RAM, <IP_GENERATEUR_K6>)
          │                                            │
          │ SSH 22/tcp (clé ed25519 dédiée préprod)    │ HTTPS 443/tcp (allowlist)
          ▼                                            ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  VPS PRÉPRODUCTION ISOLÉE - Option A (Ubuntu 24.04 LTS, 4 vCPU, 8 Go RAM)   │
│  IP dédiée ≠ 51.161.161.181 | Hostname : scodi-preprod-01                   │
│                                                                              │
│  UFW : default DENY incoming  |  default DENY outgoing (EGRESS VERROUILLÉ)  │
│    IN  : 22/tcp (<IP_ADMIN>) | 443/tcp (<IP_ADMIN>, <IP_GENERATEUR_K6>)     │
│    OUT : DENY 51.161.161.181 (priorité 1) | DENY 25,465,587 (SMTP)          │
│          ALLOW lo | 53/udp,tcp (DNS) | 123/udp (NTP)                        │
│          (80/443 sortants OUVERTS UNIQUEMENT pendant installation, puis     │
│           FERMÉS avant démarrage scodi-api => 0 FCM / WebPush / Supabase)   │
│                                                                              │
│  [Nginx 1.24+ Reverse Proxy + TLS + allow 127.0.0.1/<IP_ADMIN>/<IP_K6>]     │
│    ├── /            ──► /opt/scodi/current/client/dist (X-Robots-Tag noindex)│
│    ├── /api/        ──► http://127.0.0.1:3000 (keepalive 64, gzip_types ON) │
│    └── /socket.io/  ──► http://127.0.0.1:3000 (JWT/Session obligatoire)     │
│                             │                                                │
│                             ├── Node.js 22 LTS (scodi-api.service,           │
│                             │   branche syscodi-seo-mobile-step7,            │
│                             │   /etc/scodi/scodi-preprod.env)                │
│                             ├── Uploads locaux vides : /var/lib/scodi/uploads│
│                             └── PostgreSQL 16 + PostGIS : 127.0.0.1:5432     │
│                                 Base dédiée : scodi_preprod                  │
│                                 Rôle applicatif : scodi_preprod_app          │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Politique Firewall UFW (Entrant + Sortant Restrictif) & Cohérence Nginx

### 2.1 Politique UFW - `default deny incoming` ET `default deny outgoing`

| Direction | Règle UFW | Statut en phase install | Statut en phase active / k6 | Justification |
|---|---|---|---|---|
| **Défaut** | `default deny incoming` | **Actif** | **Actif** | Aucun port exposé par défaut. |
| **Défaut** | **`default deny outgoing`** | **Actif** | **Actif** | **Bloque toute sortie réseau non autorisée au niveau noyau (Netfilter).** |
| **OUT (priorité 1)** | `insert 1 deny out to 51.161.161.181` | **Actif** | **Actif** | Interdiction absolue de joindre le VPS de production (même pendant l'installation). |
| **OUT (priorité 2)** | `deny out 25/tcp`, `465/tcp`, `587/tcp` | **Actif** | **Actif** | Blocage noyau de tout trafic SMTP sortant. |
| **OUT (permanent)** | `allow out 53/udp`, `allow out 53/tcp` | **Actif** | **Actif** | Résolution DNS locale / système (peut être restreinte à l'IP du résolveur OVH/systemd). |
| **OUT (permanent)** | `allow out 123/udp` | **Actif** | **Actif** | Synchronisation horaire NTP (`chrony`) indispensable pour JWT, cookies et idempotence. |
| **OUT (temporaire)** | `allow out 80/tcp`, `allow out 443/tcp` | **Temporaire** | **SUPPRIMÉ (BLOQUÉ)** | Nécessaire uniquement pour `apt-get`, NodeSource, `git clone` GitHub, `npm ci` et Certbot. **Supprimé avant le démarrage de `scodi-api`**, ce qui garantit au niveau noyau qu'**aucun appel HTTPS sortant vers FCM (`fcm.googleapis.com:443`), WebPush, Supabase ou `syscodi.org` ne peut aboutir**. |
| **IN (strict)** | `allow from <IP_ADMIN> to any port 22 proto tcp` | **Actif** | **Actif** | SSH réservé exclusivement à l'administrateur (clé dédiée `id_ed25519_scodi_preprod`). |
| **IN (strict)** | `allow from <IP_ADMIN> to any port 443 proto tcp` | **Actif** | **Actif** | Accès HTTPS préprod réservé à l'administrateur. |
| **IN (strict)** | `allow from <IP_GENERATEUR_K6> to any port 443 proto tcp` | Inactif | **Actif (Étape 5)** | Accès HTTPS préprod réservé au générateur k6 dédié. |
| **IN (fermés)** | Ports `3000`, `5432`, `80` (sauf 2 min ACME HTTP-01 si DNS-01 indisponible) | **Fermés** | **Fermés** | Aucun accès direct à Node.js ni à PostgreSQL. |

### 2.2 Cohérence stricte UFW ↔ Nginx
- **Nginx vhost préprod (`/etc/nginx/sites-available/scodi-preprod.conf`) :**
  ```nginx
  # Défense en profondeur alignée sur UFW (127.0.0.1 autorisé pour le contrôle local V7)
  allow 127.0.0.1;
  allow ::1;
  allow <IP_ADMIN>;
  allow <IP_GENERATEUR_K6>;
  deny all;

  add_header X-Robots-Tag "noindex, nofollow, noarchive" always;
  ```
- **Certificat TLS :** privilégier **Certbot challenge DNS-01** (aucune ouverture entrante du port `80/tcp`). Si HTTP-01 est utilisé, n'ouvrir `80/tcp` que pendant la fenêtre de 2 minutes d'émission puis le refermer immédiatement.

---

## 3. Protection de Bout en Bout du Dump de Production

Le dump `scodi_prod.dump` contient potentiellement des données personnelles (emails, téléphones, pièces d'identité BYTEA) **avant** exécution d'`anonymize-preprod.sql`. Les mesures suivantes sont obligatoires :

| Risque sur le dump brut | Mesure technique obligatoire | Vérification |
|---|---|---|
| **Interception en transit** | Chiffrement préalable du `.dump` (`gpg --symmetric --cipher-algo AES256` ou `age`) **avant** transfert + transport chiffré `scp -i ~/.ssh/id_ed25519_scodi_preprod` exclusivement par l'administrateur. | Aucun fichier `.dump` en clair sur le réseau. |
| **Persistance non chiffrée sur disque préprod** | Déchiffrement **en mémoire `tmpfs`** (`/dev/shm/scodi_preprod_prep_XXXXXX`, `chmod 700`) par `run-preprod-prepare.sh`, puis **destruction sécurisée (`shred -u -n 3`)** automatique dans le `trap EXIT` et suppression du dump brut dès validation de l'anonymisation. | Contrôle `V2` vérifie `0` fichier `*.dump` résiduel dans `/var/backups/scodi-preprod-import/`. |
| **Accès applicatif avant anonymisation** | `run-preprod-prepare.sh` **refuse de démarrer** si `systemctl is-active scodi-api` est actif. L'application ne démarre qu'**après** succès complet de `verify-preprod-isolation.sh --pre-start`. | Verrou bloquant dans `run-preprod-prepare.sh:91`. |
| **Interruption en cours d'anonymisation** | `trap cleanup_on_exit EXIT INT TERM` : si le script s'interrompt entre `pg_restore` et la fin validée d'`anonymize-preprod.sql` (`ANON_COMPLETED=0`), il **exécute immédiatement `DROP DATABASE scodi_preprod`**. | Zéro base partiellement restaurée non anonymisée. |
| **Accès public à PostgreSQL** | `listen_addresses = 'localhost'`, `pg_hba.conf` limité à `127.0.0.1/32` (`scram-sha-256`), port `5432` fermé par UFW. | Vérifié par `ss -tlnp` & UFW. |
| **Sauvegarde automatique contenant des données brutes** | **Aucun cron `scodi-pg-backup.sh` n'est activé avant la validation `V2`-`V3`.** Le snapshot de référence `/var/backups/scodi-preprod/baseline-seeded.dump` n'est généré qu'**après** succès de `verify-preprod-isolation.sh --pre-start` (données 100 % anonymisées + synthétiques). | Vérifié dans `V8`. |
| **Fuite de pièces jointes disque (`uploads.tar.gz`)** | `uploads.tar.gz` n'est **jamais transféré** vers la préproduction ; `/var/lib/scodi/uploads` reste vide. | Vérifié dans `V2` (`UPLOADS_COUNT = 0`). |

---

## 4. PostgreSQL 16 + PostGIS, Nginx & Node.js (Option A : 4 vCPU / 8 Go RAM)

### 4.1 PostgreSQL 16 (`/etc/postgresql/16/main/conf.d/99-syscodi-preprod.conf`)
Calibré pour **8 Go RAM / 4 vCPU / NVMe** (corrige les réglages d'usine mesurés sur la production à l'Étape 2) :
- `shared_buffers = 2GB`, `effective_cache_size = 6GB`, `work_mem = 16MB`, `maintenance_work_mem = 512MB`, `wal_buffers = 16MB`
- `random_page_cost = 1.1`, `effective_io_concurrency = 200`, `max_worker_processes = 4`, `max_parallel_workers = 4`
- `max_connections = 100`, `statement_timeout = 30000`, `idle_in_transaction_session_timeout = 60000`
- `shared_preload_libraries = 'pg_stat_statements'`, `log_min_duration_statement = 200`

### 4.2 Nginx 1.24+ (`/etc/nginx/nginx.conf` + vhost préprod)
Corrige les 2 goulots critiques identifiés à l'Étape 2 :
- `worker_processes auto;` (4 workers), **`worker_rlimit_nofile 65535;`**, **`worker_connections 4096;`**, **`multi_accept on;`**
- **`gzip on; gzip_vary on; gzip_proxied any; gzip_min_length 1024; gzip_types text/plain text/css application/json application/javascript application/geo+json text/xml application/xml image/svg+xml;`**
- `upstream scodi_api_preprod { server 127.0.0.1:3000; keepalive 64; }`
- Restriction IP (`allow 127.0.0.1; allow ::1; allow <IP_ADMIN>; allow <IP_GENERATEUR_K6>; deny all;`) + `X-Robots-Tag "noindex, nofollow, noarchive" always;`.

### 4.3 Node.js 22 LTS & `/etc/scodi/scodi-preprod.env` (placeholders - ZÉRO secret réel)
- Unité `/etc/systemd/system/scodi-api.service` pointant exclusivement sur `EnvironmentFile=/etc/scodi/scodi-preprod.env` (`chmod 640`, `root:scodi`), `LimitNOFILE=65535`.
- Swap anti-OOM de `2 Go` (`/swapfile`, `vm.swappiness=10`).
- Variables `/etc/scodi/scodi-preprod.env` :
  - `SCODI_ENV=preprod`, `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=3000`, `DB_POOL_MAX=20`
  - `DATABASE_URL=postgresql://scodi_preprod_app:<PG_PASS_32CHARS>@127.0.0.1:5432/scodi_preprod`
  - `SESSION_SECRET=<OPENSSL_RAND_HEX_32_A>`, `JWT_SECRET=<OPENSSL_RAND_HEX_32_B>` (100 % distincts de la production)
  - `FRONTEND_URL=https://<DOMAINE_PREPROD>`, `CORS_ORIGIN=https://<DOMAINE_PREPROD>`
  - `STORAGE_PATH=/var/lib/scodi/uploads`, `SEED_REFOREST_ADMIN=false`, `DISABLE_APP_COMPRESSION=false`, `ENABLE_APP_COMPRESSION=false`
  - **Strictement vides :** `VAPID_PUBLIC_KEY=`, `VAPID_PRIVATE_KEY=`, `VAPID_EMAIL=`, `SMTP_HOST=`, `SMTP_PORT=`, `SMTP_USER=`, `SMTP_PASS=`, `SMTP_FROM=`, `SUPPORT_EMAIL_TO=`, `SUPABASE_URL=`, `SUPABASE_SERVICE_ROLE_KEY=`, `REDIS_URL=`.
  - **Aucun fichier `serviceAccountKey.json`** présent sur le serveur.

---

## 5. Commandes Exactes Prêtes à Exécuter (UNIQUEMENT Après Validation & Provisionnement)

> **NE RIEN EXÉCUTER AVANT AUTORISATION.** Exécution exclusive sur le nouveau VPS `<IP_PREPROD>` (jamais sur `51.161.161.181`).

### Phase A - Système, UFW egress restrictif (fenêtre d'installation) & paquets
```bash
sudo hostnamectl set-hostname scodi-preprod-01

# 1. Politique UFW restrictive dès la 1re minute (fenêtre installation 80/443 sortants temporaire)
sudo ufw --force reset
sudo ufw default deny incoming
sudo ufw default deny outgoing
sudo ufw insert 1 deny out to 51.161.161.181 comment 'BLOCK PROD VPS'
sudo ufw deny out 25/tcp comment 'BLOCK SMTP 25'
sudo ufw deny out 465/tcp comment 'BLOCK SMTP 465'
sudo ufw deny out 587/tcp comment 'BLOCK SMTP 587'
sudo ufw allow from <IP_ADMIN> to any port 22 proto tcp comment 'SSH admin'
sudo ufw allow from <IP_ADMIN> to any port 443 proto tcp comment 'HTTPS admin'
sudo ufw allow out 53/udp comment 'DNS udp'
sudo ufw allow out 53/tcp comment 'DNS tcp'
sudo ufw allow out 123/udp comment 'NTP chrony'
sudo ufw allow out 80/tcp comment 'TEMP install apt'
sudo ufw allow out 443/tcp comment 'TEMP install https'
sudo ufw --force enable

# 2. Paquets, Node.js 22 LTS, PostgreSQL 16 + PostGIS, Swap 2 Go
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y curl git ca-certificates gnupg age lsb-release \
  chrony fail2ban nginx certbot python3-certbot-nginx logrotate \
  postgresql postgresql-contrib postgis sysstat
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-syscodi-preprod.conf
sudo sysctl --system
```

### Phase B - PostgreSQL dédié, déploiement `syscodi-seo-mobile-step7` & fermeture egress 80/443
```bash
# 1. Base et rôle applicatif dédiés (aucune base scodi_prod sur ce serveur)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE scodi_preprod_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '<PG_PASS_PREPROD>';"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE scodi_preprod ENCODING 'UTF8' OWNER scodi_preprod_app;"
# Copier /etc/postgresql/16/main/conf.d/99-syscodi-preprod.conf puis :
sudo systemctl restart postgresql

# 2. Utilisateur scodi, env & build de la branche syscodi-seo-mobile-step7 (scodi-api laissé ARRÊTÉ)
sudo adduser --system --group --home /opt/scodi --shell /usr/sbin/nologin scodi
sudo mkdir -p /opt/scodi/releases /var/lib/scodi/uploads /etc/scodi /var/backups/scodi-preprod /var/backups/scodi-preprod-import
sudo chown -R scodi:scodi /opt/scodi /var/lib/scodi/uploads
sudo chmod 750 /opt/scodi /opt/scodi/releases /var/lib/scodi/uploads /etc/scodi
sudo chmod 700 /var/backups/scodi-preprod /var/backups/scodi-preprod-import
# Créer /etc/scodi/scodi-preprod.env (chmod 640 root:scodi) + /etc/systemd/system/scodi-api.service
# Déployer le code de syscodi-seo-mobile-step7 dans /opt/scodi/current et obtenir le certificat TLS

# 3. VERROUILLAGE EGRESS AVANT TOUTE RESTAURATION OU DÉMARRAGE APPLICATIF :
sudo ufw delete allow out 80/tcp
sudo ufw delete allow out 443/tcp
sudo ufw status verbose
```

### Phase C - Restauration chiffrée + anonymisation + seeding + contrôles V1-V8
```bash
# 1. S'assurer que scodi-api est arrêté
sudo systemctl stop scodi-api 2>/dev/null || true

# 2. Mot de passe synthétique stocké temporairement en RAM (tmpfs 0600, jamais en historique shell)
umask 077
read -r -s -p "Mot de passe synthétique préprod (>=12 chars): " PW && printf '%s' "$PW" > /dev/shm/preprod_pw.txt && unset PW; echo ""

# 3. Exécuter l'orchestrateur (vérifie SHA-256, déchiffre en /dev/shm, restaure, anonymise,
#    détruit le dump brut par shred, seede 2k/2k/3k/20k/5k/50k, exécute V1-V5 --pre-start)
sudo bash /opt/scodi/current/performance-audit/scripts-monitoring/run-preprod-prepare.sh \
  --confirm-preprod \
  --backup-dir /var/backups/scodi-preprod-import/<TS> \
  --password-file /dev/shm/preprod_pw.txt

# 4. Snapshot de référence propre (uniquement APRÈS V1-V5 PASS)
sudo -u postgres pg_dump --format=custom --compress=9 \
  --file=/var/backups/scodi-preprod/baseline-seeded.dump scodi_preprod
sudo chmod 600 /var/backups/scodi-preprod/baseline-seeded.dump

# 5. Démarrer scodi-api et Nginx, puis exécuter la suite complète V1-V8 (--post-start)
sudo systemctl enable --now scodi-api
sudo nginx -t && sudo systemctl reload nginx
sudo bash /opt/scodi/current/performance-audit/scripts-monitoring/verify-preprod-isolation.sh \
  --post-start \
  --preprod-url "https://<DOMAINE_PREPROD>" \
  --password-file /dev/shm/preprod_pw.txt

# 6. Détruire immédiatement le fichier mot de passe temporaire en RAM
shred -u -n 3 /dev/shm/preprod_pw.txt 2>/dev/null || rm -f /dev/shm/preprod_pw.txt
```

---

## 6. Matrice Exécutable des Contrôles V1-V8 (Arrêt Automatique sur FAIL)

Tous les contrôles `V1`-`V8` sont automatisés dans `performance-audit/scripts-monitoring/verify-preprod-isolation.sh` (qui termine avec **`exit 1`** dès qu'au moins 1 contrôle échoue, bloquant automatiquement le passage aux Étapes 4 et 5) :

| ID | Contrôle | Commande exacte exécutable | Résultat attendu précis | Critère PASS / FAIL |
|---|---|---|---|---|
| **V1** | Isolation hôte, UFW egress, systemd & env | `sudo bash .../verify-preprod-isolation.sh --pre-start` (section `V1`) | Hostname ≠ `vps-8fcd4844`, IP ≠ `51.161.161.181`, UFW `deny (incoming), deny (outgoing)` + `51.161.161.181 DENY OUT`, systemd charge `/etc/scodi/scodi-preprod.env`, `SCODI_ENV=preprod`, `NODE_ENV=production`, `DATABASE_URL` → `@127.0.0.1:5432/scodi_preprod`, secrets >= 32 chars, `SEED_REFOREST_ADMIN=false`. | `PASS` si 100 % conformes ; `FAIL` + `exit 1` si 1 écart. |
| **V2** | Restauration, anonymisation & 0 dump brut | `verify-preprod-isolation.sh --pre-start` (section `V2`) | Base `scodi_prod` absente, `0` fichier `*.dump` résiduel dans `/var/backups/scodi-preprod-import`, `0` fichier dans `/var/lib/scodi/uploads`, `push_subscriptions=0`, `active_sessions=0`, `session=0`, `message_attachment_blobs=0`, `api_partner_keys=0`, `0` email hors `@preprod.invalid`, `0` BYTEA dans `hunter_attachments`. | `PASS` si tous `= 0` ; `FAIL` + `exit 1` sinon. |
| **V3** | Volumétrie synthétique & intégrité FK | `verify-preprod-isolation.sh --pre-start` (section `V3`) | `users=2000`, `hunters=2000`, `permits=3000`, `receipt_registry=3000`, `messages=20000`, `alerts=5000`, `notifications=50000` ; `0` orphelin sur `permits`, `messages`, `alerts`, `notifications`. | `PASS` si volumes exacts et `0` orphelin ; `FAIL` + `exit 1` sinon. |
| **V4** | Absence absolue d'envoi externe | `verify-preprod-isolation.sh --pre-start` (section `V4`) | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL`, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` tous vides ; `serviceAccountKey.json` absent (combiné au `UFW deny outgoing` vérifié en `V1`). | `PASS` si tous vides/absents ; `FAIL` + `exit 1` sinon. |
| **V5** | `bcrypt` natif Ubuntu 24.04 | `verify-preprod-isolation.sh --pre-start` (section `V5`) | `getPasswordHashProviderName()` retourne exactement `bcrypt-native`. | `PASS` si `bcrypt-native` ; `FAIL` + `exit 1` si fallback ou erreur. |
| **V6** | Endpoints, permissions, pagination > 200 & Socket.IO | `verify-preprod-isolation.sh --post-start --preprod-url https://<PREPROD> --password-file /dev/shm/preprod_pw.txt` (section `V6`) | `/api/health` & `/api/v1/health` = `200` ; anonymes sur `/api/permits` & `/api/alerts/received/1` = `401` ; login `synth_user_0011` = `200` + JWT ; `/api/v1/alerts/received/<id>` sans `?limit=` retourne **`300` (> 200)** ; avec `?limit=100` retourne `X-Pagination-Has-More: true` ; `synth_user_0601` (`CHASSE`) sur `ALERTE` = `403` ; handshake Socket.IO anonyme retourne paquet `44*` (`CONNECT_ERROR`). | `PASS` si 7/7 assertions réussies ; `FAIL` + `exit 1` sinon. |
| **V7** | Compression Nginx (> 1 Ko) & FD limits | `verify-preprod-isolation.sh --post-start` (section `V7`, via `--resolve <HOST>:443:127.0.0.1`) | `Max open files` soft des workers Nginx `>= 65535` ; `Content-Encoding: gzip` sur `/api/v1/eco-zones` (> 100 Ko, dépasse `gzip_min_length 1024`) ; en-tête `X-Robots-Tag` contient `noindex`. | `PASS` si 3/3 conformes ; `FAIL` + `exit 1` sinon. |
| **V8** | Logs (0 fuite / notifs OFF) & snapshot | `verify-preprod-isolation.sh --post-start` (section `V8`) | `journalctl -u scodi-api` confirme `Web Push non configuré` + `Firebase Admin non configuré` ; `0` URI PG avec mot de passe ni hash `$2a$/$2b$` dans les logs ; `pg_restore --list baseline-seeded.dump` retourne `0`. | `PASS` si 3/3 conformes ; `FAIL` + `exit 1` sinon. |
