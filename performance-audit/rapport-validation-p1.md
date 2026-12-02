# Rapport de Contrôles Pré-P1 & Préparation Validation Performance — SYSCoDi (Mission P1)

- **Date :** 2026-12-01
- **Branche Git :** `syscodi-seo-mobile-step7` (dernier commit de base `d0b113d`, modifications P0 + durcissements pré-P1 non fusionnées dans `main`)
- **Production protégée :** `https://syscodi.org` (VPS OVHcloud `51.161.161.181`) — **aucune modification, aucun déploiement, aucun redémarrage, aucun test actif effectué sur la production**
- **Statut global :**
  - **Contrôles obligatoires pré-P1 (1 à 6) :** 5/6 **VALIDÉS LOCALEMENT AVEC PREUVES**, 1/6 **VALIDÉ LOCALEMENT — EXÉCUTION BINAIRE UBUNTU À CONFIRMER EN PRÉPRODUCTION** (`bcrypt` natif glibc)
  - **Mission P1 Étapes 1 à 3 (Audit, collecte passive, design préproduction) :** **PRÊTES POUR VALIDATION**
  - **Mission P1 Étapes 4 et 5 (`EXPLAIN` PostgreSQL/PostGIS & tests k6 10→300 VUs) :** **NON EXÉCUTÉES (EN ATTENTE D'AUTORISATION DE PROVISIONNEMENT PRÉPRODUCTION)**

---

## 1. Synthèse des 6 Contrôles Obligatoires avant Validation P1

| # | Contrôle obligatoire | Statut | Preuve code & tests | Risque résiduel |
|---|---|---|---|---|
| **C1** | Pagination des alertes (> 200 résultats, Web + Mobile) | **VALIDÉ** | `server/controllers/alerts.controller.ts` + `server/lib/pagination.ts` + `p1Prechecks.test.ts` (`C1`) | Sans `?limit=`, un compte avec plusieurs milliers d'alertes charge tout le jeu tant que le client n'adopte pas la pagination progressive (`?limit=&offset=` + `X-Pagination-Has-More`). |
| **C2** | Sessions PostgreSQL (renouvellement, throttling `touch()`, purge, logout immédiat) | **VALIDÉ** | `server/utils/sessionStore.ts` + `server/controllers/auth.controller.ts` + `p1Prechecks.test.ts` (`C2`, `C2b`, `C6`) | Comportement sous forte concurrence PostgreSQL (`UPDATE session` + `heartbeat`) à mesurer en préproduction (Étape 5). |
| **C3** | `bcrypt` natif (Ubuntu + hashes `$2a$`/`$2b$`) + fallback `bcryptjs` | **VALIDÉ LOCALEMENT (Ubuntu à confirmer en préprod)** | `server/lib/passwordHash.ts` + `node_modules/bcrypt/prebuilds/linux-x64/bcrypt.glibc.node` + `p1Prechecks.test.ts` (`C3`) | L'exécution réelle du binaire `bcrypt.glibc.node` sur le noyau/glibc du VPS Ubuntu cible n'a pas pu être testée depuis le poste Windows local ; `server/package.json` ne déclare pas directement `bcrypt` (résolu par hoisting workspace racine via `npm ci`). |
| **C4** | Sécurité Socket.IO (JWT/session, anti-IDOR, plafond, révocation logout) | **VALIDÉ** | `server/lib/socketAuth.ts` + `server/index.ts` + `server/controllers/auth.controller.ts` + `client/src/hooks/use-notifications.ts` + `p1Prechecks.test.ts` (`C4`, `C6`) | Les anciens clients sans JWT **ni** cookie `connect.sid` valide seront désormais rejetés (comportement voulu). En cas de multi-instances Node.js ultérieur (> 1 process), un adaptateur `@socket.io/redis-adapter` sera requis. |
| **C5** | Tests Jest `open-handles` & sortie propre | **VALIDÉ** | `jest.config.cjs` + `npm test` (`13,35 s`, 0 warning) + `jest --detectOpenHandles` (`35,55 s`, 11/11 suites, 76/76 tests, 0 handle ouvert) | `isolatedModules: true` dans `ts-jest` délègue la vérification complète des types à `npm run build:server` (`tsc`) qui doit rester obligatoire en CI. |
| **C6** | Non-régression (`EF Alerte`, `SN Chasse`, `/api` & `/api/v1`, permissions, sessions) | **VALIDÉ (tests unitaires/intégration + builds TS)** | `npm test` (76/76 PASS), `npm run build:server` (0 erreur), `cd client && npx tsc --noEmit` (0 erreur) | Tests end-to-end sur appareils Android réels (`EF Alerte` / `SN Chasse`) contre l'environnement de préproduction restent à exécuter avant toute mise en production. |

---

## 2. Détail et Preuves des 6 Contrôles Obligatoires

### Contrôle 1 — Pagination des alertes au-delà de 200 résultats (Web & Mobile)

- **Problème confirmé lors de l'audit post-P0 :**
  - Les appelants front-end et mobiles inspectés (`client/src/pages/Messagerie/AlertsPage.tsx:946,1031`, `client/src/components/pilotage/PilotageAlertsPanel.tsx:158`, `client/src/pages/AgentDefaultPage.tsx:63`, `client/src/pages/SupervisorPage.tsx:767`) appellent `/api/alerts/received/:userId` et `/api/alerts/sent/:userId` **sans** paramètres `?limit=` ou `?offset=`.
  - La limite par défaut `defaultLimit: 200` posée en P0 dans `alerts.controller.ts` aurait donc silencieusement tronqué les alertes au-delà de la 200e sur le Web et sur les APK `EF Alerte` / `SN Chasse` déjà installés.
- **Correction appliquée :**
  - `server/lib/pagination.ts` (lignes 76–89) : ajout de l'en-tête `X-Pagination-Has-More: true|false` dans `setPaginationHeaders(...)`.
  - `server/controllers/alerts.controller.ts` (lignes 1323–1352 et 1526–1579) : passage à `defaultLimit: null, maxLimit: 500` sur `getReceivedAlerts` et `getSentAlerts` ; lorsqu'un client demande `?limit=&offset=` ou `?page=`, la requête SQL utilise `LIMIT (limit + 1) OFFSET offset` afin de renseigner `X-Pagination-Has-More` sans requête `COUNT(*)` supplémentaire.
- **Preuve par test (`server/__tests__/p1Prechecks.test.ts` — test `C1`) :**
  - Jeu simulé de **250 alertes reçues et 250 alertes envoyées** :
    - `GET /api/alerts/received/42` et `GET /api/v1/alerts/received/42` sans `?limit=` → retournent les **250 alertes** (alerte #250 bien présente).
    - `GET /api/v1/alerts/received/42?limit=100&offset=0` → 100 résultats + `X-Pagination-Limit: 100`, `X-Pagination-Offset: 0`, `X-Pagination-Count: 100`, `X-Pagination-Has-More: true`.
    - `GET /api/v1/alerts/received/42?limit=100&offset=200` → 50 résultats (`id` 201 à 250) + `X-Pagination-Has-More: false`.
    - Même comportement validé sur `GET /api/alerts/sent/42` et `GET /api/v1/alerts/sent/42?limit=100&offset=200`.

### Contrôle 2 — Sessions PostgreSQL (renouvellement, throttling `touch()`, purge, logout)

- **Problème confirmé lors de l'audit post-P0 :**
  - Vérification dans `node_modules/express-session/index.js` (lignes 479–488, `shouldSetCookie`) : avec `rolling: false`, `express-session` appelle bien `store.touch()` côté base PostgreSQL, mais **ne renvoie pas** d'en-tête `Set-Cookie` tant que `req.session` n'est pas modifié. Un navigateur actif pendant toute la durée `SESSION_MAX_AGE_MS` risquait donc de voir expirer son cookie local si aucune écriture de session n'intervenait.
  - De plus, un throttle fixe de `5 min` dans `CustomPGStore.touch()` aurait été dangereux si un environnement configurait une durée de session courte (`SESSION_MAX_AGE_MS <= 5 min`).
- **Corrections appliquées :**
  - `server/utils/sessionStore.ts` (lignes 131–159) : throttling **adaptatif** dans `CustomPGStore.touch()` : `effectiveThrottleMs = Math.min(this.touchThrottleMs, Math.floor(originalMaxAge / 4))`. Pour une session longue (30 jours), le throttle reste à 5 min ; pour une session courte (ex. 4 s ou 2 min), le renouvellement SQL intervient au plus tard au quart de la durée de vie.
  - `server/controllers/auth.controller.ts` (lignes 647–669, `heartbeat`) : rafraîchissement garanti de `(req.session as any).lastHeartbeatAt = now` et appel à `req.session.touch()` dès que `now - lastRefreshAt >= min(5 min, max(1s, floor(maxAge / 4)))`, ce qui force `express-session` à émettre un nouveau `Set-Cookie` **et** à prolonger `session.expire` en base pour toute session active, sans alourdir les requêtes API ordinaires.
  - `destroy()` supprime immédiatement la ligne SQL (`DELETE FROM session WHERE sid = $1`) et purge l'entrée throttle ; `pruneExpired()` supprime `WHERE expire <= CURRENT_TIMESTAMP`.
- **Preuves par tests (`server/__tests__/p1Prechecks.test.ts` — tests `C2`, `C2b`, `C6` + `p0Performance.test.ts` test `5`) :**
  - Session longue : 20 appels `touch()` rapprochés → **1 seul `UPDATE session`**.
  - Session courte (`originalMaxAge = 4 000 ms`, `touchThrottleMs = 300 000 ms`) : `touch()` à `t=0` → `UPDATE #1`, à `t=500ms` → throttlé, à `t=1100ms` (`>= 4000/4`) → `UPDATE #2` émis (zéro expiration prématurée).
  - `heartbeat` : rafraîchit `lastHeartbeatAt` + appelle `req.session.touch()` au 1er ping, ignore le ping à +60s, renouvelle à +5 min.
  - `destroy()` + `pruneExpired()` + `logout` : suppression immédiate vérifiée.

### Contrôle 3 — `bcrypt` natif (Ubuntu + hashes existants) et fallback `bcryptjs`

- **Vérification des binaires précompilés (`node_modules/bcrypt/prebuilds/`) :**
  - `bcrypt@6.0.0` (déclaré dans `package.json:91`) embarque des précompilations N-API officielles dans `node_modules/bcrypt/prebuilds/linux-x64/` :
    - `bcrypt.glibc.node` (84 904 octets — compatible Ubuntu 22.04 / 24.04 LTS x86_64 sans compilation C++ `node-gyp`)
    - `bcrypt.musl.node` (96 424 octets — Alpine Linux)
    - Ainsi que `linux-arm64`, `win32-x64`, `darwin-*`.
  - **Point d'attention déploiement :** `deploy/scripts/deploy-release.sh:75` exécute `npm ci` à la racine du workspace (qui installe `bcrypt@6.0.0` dans `node_modules/` racine, accessible par résolution Node.js depuis `dist/server/`). En revanche, `server/package.json` ne déclare pas directement `bcrypt` ; il convient de vérifier son chargement sur le VPS de préproduction Ubuntu avant validation finale (`node -e "import('./dist/server/lib/passwordHash.js').then(m => m.getPasswordHashProviderName().then(console.log))"`).
- **Correction de testabilité & preuve (`server/lib/passwordHash.ts` + `p1Prechecks.test.ts` test `C3`) :**
  - Ajout de `__setNativeBcryptLoaderForTest(...)` permettant de simuler une erreur `ERR_DLOPEN_FAILED` du binaire natif.
  - Testé avec succès :
    1. Mode natif (`bcrypt-native` actif sur l'hôte de test) : compatibilité croisée validée avec hashes `$2a$`/`$2b$` produits par `bcryptjs` et par `bcrypt`.
    2. Mode fallback forcé (`bcryptjs-fallback`) : vérification positive/négative réussie sur un hash produit par `bcrypt` natif **et** sur un hash existant `bcryptjs`, et génération d'un nouveau hash lisible par les deux moteurs.
- **Honnêteté technique :** Le chargement effectif de `bcrypt.glibc.node` sur Ubuntu LTS x86_64 **n'a pas pu être exécuté localement** (machine Windows) et reste explicitement classé **à confirmer dès le premier démarrage en préproduction Ubuntu**.

### Contrôle 4 — Audit et durcissement sécurité Socket.IO

- **Vulnérabilité confirmée lors de l'audit (`server/index.ts:503-543` avant correction) :**
  - **IDOR / détournement de notifications temps réel (critique) :** aucun middleware d'authentification n'était attaché à Socket.IO (`io.use(...)`). N'importe quel client anonyme pouvait ouvrir une connexion WebSocket sur `/socket.io/` et émettre `socket.emit('authenticate', <userId_victime>)` pour recevoir les notifications temps réel d'un autre utilisateur (ex. SuperAdmin ou agent IREF).
  - **Absence de borne mémoire :** `userSockets.get(userId)` n'avait aucun plafond de connexions simultanées par utilisateur.
  - **Absence de révocation sur déconnexion :** `logout` détruisait la session HTTP mais laissait ouvertes les connexions Socket.IO associées à cette session.
- **Corrections implémentées (sans affaiblir la sécurité ni casser Web ou APK) :**
  - Création de `server/lib/socketAuth.ts` et intégration dans `server/index.ts` (lignes 36–40, 208–210, 508–519) :
    - `onlyForSessionHandshake(sessionMiddleware)` : exécute le middleware de session Express sur `io.engine.use(...)` **uniquement** au handshake initial (`req._query?.sid === undefined`) **et** lorsqu'un cookie `connect.sid=` est présent (**0 requête SQL** sur les paquets polling et **0 requête SQL** pour les clients mobiles JWT `EF Alerte` / `SN Chasse`).
    - `createSocketAuthMiddleware()` : exige soit un JWT signé valide (`auth.token`, `Authorization: Bearer`, ou `query.token`), soit une session Express authentifiée (`req.session.user.id`). Rejette tout handshake anonyme ou JWT invalide sans session valide avant l'événement `connection`.
    - `bindSocketHandlers(io, userSockets)` : enregistre automatiquement le socket sous l'`userId` vérifié au handshake, plafonne à `10` sockets max par utilisateur (`DEFAULT_MAX_SOCKETS_PER_USER`, éviction du plus ancien), conserve la compatibilité ascendante avec `socket.emit('authenticate', uid)` tout en **bloquant toute usurpation** (`uid !== authenticatedUserId` → événement `auth_error` avec code `SOCKET_USER_MISMATCH`, aucune insertion dans `userSockets`), et nettoie `userSockets` sur `disconnect`.
    - `disconnectSessionSockets(...)` appelé depuis `server/controllers/auth.controller.ts` (`logout`, lignes 633–644) : déconnecte immédiatement les sockets liés à la `sessionID` révoquée sans couper les autres appareils du même utilisateur.
  - `client/src/hooks/use-notifications.ts` (ligne 238) : ajout de `withCredentials: true` pour fiabiliser la transmission du cookie de session sur navigateur.
- **Preuve par tests (`server/__tests__/p1Prechecks.test.ts` — tests `C4` et `C6`) :**
  - Rejet des anonymes et des JWT forgés ; acceptation des JWT valides et sessions Express ; `onlyForSessionHandshake` vérifié (0 appel sur polling et sur client mobile JWT) ; blocage d'une tentative d'usurpation `authenticate(1)` par user `42` ; éviction au-delà du plafond ; nettoyage sur `disconnect` et révocation ciblée sur `logout`.

### Contrôle 5 — Tests Jest `open-handles` & terminaison propre

- **Problème reproduit et cause racine identifiée :**
  - Lors de l'exécution de `npm test` (sans `maxWorkers`), Jest lançait 10 workers `ts-jest` en parallèle sans `isolatedModules: true`, déclenchant >30 avertissements `TS151002`, une durée de **95,76 s**, et l'avertissement :
    `A worker process has failed to exit gracefully and has been force exited.`
  - L'audit avec `jest --detectOpenHandles` sur l'ensemble des 10 suites initiales (puis 11 suites) a démontré **0 handle ouvert** (les timers de `apiTelemetry.middleware.ts`, `sessionStore.ts` et `idempotency.middleware.ts` sont tous désactivés en `NODE_ENV=test` ou `.unref()` + `clearInterval` en teardown). La cause racine de l'avertissement était le dépassement du délai de `500 ms` (`FORCE_EXIT_DELAY`) de fermeture des child workers `jest-worker` sous saturation CPU/mémoire Windows par `ts-jest`.
- **Correction appliquée (`jest.config.cjs`) :**
  - Activation de `isolatedModules: true` dans la configuration `ts-jest` (la vérification complète des types reste exécutée par `npm run build:server` / `tsc`) et limitation `maxWorkers: 2`.
- **Résultats mesurés avant / après :**
  - **Avant :** `95,76 s` | `10/10` suites (`70/70` tests) | 30+ warnings `TS151002` + **warning `failed to exit gracefully`**.
  - **Après (`npm test`) :** **`13,35 s`** (7,2× plus rapide) | **`11/11` suites (`76/76` tests PASS)** | **0 warning `TS151002`**, **0 warning `failed to exit gracefully`**.
  - **Après (`jest --detectOpenHandles`) :** **`35,55 s`** | **`11/11` suites (`76/76` tests PASS)** | **0 open handle détecté**.

### Contrôle 6 — Non-régression (`EF Alerte`, `SN Chasse`, `/api`, `/api/v1`, permissions, sessions)

- **Vérifications exécutées et mesurées :**
  - Suite complète Jest (`npm test`) : **11/11 suites PASS, 76/76 tests PASS** incluant :
    - `apiV1.compat.test.ts` (parité `/api` et `/api/v1`, contrats mobiles)
    - `security.multiDomain.test.ts` (isolation `CHASSE` / `REBOISEMENT` / `ALERTE`, anti-falsification `X-Domain`, 401 anonyme, anti-path-traversal, secrets obligatoires en prod)
    - `idempotency.test.ts` (17 tests — rejeu offline mobile, baux & fencing tokens)
    - `optimisticLock.test.ts` (10 tests — conflits 409 chasseurs, permis, reboisement, messages)
    - `apiCenter.test.ts` (5 tests — superadmin uniquement, 0 fuite de secret)
    - `apiTelemetry.test.ts` (8 tests — non-blocage, anonymisation)
    - `productionConfig.test.ts` (4 tests — CORS Capacitor/OVH, cookies, 0 URL Render/Cloudflare)
    - `openapi.spec.test.ts`, `mailer.test.ts`, `p0Performance.test.ts` (8 tests), `p1Prechecks.test.ts` (6 tests).
  - Compilation backend TypeScript (`npm run build:server`) : **exit code 0, 0 erreur**.
  - Vérification TypeScript frontend/mobile (`cd client && npx tsc --noEmit`) : **exit code 0, 0 erreur**.
  - Aucun APK publié ni fichier OTA de production modifié.

---

## 3. Mission P1 — Étape 1 : Audit préalable

- **Rapport P0 examiné :** `performance-audit/rapport-corrections-p0.md` cohérent avec le code sur `syscodi-seo-mobile-step7` ; les deux réserves identifiées après relecture (pagination par défaut 200 sur alertes et renouvellement cookie avec `rolling: false`) ont été corrigées dans les Contrôles 1 et 2 ci-dessus.
- **État Git :** branche `syscodi-seo-mobile-step7`, base `d0b113d`, working tree contenant les évolutions de branche + corrections P0 + durcissements pré-P1 + scripts d'audit. Aucune fusion dans `main`.
- **Scripts monitoring & k6 vérifiés et complétés :**
  - `performance-audit/scripts-monitoring/audit-vps-passif.sh` : complété avec `systemctl cat scodi-api` (filtré anti-secrets) et `systemctl show scodi-api` (limites CPU/RAM/FD/Tasks).
  - `performance-audit/scripts-monitoring/audit-postgres-passif.sql` & `audit-nginx-passif.sh` : 100 % lecture seule, vérifiés.
  - `performance-audit/scripts-monitoring/anonymize-preprod.sql` : **nouveau script créé** avec garde-fou anti-production (`current_database() !~* '(preprod|staging|test)'`).
  - `performance-audit/scenarios-k6/lib/config.js` & `run-progressive-stages.sh` : **palier `300 VUs` ajouté** (Étapes `1..5` = `10 → 50 → 100 → 200 → 300 VUs` par défaut, puis `6..8` = `500 → 1 000 → 2 000 VUs`).
  - `performance-audit/scenarios-k6/scenario-f-socketio.js` : détection ajoutée des erreurs d'authentification Socket.IO (`44` / `auth_error`).
- **Inventaire des variables d'environnement requises (noms uniquement — aucune valeur secrète exposée) :**
  - **Critiques / Secrets (valeurs distinctes obligatoires en préproduction) :** `DATABASE_URL`, `SESSION_SECRET`, `JWT_SECRET` (fallback legacy `JWT_TOKEN`).
  - **Runtime & HTTP :** `NODE_ENV` (`production` en préprod pour refléter le comportement réel), `HOST`, `PORT`, `CORS_ORIGIN`, `FRONTEND_URL`, `SESSION_COOKIE_SAMESITE`, `SESSION_MAX_AGE_MS`, `ALLOW_INSECURE_COOKIES`, `DB_POOL_MAX`, `DISABLE_APP_COMPRESSION` / `ENABLE_APP_COMPRESSION`, `STORAGE_PATH`, `PROTECTED_ZONES_SRID`.
  - **Services externes à DÉSACTIVER impérativement en préproduction :**
    - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL` → **laisser vides** (désactive Web Push).
    - Fichier `serviceAccountKey.json` → **absent** en préproduction (désactive Firebase Admin / FCM).
    - `SMTP_USER`, `SMTP_PASS`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_FROM_NAME`, `SUPPORT_EMAIL_TO` → **laisser `SMTP_USER`/`SMTP_PASS` vides** (désactive l'envoi d'emails réels ; `resolveSmtpConfig()` retourne `null`).
    - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` → **laisser vides** (aucune connexion au stockage tiers de production).
    - `REDIS_URL` → vide tant que Redis n'est pas déployé ; `SEED_REFOREST_ADMIN` → `false`.

---

## 4. Mission P1 — Étape 2 : Commandes de collecte passive en production (100 % lecture seule)

> **Règles respectées :** strictement lecture seule, aucun redémarrage, aucune modification PostgreSQL/Nginx/systemd/UFW, aucun port SSH supplémentaire, filtrage systématique des variables sensibles. À exécuter uniquement par un administrateur autorisé sur le VPS `51.161.161.181`.

### 4.1 Collecte serveur, Node.js, systemd et sauvegardes

```bash
# Depuis le VPS de production (lecture seule complète) :
sudo bash /chemin/vers/performance-audit/scripts-monitoring/audit-vps-passif.sh \
  > /tmp/syscodi-audit-vps-$(date -u +%Y%m%dT%H%M%SZ).txt
```

Ou en commandes unitaires lecture seule :
```bash
# CPU, RAM, charge, disque, réseau
nproc && lscpu | grep -E 'Model name|CPU\(s\)|Core|Thread'
uptime && free -h && df -hT && lsblk -d -o NAME,ROTA,SIZE,TYPE
ss -s && ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c | sort -rn

# Node.js & systemd scodi-api (sans jamais afficher /etc/scodi/scodi.env)
node -v && npm -v
ps -eo pid,ppid,user,%cpu,%mem,rss,vsz,etime,comm,args | grep -E '[n]ode'
systemctl status scodi-api --no-pager
systemctl cat scodi-api --no-pager | grep -v -iE 'SECRET|PASSWORD|TOKEN|KEY=|DATABASE_URL'
systemctl show scodi-api -p MainPID -p MemoryCurrent -p MemoryMax -p CPUQuotaPerSecUSec -p LimitNOFILE -p TasksCurrent -p TasksMax --no-pager
```

### 4.2 Collecte PostgreSQL 16 / PostGIS (lecture seule)

```bash
sudo -u postgres psql -d scodi -X -v ON_ERROR_STOP=1 \
  -f /chemin/vers/performance-audit/scripts-monitoring/audit-postgres-passif.sql \
  > /tmp/syscodi-audit-pg-$(date -u +%Y%m%dT%H%M%SZ).txt
```

### 4.3 Collecte Nginx (lecture seule)

```bash
sudo bash /chemin/vers/performance-audit/scripts-monitoring/audit-nginx-passif.sh \
  > /tmp/syscodi-audit-nginx-$(date -u +%Y%m%dT%H%M%SZ).txt
```

---

## 5. Mission P1 — Étape 3 : Architecture de Préproduction Isolée & Coûts Estimés

> **AUCUN ACHAT ET AUCUN PROVISIONNEMENT N'ONT ÉTÉ EFFECTUÉS.** Cette section constitue la proposition chiffrée à soumettre à validation avant création.

### 5.1 Isolation stricte vis-à-vis de la production

1. **Serveur dédié séparé** (nouveau VPS OVHcloud indépendant du `51.161.161.181`) — aucune ressource CPU, RAM, I/O disque ou socket partagée avec `syscodi.org`.
2. **Base PostgreSQL 16 + PostGIS indépendante** (`scodi_preprod`) restaurée depuis la dernière sauvegarde chiffrée/vérifiée (`SHA256SUMS`), puis immédiatement traitée par `performance-audit/scripts-monitoring/anonymize-preprod.sql` :
   - Suppression totale (`TRUNCATE`) de `push_subscriptions`, `active_sessions`, `session`, `idempotency_keys`, `api_telemetry_events`, `message_attachment_blobs`.
   - Anonymisation intégrale de `users`, `agents`, `hunters`, `hunting_guides`, `guardians`, `contrevenants` (y compris photos, pièces d'identité et colonnes biométriques), `messages`, `group_messages`, `alerts`, `notifications`, `history`.
   - Remplacement de tous les mots de passe par un hash bcrypt dédié aux tests de charge (zéro réutilisation de mot de passe de production).
3. **Secrets et clés entièrement distincts :** nouveaux `SESSION_SECRET`, `JWT_SECRET` et mot de passe PostgreSQL générés via `openssl rand -hex 32`.
4. **Accès réseau privé ou restreint :** sous-domaine dédié (ex. `preprod.syscodi.org` ou accès privé VPN / liste blanche IP + Basic Auth Nginx pour le navigateur) avec `X-Robots-Tag: noindex, nofollow`.
5. **Blocage absolu des sorties métier :**
   - Aucun fichier `serviceAccountKey.json` → **0 push FCM**.
   - Variables `VAPID_*` vides → **0 Web Push**.
   - Variables `SMTP_USER`/`SMTP_PASS` vides → **0 email sortant**.
   - Variables `SUPABASE_*` vides → **0 appel externe**.
   - Garde-fou natif dans les scripts k6 (`assertNonProductionTarget()` refuse `syscodi.org` et `51.161.161.181`).

### 5.2 Dimensionnement recommandé & estimation budgétaire (ordres de grandeur OVHcloud Public / VPS)

*Note : les tarifs ci-dessous sont des ordres de grandeur indicatifs HT basés sur la grille publique VPS OVHcloud (à confirmer dans l'espace client OVHcloud au moment de la commande, sans engagement ni achat effectué).*

| Option | Profil serveur (Ubuntu 24.04 LTS) | Usage recommandé | Coût mensuel estimé (HT) | Durée minimale pour P1 |
|---|---|---|---|---|
| **Option A (Recommandée P1 — représentative 100→300 VUs)** | **VPS 4 vCPU / 8 Go RAM / 80–160 Go NVMe** (équivalent gamme OVH VPS Comfort / VPS-2) + 1 petite instance générateur k6 séparée (2 vCPU / 4 Go RAM, facturée à l'heure pendant les tirs) | Représente fidèlement une cible 100–300 utilisateurs simultanés (PG 16 + PostGIS + Node.js + Nginx) tout en évitant que k6 ne consomme le CPU de la cible | **~12 à 25 € / mois** pour la préprod + **~2 à 5 €** ponctuels pour le générateur k6 (détruit après campagne) | 1 mois (ou destruction dès validation P1) |
| **Option B (Économique — validation fonctionnelle & 10→100 VUs)** | **VPS 2 vCPU / 4 Go RAM / 40–80 Go NVMe** (équivalent VPS Starter / Value) | Suffisant pour `EXPLAIN (ANALYZE, BUFFERS)`, validation `bcrypt` Ubuntu, et tirs k6 10→100 VUs ; risque de saturation CPU prématurée dès 200–300 VUs | **~5 à 10 € / mois** | 1 mois |
| **Option C (Préparation palier 500→2 000 VUs ultérieur)** | **2 nœuds séparés** : App Node.js (4 vCPU / 8 Go) + DB PostgreSQL/PostGIS dédiée (4 vCPU / 16 Go NVMe) + PgBouncer + Redis | Requis uniquement **après** validation du palier 300 VUs pour viser 500–2 000 utilisateurs simultanés réels | **~45 à 80 € / mois** | À n'envisager qu'en Phase P2 |

---

## 6. Mission P1 — Étapes 4 et 5 : Protocoles Prêts (NON EXÉCUTÉS)

### 6.1 Étape 4 — Vérifications PostgreSQL/PostGIS & 9 Index proposés (`BLOQUÉ — EN ATTENTE PRÉPRODUCTION`)

- **Statut :** Non exécuté (aucune instance PostgreSQL locale ni préproduction provisionnée).
- **Protocole prêt à exécuter dès ouverture de `scodi_preprod` :**
  1. Capturer l'état initial (`audit-postgres-passif.sql` + `pg_stat_statements` si activé).
  2. Exécuter `EXPLAIN (ANALYZE, BUFFERS)` **AVANT** création des index sur :
     - `user_domains` (`checkDomain`), `messages` (`sent` + `parent_message_id IN (...)`), `group_message_reads`, `notifications` (`received` paginé + `alert_id IN (...)`), `alerts` (`sent`), `history` (`create_hunter`), `agents` (`user_id`),
     - Requêtes géographiques PostGIS (`ST_Intersects` sur `departements`, `communes`, `arrondissements`, `protected_zones`, `zones`) et vérification de l'existence/usage des index GiST (`\di+ *geom*`).
  3. Appliquer un par un (ou par lot contrôlé) les 9 index `CREATE INDEX CONCURRENTLY` de `performance-audit/scripts-monitoring/proposed-indexes-p0.sql` (tous documentés avec utilité, coût écriture et procédure de rollback `DROP INDEX CONCURRENTLY IF EXISTS`).
  4. Ré-exécuter les mêmes `EXPLAIN (ANALYZE, BUFFERS)` **APRÈS** création et consigner les gains réels (temps d'exécution, buffers lus, passage Seq Scan → Index Scan) ainsi que la taille disque de chaque index (`pg_relation_size`).
  5. Vérifier le comportement du pool unique (`DB_POOL_MAX`, défaut `20` dans `server/db.ts`), les connexions `active`/`idle`/`waiting` et l'absence de verrous bloquants.

### 6.2 Étape 5 — Tests k6 progressifs `10 → 50 → 100 → 200 → 300 VUs` (`BLOQUÉ — EN ATTENTE PRÉPRODUCTION`)

- **Statut :** Non exécuté (aucune cible préproduction provisionnée, k6 non exécuté contre la production).
- **Scénarios prêts :**
  - `scenario-a-public.js` (vitrine, carte publique, health)
  - `scenario-b-auth.js` (login `bcrypt` natif + `/auth/me` + `heartbeat`)
  - `scenario-c-permits-hunters.js` (permis, chasseurs, pagination)
  - `scenario-d-alerts-messaging.js` (alertes reçues/envoyées, messagerie, polling réduit)
  - `scenario-e-mixed-realistic.js` (trafic réaliste combiné Web + `EF Alerte` + `SN Chasse`)
  - `scenario-f-socketio.js` (handshakes JWT Socket.IO + keep-alive ping/pong)
- **Paliers progressifs configurés (`performance-audit/scenarios-k6/lib/config.js`) :**
  - Palier 1 : **10 VUs** → Palier 2 : **50 VUs** → Palier 3 : **100 VUs** → Palier 4 : **200 VUs** → Palier 5 : **300 VUs** (récupération 60 s entre chaque palier via `run-progressive-stages.sh`).
- **Monitoring simultané côté cible :** `monitor-load-test.sh` (CPU, RAM, load, sockets TCP, connexions PostgreSQL, RSS Node.js) + `event-loop-probe.mjs` (Event Loop lag p50/p95/p99).
- **Critères d'arrêt automatique immédiat (toute violation stoppe la montée en charge) :**
  - Taux d'erreurs HTTP `>= 1 %` (`abortOnFail: true` dans k6) ou erreur `5xx` soutenue
  - Latence `p95 > 500 ms` ou `p99 > 1 200 ms` sur endpoints métier standards (hors login `bcrypt`)
  - CPU serveur `> 85 %` soutenu sur 60 s ou RAM disponible `< 15 %` / activation du swap
  - Event Loop lag `p95 > 100 ms`
  - Saturation du pool PostgreSQL (`waiting > 0` soutenu ou `active >= 90 %` de `DB_POOL_MAX`)
  - Erreurs de connexion/déconnexion anormales sur Socket.IO (`socketio_errors >= 10`)

---

## 7. Distinction Rigoureuse : Mesuré vs Hypothèses / Validé vs Non Validé

### 7.1 Résultats mesurés (reproductibles localement)
- **Suite de tests automatisés Jest (`npm test`) :** `11/11` suites PASS, `76/76` tests PASS en **`13,35 s`** (contre `95,76 s` avant correction de `jest.config.cjs`), **0 warning `failed to exit gracefully`**.
- **Détection de fuites (`jest --detectOpenHandles`) :** `11/11` suites PASS, `76/76` tests PASS en **`35,55 s`**, **0 open handle détecté**.
- **Compilation TypeScript :** `npm run build:server` (`0` erreur) et `cd client && npx tsc --noEmit` (`0` erreur).
- **Accès alertes > 200 résultats :** vérifié sur jeu de 250 alertes reçues et 250 alertes envoyées (sans `?limit=` → 250 retournées ; avec `?limit=100&offset=200` → 50 retournées + `X-Pagination-Has-More: false`).
- **Throttling `CustomPGStore.touch()` :** 20 appels rapprochés → `1` SQL sur session longue ; renouvellement adaptatif à `maxAge / 4` prouvé sur session courte (`4 000 ms` → renouvellement dès `1 100 ms`).
- **Benchmark local `passwordHash` (mesuré en P0, 10 `compare` concurrents coût 10) :** `834,5 ms` (`bcryptjs`) vs `244,6 ms` (`bcrypt` natif) ; fallback `bcryptjs` vérifié en P1 sous erreur simulée `ERR_DLOPEN_FAILED`.

### 7.2 Problèmes confirmés (et corrigés sur la branche)
1. **Troncature silencieuse à 200 alertes** pour les clients Web/mobiles existants sans `?limit=` → **corrigé** (`defaultLimit: null` + pagination explicite `?limit=&offset=` + `X-Pagination-Has-More`).
2. **Non-renouvellement du cookie navigateur** avec `rolling: false` sur sessions actives longues + risque de throttle fixe sur sessions courtes → **corrigé** (throttling adaptatif `maxAge / 4` + renouvellement garanti via `heartbeat`).
3. **Vulnérabilité IDOR & absence d'authentification Socket.IO** (`authenticate(anyUserId)` sans contrôle d'identité ni révocation sur logout) → **corrigé** (`server/lib/socketAuth.ts`).
4. **Warning `A worker process has failed to exit gracefully` sous `npm test`** (saturation workers `ts-jest`) → **corrigé** (`jest.config.cjs`).

### 7.3 Problèmes non reproduits
- **Fuite de timers / handles ouverts dans le code applicatif serveur :** non reproduite sous `jest --detectOpenHandles` (0 handle actif après exécution des 11 suites).

### 7.4 Hypothèses (NON mesurées à ce stade)
- Ressources réelles (vCPU, RAM, NVMe, bande passante) et charge actuelle du VPS de production `51.161.161.181` (en attente de la collecte passive Étape 2).
- Temps réels `EXPLAIN (ANALYZE, BUFFERS)` et gains des 9 index sur les volumes réels de production anonymisés.
- Comportement de `bcrypt.glibc.node` sur le noyau/glibc exact d'Ubuntu du VPS cible.
- Capacité effective en RPS, latence p95/p99, Event Loop lag et stabilité Socket.IO sous 100, 200, 300 ou 2 000 utilisateurs simultanés.

### 7.5 Capacités validées vs non validées
- **Capacités validées :**
  - Qualité, isolation sécurité multi-domaines, sécurité Socket.IO anti-IDOR, pagination rétrocompatible > 200 alertes, gestion des sessions PostgreSQL sans expiration prématurée, compatibilité `/api` et `/api/v1`, et exécution propre de toute la suite de tests automatisés (76/76).
- **Capacités NON validées (en attente de préproduction) :**
  - Tenue réelle en charge à **100, 200, 300 VUs** (objectif P1).
  - Tenue réelle en charge à **500, 1 000, 2 000 utilisateurs simultanés** (nécessitera de toute façon, après mesure P1, les optimisations d'architecture P2 : séparation DB/App, PgBouncer, Redis sessions + adaptateur Socket.IO, cluster/multi-workers Node.js).

---

## 8. Recommandations & Point d'Arrêt pour Décision

**Conformément aux règles de mission, les opérations s'arrêtent ici avant tout provisionnement, achat ou test de charge actif.**

Pour passer à l'exécution réelle des **Étapes 2, 4 et 5**, les validations suivantes sont attendues :
1. **Collecte passive production (Étape 2) :** autoriser l'exécution par votre administrateur des 3 commandes strictement lecture seule sur `51.161.161.181` (`audit-vps-passif.sh`, `audit-postgres-passif.sql`, `audit-nginx-passif.sh`) et nous transmettre les sorties (après vérification qu'aucune donnée sensible n'y figure).
2. **Provisionnement préproduction (Étape 3) :** confirmer le choix de l'option budgétaire (**Option A recommandée : VPS 4 vCPU / 8 Go RAM, ~12–25 € HT/mois** + générateur k6 éphémère) et le sous-domaine/accès privé retenu.
3. **Déploiement de la branche `syscodi-seo-mobile-step7` en préproduction uniquement** (avec restauration anonymisée via `anonymize-preprod.sql` et notifications externes désactivées), puis lancement des **Étapes 4 (`EXPLAIN` + 9 index) et 5 (k6 10→50→100→200→300 VUs)**.
4. **Ne pas fusionner dans `main` ni déployer en production** avant validation complète des résultats P1 sur préproduction.
