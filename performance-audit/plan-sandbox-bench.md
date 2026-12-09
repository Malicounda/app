# Plan Technique Corrigé - Sandbox Isolée `scodi_bench` sur VPS Existant (Option 2, v2)

- **Date :** 2026-12-01 (révisé après revue technique - 8 corrections obligatoires appliquées)
- **Statut :** **PRÉPARATION LOCALE UNIQUEMENT - ZÉRO CONNEXION ET ZÉRO COMMANDE SUR LE VPS `51.161.161.181`**
- **Objectif :** Mesurer la **capacité réelle de SYSCoDi** (`10 → 50 → 100 → 200 → 300+` VUs) sur le VPS existant (**8 vCPU / 24 Go RAM / 200 Go SSD / Ubuntu 24.04**) à coût **`0 €`**, **sans modifier `scodi_prod`, sans changer `postgresql.conf`, et sans arrêter/redémarrer aucun service de production**.

---

## 1. Synthèse des 8 Corrections Appliquées Suite à la Revue

| # | Exigence de revue | Correction appliquée | Fichiers mis à jour |
|---|---|---|---|
| **1** | **Zéro modification sur `scodi_prod`** (supprimer `REVOKE CONNECT ... FROM PUBLIC` et tout `GRANT` sur `scodi_prod`) | Suppression totale de tout `REVOKE`/`GRANT`/DDL/DCL mentionnant `scodi_prod`. Isolation vérifiée par `has_table_privilege('scodi_bench_app', ...)` = `0` sur toutes les tables de `scodi_prod` (lecture seule). | `create-scodi-bench.sh`, `verify-bench-isolation.sh` (`T1`) |
| **2** | **Recalcul honnête des ressources** (PostgreSQL hors cgroups Node.js/k6) | Suppression de toute fausse garantie de *"1,5 vCPU garantis à la prod"*. Quotas abaissés (`scodi-bench`: `300%` / `4G`, `k6`: `100%` / `1,5G`), `CONNECTION LIMIT 25` + `max_parallel_workers_per_gather = 0` + `work_mem = 4MB` sur `scodi_bench_app` uniquement, et formulation explicite que les backends PostgreSQL partagés sont contrôlés par le watchdog temps réel. | `create-scodi-bench.sh`, `run-bench-campaign.sh`, `plan-sandbox-bench.md` |
| **3** | **Stratégie k6 chiffrée & distinction VUs / connectés / inscrits** | Distinction rigoureuse des 3 notions ; spécification complète par scénario (VUs, pause moyenne `3,0 s`, `~3,2 req/itér` = `~1,0 RPS/VU`, `300` comptes/sessions distincts `synth_user_0011..0310`, logins `bcrypt`, WebSockets maintenus `60 s`). | `scenario-g-mixed-realistic.js`, `run-bench-campaign.sh`, `plan-sandbox-bench.md` |
| **4** | **Compatibilité réelle `IORead/WriteBandwidthMax`** | Détection dynamique du disque racine (`lsblk -no PKNAME`) ; état honnête **non vérifié tant que non lu sur le VPS** ; ajout dans `verify-bench-isolation.sh` (`T2`) de la lecture réelle de `/sys/fs/cgroup/system.slice/scodi-bench.service/io.max` et `/sys/block/<dev>/queue/scheduler` (avertissement explicite si non appliqué par le noyau, rappel que cela ne plafonne pas PostgreSQL). | `create-scodi-bench.sh`, `verify-bench-isolation.sh` (`T2`) |
| **5** | **Correction des affirmations nettoyage / SSD / délai** | Suppression de toute promesse d'effacement physique par `shred` sur SSD/ext4 et de toute promesse non mesurée `< 10 s`. Secrets éphémères maintenus en RAM `tmpfs` (`/dev/shm`), sécurité des secrets bench assurée par leur invalidation immédiate (`DROP ROLE scodi_bench_app`) et leur caractère jetable ; durée mesurée et affichée par `destroy-scodi-bench.sh`. | `create-scodi-bench.sh`, `destroy-scodi-bench.sh`, `run-bench-campaign.sh` |
| **6** | **Watchdog : saturation PG + disque + arrêt garanti de tous les `k6`** | Détection ajoutée : `pg_stat_activity` (`active >= 30`, `total >= 70`, **tout `Lock` sur `scodi_prod` > 0**), `/proc/diskstats` (`%util > 80 %` ou `await > 50 ms` sur 3 checks), espace libre `/` (`< 20 Go`). Scope systemd nommé `--unit="scodi-bench-k6-stage-..."` tué atomiquement par **`systemctl kill --kill-who=all -s SIGTERM/SIGKILL`**. | `prod-watchdog.sh`, `run-bench-campaign.sh` |
| **7** | **Cohérence mathématique alertes / notifications** | Vérification arithmétique exacte documentée ci-dessous : `5 000` alertes × `10` destinataires distincts = `50 000` notifications (`50` comptes Pool A × **`300`** = `15 000` + `450` comptes Pool B × **`77-78`** = `35 000`, `0` doublon vérifié en `T4`). | `verify-bench-isolation.sh` (`T4`), `plan-sandbox-bench.md` |
| **8** | **Scripts complets + tableau exhaustif des commandes modifiant le VPS** | Section 6 ci-dessous recense **100 % des commandes qui écrivent/modifient l'état du VPS** (fichiers, PostgreSQL, systemd, `/dev/shm`), leur impact prod (`AUCUN`) et leur commande d'annulation. | `plan-sandbox-bench.md` + 5 scripts `sandbox-bench/` |

---

## 2. Quotas & Limites Réelles de Ressources (Sans Sur-Promesse)

| Composant | Limite technique appliquée | Portée réelle de la limite | Ce qui N'est PAS plafonné par cette limite |
|---|---|---|---|
| **`scodi-bench.service`** (Node.js) | `CPUQuota=300%` (3 vCPU), `MemoryHigh=3G`, `MemoryMax=4G`, `IOWeight=50`, `IORead/WriteBandwidthMax=/dev/<disk> 80M`, `TasksMax=512`, `LimitNOFILE=65535`, `IPAddressDeny=any` + `IPAddressAllow=localhost` | Plafonne **uniquement** le processus Node.js `scodi-bench` (et bloque toute sortie réseau externe via eBPF noyau). | **Ne plafonne PAS** les processus serveurs PostgreSQL (`postgresql.service`). Compatibilité `io.max` / `IOWeight` sur `/dev/sda` QEMU à vérifier en `T2`. |
| **Générateur `k6`** (`systemd-run --scope`) | `CPUQuota=100%` (1 vCPU), `MemoryMax=1536M`, `IOWeight=20`, scope nommé `scodi-bench-k6-stage-*` | Plafonne **uniquement** `k6` et permet un arrêt atomique de tous ses threads/processus via `systemctl kill --kill-who=all`. | Ne plafonne pas PostgreSQL. |
| **PostgreSQL `scodi_bench`** (sans modif `postgresql.conf`) | `ROLE scodi_bench_app CONNECTION LIMIT 25`, `DATABASE scodi_bench CONNECTION LIMIT 30`, `DB_POOL_MAX=20`, `statement_timeout=15s`, `idle_in_transaction_session_timeout=30s`, `lock_timeout=5s`, `max_parallel_workers_per_gather=0`, `work_mem=4MB` | Limite le nombre de backends PG simultanés bench à `25` (laisse `>= 70` slots sur `max_connections=100`), interdit les workers parallèles PG supplémentaires par requête bench et borne la mémoire de tri par opérateur. | Les 25 backends PostgreSQL tournent dans `/system.slice/postgresql.service` et **partagent le CPU global, les `shared_buffers` (128 Mo) et le disque `/dev/sda` avec `scodi_prod`**. |
| **Filet de sécurité global** | `prod-watchdog.sh` (toutes les 2 s) | Coupe **tous** les processus `k6` dès que la prod dépasse `200 ms`, qu'un verrou touche `scodi_prod`, que CPU global `> 70 %`, `%iowait > 15 %`, disque `%util > 80 %` / `await > 50 ms`, RAM libre `< 6 Go`, espace `/` `< 20 Go`, ou PG `total >= 70` / `active >= 30`. | Protection **réactive** (temps de réaction 2 à 6 s), pas une isolation matérielle absolue. |

> **Énoncé honnête :** sur un VPS unique à instance PostgreSQL partagée, **aucune réserve CPU absolue en vCPU ne peut être garantie mathématiquement à la production** car les backends PostgreSQL de `scodi_bench` ne sont pas dans un cgroup séparé de `scodi_prod`. La protection repose sur la combinaison : quotas stricts Node.js (`<= 3 vCPU`) + k6 (`<= 1 vCPU`) + `CONNECTION LIMIT 25` + `max_parallel_workers_per_gather = 0` + fenêtre creuse + watchdog 2 s.

---

## 3. Stratégie k6 Détaillée (Distinction VUs / Connectés / Inscrits)

### 3.1 Distinction stricte des 3 notions
- **Utilisateurs inscrits (base `scodi_bench`) :** **`2 000`** comptes synthétiques (`synth_user_0001..2000` : `10` admins, `140` agents IREF, `350` sub-agents secteur, `100` guides, `1 400` chasseurs).
- **Utilisateurs simultanément connectés :** personnes disposant d'une session JWT/cookie ou d'un WebSocket ouvert, avec un temps de lecture humain (*think time*) typique de `10 à 30 s` entre deux écrans.
- **Utilisateurs virtuels k6 (`VUs`) :** boucles actives sollicitant l'API à pause courte (`3,0 s` en moyenne) et `~3,2` requêtes par itération → **`1 VU ≈ 1,0 req/s`**, ce qui correspond en débit HTTP à **~3 à 6 utilisateurs humains simultanément connectés** (ainsi `50 VUs ≈ 50 RPS`, `100 VUs ≈ 100 RPS`, `200 VUs ≈ 200 RPS`, `300 VUs ≈ 300 RPS`).

### 3.2 Profils, rythmes, pauses, sessions actives et WebSockets

| Scénario | VUs progressifs | Pause (*think time*) | Requêtes / itération & débit théorique | Sessions actives & IP | Contenu métier exact |
|---|---|---|---|---|---|
| **`scenario-g-mixed-realistic.js`** *(principal)* | `10 → 50 → 100 → 200 → 300` *(puis `500+` si validé)* | `2 à 4 s` (moy. **`3,0 s`**) | `~3,2 req/itér` (`http.batch` d'écran) ≈ **`1,0 RPS / VU`** (`50 → 300 RPS`) | **`300` comptes distincts** (`synth_user_0011..0310`), 1 compte + 1 IP (`10.250.<hi>.<lo>`) par VU jusqu'à 300 VUs ; 2 logins `bcrypt` réels par VU/palier (`__ITER 0` et `40`) | 40 % permis/chasseurs/catégories (`?limit=50`), 30 % alertes reçues (`?limit=50`) + messagerie inbox/sent, 15 % PostGIS (`eco-zones`, `zones`, `statuses/regions`), 15 % `/auth/me`, `/auth/heartbeat`, badges non-lus. |
| **`scenario-f-socketio.js`** *(WebSockets)* | `10 → 50 → 100 → 200 → 300` *(puis `500`)* | Maintien continu **`SOCKET_HOLD_MS=60000`** (60 s) | 1 handshake WS + 2-3 pings Engine.IO (`pingInterval=25s`) / minute / socket | 1 socket JWT authentifié par VU (`300` à `500` WebSockets ouverts simultanément) | Vérifie tenue mémoire par socket, handshake JWT `createSocketAuthMiddleware`, stabilité ping/pong et absence d'erreurs `44*`. |
| **`scenario-d-geolocalisation.js`** *(PostGIS)* | `10 → 50 → 100 → 200` | `1 à 3 s` (moy. `2,0 s`) | `3-4` requêtes SIG / itération | IP distincte par VU | Charge spatiale PostGIS (`eco-zones`, `protected-zones`, `zones`, `statuses/regions`). |
| **`scenario-c-metier.js`** *(métier ciblé)* | `10 → 50 → 100 → 200` | `3 à 5 s` (moy. `4,0 s`) | `5-6` requêtes / itération (`~1,3 RPS/VU`) | `300` comptes distincts | Alertes reçues **sans `?limit=`** (300 alertes pour Pool A, 78 pour Pool B) + activités chasse + rapports + taxes. |

- **Rate limiters 100 % préservés :** `authLimiter` (`20/15m/IP`) et `apiLimiter` (`300/min/IP`) ne sont ni désactivés ni modifiés. `verify-bench-isolation.sh` (`T6`) le prouve en déclenchant réellement `HTTP 429`.

---

## 4. Cohérence Mathématique Vérifiée : Alertes & Notifications Synthétiques

Dans `performance-audit/scripts-monitoring/seed-preprod-synthetic.sql` :
- **Total alertes synthétiques (`public.alerts`) :** **`5 000`** (`seq_no = 1..5000`).
- **Fan-out par alerte (`public.notifications`) :** **`10` destinataires strictement distincts par alerte** → `5 000 × 10 =` **`50 000` notifications** au total, **`0` doublon `(alert_id, user_id)`** (vérifié automatiquement en `T4`).
- **Répartition exacte par groupe d'utilisateurs :**
  1. **Pool A (`seq_no 1..50` : `10` admins `synth_user_0001..0010` + `40` agents IREF `synth_user_0011..0050`) :**
     - Reçoivent `fanout = 1, 2, 3` (`3` destinataires distincts par alerte dans un pool de `50`).
     - `5 000 × 3 = 15 000` notifications → `15 000 / 50 =` **exactement `300` alertes reçues chacun** (permet de tester la pagination `> 200` sur `synth_user_0011` en `T6`).
  2. **Pool B (`seq_no 51..500` : `450` autres agents/sub-agents `synth_user_0051..0500`) :**
     - Reçoivent `fanout = 4..10` (`7` destinataires distincts par alerte dans un pool disjoint de `450`, pas premier `53`, `6 × 53 = 318 < 450` → zéro collision).
     - `5 000 × 7 = 35 000` notifications → **`77` ou `78` alertes reçues chacun** (moyenne `77,78`).
  - **Somme vérifiée :** `15 000 + 35 000 = 50 000` notifications exactes ; dans le pool k6 de `300` comptes (`synth_user_0011..0310`), `40` comptes ont `300` alertes (superviseurs/IREF) et `260` comptes ont `77-78` alertes (secteurs).

---

## 5. Tableau Exhaustif des Commandes Modifiant l'État du VPS (Hors Production)

**Rappel : AUCUNE de ces commandes n'est exécutée sans votre autorisation explicite.** Aucune ne touche `scodi_prod`, `scodi_app`, `/opt/scodi`, `/etc/scodi`, `/var/lib/scodi/uploads`, `postgresql.conf`, `nginx`, `ufw` ni `scodi-api`.

| # | Script | Commande qui modifie l'état du VPS | Objet modifié | Impact `scodi_prod` / services prod | Annulation exacte (`destroy-scodi-bench.sh`) |
|---|---|---|---|---|---|
| 1 | `create-scodi-bench.sh` | `mktemp -d /dev/shm/scodi_bench_init_XXXXXX` | Dossier temporaire en RAM `tmpfs` | **AUCUN** | `rm -rf` automatique dans `trap EXIT` |
| 2 | `create-scodi-bench.sh` | `mkdir` / `rsync` / `chown` / `npm ci && build` dans `/opt/scodi-bench/app` + `/var/lib/scodi-bench/uploads` | Fichiers applicatifs bench séparés | **AUCUN** (espace disque ~400-600 Mo sur 160 Go libres) | `rm -rf /opt/scodi-bench /var/lib/scodi-bench` |
| 3 | `create-scodi-bench.sh` | Écriture `/etc/scodi-bench/scodi-bench.env` (`chmod 640 root:scodi`) | Fichier `.env` bench (secrets jetables) | **AUCUN** | `rm -rf /etc/scodi-bench` (+ `DROP ROLE` invalide le mdp) |
| 4 | `create-scodi-bench.sh` | `CREATE/ALTER ROLE scodi_bench_app ... CONNECTION LIMIT 25` + `ALTER ROLE scodi_bench_app SET ...` | Rôle PG dédié dans `pg_authid` | **AUCUN** (`0` modif sur `scodi_prod` ni `scodi_app`) | `DROP ROLE IF EXISTS scodi_bench_app` |
| 5 | `create-scodi-bench.sh` | `DROP/CREATE DATABASE scodi_bench OWNER scodi_bench_app CONNECTION LIMIT 30` + `CREATE EXTENSION postgis, unaccent` + `pg_restore` + `anonymize-preprod.sql` + `seed-preprod-synthetic.sql` | Base dédiée `scodi_bench` (~150-300 Mo sur SSD) | **AUCUN** sur les données/ACL de `scodi_prod` (partage CPU/I/O PG durant les quelques secondes de création) | `pg_terminate_backend` (`datname='scodi_bench'`) + `DROP DATABASE IF EXISTS scodi_bench` |
| 6 | `create-scodi-bench.sh` | Écriture `/etc/systemd/system/scodi-bench.service` + `systemctl daemon-reload` + `systemctl start scodi-bench` | Nouvelle unité systemd dédiée (`127.0.0.1:3001`) | **AUCUN** (`daemon-reload` recharge uniquement les descripteurs ; ne redémarre aucun service existant) | `systemctl stop/disable scodi-bench` + `rm -f /etc/systemd/system/scodi-bench.service` + `systemctl daemon-reload` |
| 7 | `run-bench-campaign.sh` | `mktemp /dev/shm/scodi_bench_users_XXXXXX.json` + `mkdir resultats-tests/<DATE>` | Fichier comptes RAM + résultats JSON/CSV | **AUCUN** | `rm -f` dans `trap EXIT` (résultats conservés pour rapport) |
| 8 | `run-bench-campaign.sh` | `systemd-run --scope --unit=scodi-bench-k6-stage-* k6 run ...` | Scope systemd éphémère le temps du palier | Partage CPU/I/O/PG contrôlé par watchdog 2 s | `systemctl kill --kill-who=all -s SIGKILL <scope>` (automatique fin palier ou watchdog) |

---

## 6. Risques Résiduels Honnêtes

1. **Instance PostgreSQL et SSD `/dev/sda` partagés :** malgré `CONNECTION LIMIT 25`, `max_parallel_workers_per_gather = 0`, `statement_timeout = 15s` et `work_mem = 4MB` sur `scodi_bench_app`, les backends PostgreSQL de `scodi_bench` consomment CPU, `shared_buffers` (`128 Mo` non modifiés) et I/O dans le même démon `postgresql.service` que `scodi_prod`. **Aucune garantie matérielle absolue de réserve CPU n'est donc possible sur un VPS unique** ; la maîtrise repose sur la fenêtre creuse et le watchdog 2 s (coupe-circuit prod `> 200 ms`, verrous `scodi_prod`, CPU `> 70 %`, disque `%util > 80 %` / `await > 50 ms`, RAM `< 6 Go`, espace `/` `< 20 Go`).
2. **Compatibilité `IORead/WriteBandwidthMax` & `IOWeight` sur `/dev/sda` (`QEMU HARDDISK`) non encore vérifiée :** ne pouvant être lue qu'en live sur le VPS, elle est vérifiée explicitement dans `T2` (`/sys/fs/cgroup/.../io.max` et `/sys/block/sda/queue/scheduler`) ; même si active, elle ne limite que Node.js (`scodi-bench`), pas PostgreSQL.
3. **Privilège `CONNECT` par défaut (`PUBLIC`) sur `scodi_prod` non touché :** conformément à votre exigence de ne rien modifier sur `scodi_prod`, `REVOKE CONNECT ... FROM PUBLIC` a été supprimé. `T1` prouve que `scodi_bench_app` possède **`0` privilège `SELECT`/`INSERT`/`UPDATE`/`DELETE`** sur toutes les tables de `scodi_prod`, mais une connexion vide (sans accès aux données) resterait techniquement ouverte si `PUBLIC` détient `CONNECT` sur `scodi_prod` (le code `scodi-bench` ne cible que `scodi_bench`).
4. **Effacement sur SSD (`ext4` / stockage virtualisé) :** aucun effacement physique garanti n'est revendiqué sur SSD. Les secrets éphémères (`vars.sql`, `role_setup.sql`, `users.json`, `scodi_bench_pw.txt`) résident uniquement en RAM (`tmpfs` `/dev/shm`), et les secrets de `/etc/scodi-bench/scodi-bench.env` sont jetables et immédiatement invalidés par `DROP ROLE scodi_bench_app` lors de la destruction.
5. **Durée de destruction non pré-garantie :** `destroy-scodi-bench.sh` mesure et affiche sa durée réelle (suppression de `node_modules` dans `/opt/scodi-bench/app` + `DROP DATABASE scodi_bench`).
6. **Binaire `k6` :** devra être placé dans `/opt/scodi-bench/bin/k6` (binaire statique autonome, 0 paquet système installé, supprimé avec `/opt/scodi-bench`) ou exécuté depuis un hôte externe.
