# SCODI — Runbook d'infrastructure VPS (Indépendant du fournisseur)

> **Statut :** Lot 6D4 — Préparation documentaire et artefacts de déploiement.  
> **Important :** Ce document ne présume aucun fournisseur VPS déjà sélectionné (OVH, Scaleway, Hetzner, etc.). Aucune opération sur serveur distant, aucune coupure de Render (`malicounda-api.onrender.com`) ou Cloudflare Pages (`eforets.pages.dev`) et aucune modification DNS ne doivent être réalisées sans autorisation explicite (Lot 6D5+).

---

## 1. Architecture cible sur VPS unique (mono-origine HTTPS)

L'architecture cible vise à servir la **PWA**, l'**API REST**, **Socket.IO** et les mises à jour **OTA Capacitor** sur une seule origine HTTPS (`https://<DOMAINE_SCODI>`), tout en gardant les données et uploads persistants hors des répertoires de release :

```text
Internet (HTTPS 443 / HTTP 80->443)
   │
   ▼
[Nginx Reverse Proxy + TLS Let's Encrypt]
   ├── /            ──► /opt/scodi/current/client/dist (PWA statique)
   ├── /ota/        ──► /opt/scodi/current/client/dist/ota/  (manifest.json no-store, bundles immutable)
   ├── /api/        ──► http://127.0.0.1:3000         (API Express)
   └── /socket.io/  ──► http://127.0.0.1:3000         (WebSocket / Polling)
                            │
                            ├── Fichiers persistants : /var/lib/scodi/uploads
                            └── PostgreSQL + PostGIS : 127.0.0.1:5432 (base scodi_prod)
```

---

## 2. Prérequis système et arborescence VPS

### 2.1 Système d'exploitation, horloge et paquets de base

- OS recommandé : **Ubuntu 24.04 LTS** (ou Ubuntu 22.04 LTS) à jour.
- Synchronisation horaire critique pour JWT, cookies, verrouillage optimiste et clés d'idempotence (`chrony`) :

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y curl git ca-certificates gnupg lsb-release \
  chrony ufw fail2ban nginx certbot python3-certbot-nginx logrotate
sudo systemctl enable --now chrony
chronyc tracking
```

### 2.2 Installation de Node.js 22 LTS

Conformément au **Lot 6D2**, la version cible est **Node.js 22 LTS** (vérifiée en local sur `22.23.5` / `npm 10.9.9`) :

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # doit afficher v22.x
npm -v    # doit afficher 10.x
```

### 2.3 Installation de PostgreSQL et PostGIS

Installer PostgreSQL (16+ selon la distribution) et le paquet PostGIS correspondant :

```bash
sudo apt-get install -y postgresql postgresql-contrib postgis
sudo systemctl enable --now postgresql
```

Configuration minimale de durcissement PostgreSQL :
- Écoute uniquement locale (`listen_addresses = 'localhost'` dans `postgresql.conf`).
- Authentification par mot de passe `scram-sha-256` dans `pg_hba.conf` pour les connexions TCP locales (`127.0.0.1/32`).
- Le rôle applicatif `scodi_app` doit être **non-superuser** (`NOSUPERUSER NOCREATEDB NOCREATEROLE`), conformément à `deploy/sql/00_extensions_superuser.sql`.

### 2.4 Utilisateur système dédié et arborescence

Créer un compte système applicatif non-privilégié `scodi` (sans accès `sudo`) :

```bash
sudo adduser --system --group --home /opt/scodi --shell /usr/sbin/nologin scodi
```

Créer les répertoires système et appliquer des permissions strictes :

| Chemin | Propriétaire | Permissions | Rôle |
| --- | --- | --- | --- |
| `/opt/scodi/releases` | `scodi:scodi` | `0750` | Releases horodatées (conservation N et N-1) |
| `/opt/scodi/current` | symlink `scodi:scodi` | — | Pointeur atomique vers la release active |
| `/var/lib/scodi/uploads` | `scodi:scodi` | `0750` | Stockage persistant des pièces jointes et uploads (`STORAGE_PATH`) |
| `/var/backups/scodi` | `postgres:scodi` (ou `root:scodi`) | `0750` | Sauvegardes PostgreSQL, uploads et copies masquées de config |
| `/etc/scodi` | `root:scodi` | `0750` | Répertoire de configuration système |
| `/etc/scodi/scodi.env` | `root:scodi` | `0640` (ou `0600` si lu par root/wrap) | Secrets et variables runtime chargés par `systemd` |

> **Note sur `/etc/scodi/scodi.env` :** Dans `deploy/systemd/scodi-api.service`, le service s'exécute sous `User=scodi` et charge `EnvironmentFile=/etc/scodi/scodi.env`. Si `systemd` lit l'`EnvironmentFile` en tant que root avant le drop de privilèges, `0600` (`root:root`) fonctionne sur systemd récent ; pour plus de compatibilité tout en empêchant l'accès aux autres comptes, `chown root:scodi /etc/scodi/scodi.env && chmod 0640 /etc/scodi/scodi.env` garantit l'isolation stricte.

---

## 3. Durcissement SSH, pare-feu UFW et Fail2ban

### 3.1 Procédure SSH sécurisée (anti-verrouillage)

1. Ajouter la clé publique SSH d'administration dans `~/.ssh/authorized_keys` du compte d'administration (jamais `scodi`).
2. **Avant** de désactiver l'authentification par mot de passe, ouvrir une **deuxième session SSH** utilisant uniquement la clé privée pour valider l'accès.
3. Vérifier la disponibilité de la console de secours (KVM / VNC) du fournisseur VPS.
4. Dans `/etc/ssh/sshd_config` (ou `/etc/ssh/sshd_config.d/99-hardening.conf`) :
   - `PermitRootLogin no`
   - `PasswordAuthentication no`
   - `PubkeyAuthentication yes`
   - `KbdInteractiveAuthentication no`
   - `MaxAuthTries 3`
5. Tester la syntaxe et recharger sans couper la session active :

```bash
sudo sshd -t && sudo systemctl reload ssh
```

### 3.2 Pare-feu UFW

N'exposer **que** `22/tcp` (SSH), `80/tcp` (HTTP pour redirection + ACME) et `443/tcp` (HTTPS). Les ports `3000` (API Node.js) et `5432` (PostgreSQL) doivent rester **strictement fermés** vers l'extérieur :

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
sudo ufw status verbose
```

### 3.3 Protection anti-bruteforce Fail2ban

Activer au minimum la prison `sshd` dans `/etc/fail2ban/jail.local` :

```ini
[sshd]
enabled = true
port    = ssh
maxretry = 5
findtime = 10m
bantime  = 1h
```

```bash
sudo systemctl enable --now fail2ban
sudo fail2ban-client status sshd
```

---

## 4. Reverse proxy Nginx, TLS Let's Encrypt et service systemd

### 4.1 Template Nginx

Le modèle prêt à adapter est fourni dans `deploy/nginx/scodi.conf.example`.  
Points clés couverts par ce modèle :
- Placeholder unique `<DOMAINE_SCODI>` à remplacer par le domaine final lors du Lot 6D5.
- `server_tokens off`, TLS 1.2 / 1.3, redirection HTTP 80 -> HTTPS 443.
- `client_max_body_size 50M` pour les pièces jointes et fichiers métier.
- Règles de cache `/ota/` (`manifest.json` en `no-store`, `/ota/bundles/` en `immutable`).
- Proxying `/api/` et `/socket.io/` vers `http://127.0.0.1:3000` avec en-têtes `X-Forwarded-Proto`, `X-Forwarded-For`, `X-Real-IP` et support WebSocket (`Upgrade` / `Connection`).
- Note `trust proxy` : `server/index.ts` configure déjà `app.set('trust proxy', 1)` pour interpréter correctement `X-Forwarded-*` derrière Nginx.

Activation future (Lot 6D5 uniquement) :
1. Copier `deploy/nginx/scodi.conf.example` vers `/etc/nginx/sites-available/scodi.conf`.
2. Remplacer `<DOMAINE_SCODI>`.
3. Activer le site, tester `sudo nginx -t`, obtenir le certificat via `sudo certbot --nginx -d <DOMAINE_SCODI>` et vérifier le renouvellement automatique (`certbot.timer`).

### 4.2 Unité systemd `scodi-api.service`

Le modèle est fourni dans `deploy/systemd/scodi-api.service` :
- `User=scodi`, `Group=scodi`
- `WorkingDirectory=/opt/scodi/current`
- `EnvironmentFile=/etc/scodi/scodi.env`
- `ExecStart=/usr/bin/node /opt/scodi/current/dist/server/index.js`
- Durcissement : `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, `ProtectHome=true`, `ReadWritePaths=/var/lib/scodi/uploads /opt/scodi/current/logs`
- Logs vers `journald` (`StandardOutput=journal`, `StandardError=journal`)

---

## 5. Matrice des variables d'environnement (`.env.example`)

Séparation stricte entre les variables **runtime serveur** (jamais exposées au client) et les variables **build-time client / Capacitor** (intégrées en clair dans les bundles JS/HTML/APK/IPA) :

| Variable | Phase | Rôle et valeur cible | Sensibilité |
| --- | --- | --- | --- |
| `NODE_ENV` | Runtime serveur | `production` | Publique |
| `HOST` | Runtime serveur | `127.0.0.1` (derrière Nginx local) | Publique |
| `PORT` | Runtime serveur | `3000` | Publique |
| `DATABASE_URL` | Runtime serveur | `postgresql://scodi_app:<PASSWORD>@127.0.0.1:5432/scodi_prod` (obligatoire en prod) | **SECRET** |
| `STORAGE_PATH` | Runtime serveur | `/var/lib/scodi/uploads` (hors répertoire release) | Interne |
| `JWT_SECRET` | Runtime serveur | Chaîne aléatoire >= 64 octets | **SECRET** |
| `SESSION_SECRET` | Runtime serveur | Chaîne aléatoire >= 64 octets | **SECRET** |
| `SESSION_COOKIE_SAMESITE` | Runtime serveur | `lax` (mono-origine) ; `none` uniquement si cross-site requis | Interne |
| `ALLOW_INSECURE_COOKIES` | Runtime serveur | `false` (obligatoire en HTTPS) | Interne |
| `FRONTEND_URL` | Runtime serveur | `https://<DOMAINE_SCODI>` | Publique |
| `CORS_ORIGIN` | Runtime serveur | `https://<DOMAINE_SCODI>` (ou liste explicite séparée par virgules) | Publique |
| `VITE_API_BASE_URL` | Build client / APK / IPA | `/api` pour PWA mono-origine ; `https://<DOMAINE_SCODI>/api` pour APK/IPA | **Inclu en clair dans le bundle** |
| `VITE_OTA_BASE_URL` | Build client / APK / IPA | `https://<DOMAINE_SCODI>/ota` | **Inclu en clair dans le bundle** |
| `OTA_BASE_URL` | Build / script OTA | `https://<DOMAINE_SCODI>/ota` | Publique |
| `CAPACITOR_ALLOW_NAVIGATION` | Build Capacitor | `<DOMAINE_SCODI>` | Publique |

> **Avertissement critique :** Ne jamais placer `JWT_SECRET`, `SESSION_SECRET`, `DATABASE_URL` ou tout autre secret dans une variable préfixée par `VITE_`. Vite embarque toutes les variables `VITE_*` en clair dans les fichiers compilés servis au navigateur et dans les packages APK/IPA.

---

## 6. Prérequis avant mise en production (Lot 6D5)

1. Validation complète du schéma et des sauvegardes sur une base PostgreSQL + PostGIS de test (voir `docs/POSTGRESQL_MIGRATIONS_RUNBOOK.md`).
2. Création sécurisée du premier SuperAdmin via `scripts/bootstrap-superadmin.ts` (voir `docs/ACCOUNTS_BACKUP_ROLLBACK_RUNBOOK.md`).
3. Exécution complète de la matrice de validation sécurité, PWA et Capacitor (voir `docs/VALIDATION_SECURITE_ET_MOBILE.md`).
4. Conserver Render et Cloudflare Pages actifs pendant toute la phase de transition mobile.
