# Rapport d'Audit Indépendant de Sécurité Pré-Provisionnement — SYSCoDi (Mission P1)

- **Date :** 2026-12-01
- **Objet :** Audit statique indépendant de l'architecture de préproduction (Option A) et des 4 scripts d'exécution (`anonymize-preprod.sql`, `seed-preprod-synthetic.sql`, `run-preprod-prepare.sh`, `verify-preprod-isolation.sh`) avant tout achat ou provisionnement.
- **Périmètre strict respecté :** 100 % audit statique local — aucun VPS provisionné, aucune commande exécutée sur `51.161.161.181`, aucune restauration/anonymisation/seeding exécuté, aucun test k6 lancé.

---

## 1. Verdict Final

### **VERDICT : `GO CONDITIONNEL` POUR LE PROVISIONNEMENT (OPTION A)**

- **Avant cet audit :** l'état initial de l'Étape 3 était **`NO-GO`** en raison de **4 failles critiques** (UFW `default allow outgoing`, erreur de syntaxe SQL `TRUNCATE TABLE IF EXISTS` dans PostgreSQL 16, variables `PGHOST`/`PGDATABASE` non purgées avec `sudo -E`, absence d'arrêt obligatoire de `scodi-api` / de `trap DROP` / de destruction sécurisée du dump brut) et **5 failles hautes** (hash bcrypt exposé en argument CLI `ps`, contournement possible de `ENV_FILE`, bugs de tests `V6`/`V7`).
- **Après corrections appliquées et vérifiées dans cet audit :** l'ensemble des 12 défauts techniques identifiés dans les scripts et dans `plan-preproduction.md` sont **corrigés**. Le passage au provisionnement du VPS Option A est **GO**, **strictement conditionné** au respect des 5 exigences opérationnelles non négociables listées en Section 6.

---

## 2. Registre Complet des Constats d'Audit & Corrections Appliquées

| ID | Sévérité | Composant | Constat précis (avant correction) | Risque exploitable / défaillance | Correction appliquée & preuve |
|---|---|---|---|---|---|
| **SEC-01** | **CRITIQUE** | `plan-preproduction.md` (Section 2) | `sudo ufw default allow outgoing` autorisait toutes les connexions sortantes. | En cas de bug, mauvaise config ou dépendance compromise, le VPS préprod pouvait contacter `51.161.161.181`, SMTP, FCM, WebPush ou Supabase. | Remplacé par **`UFW default deny outgoing`**, règle prioritaire `insert 1 deny out to 51.161.161.181`, blocage explicite `25/465/587`, exceptions temporaires `80/443` **supprimées avant démarrage de `scodi-api`**, et contrôle automatisé dans `verify-preprod-isolation.sh` (`V1`). |
| **SEC-02** | **CRITIQUE** | `anonymize-preprod.sql:51-55` | Utilisation de `TRUNCATE TABLE IF EXISTS ...` (syntaxe **invalide en PostgreSQL 16**). | **Échec SQL immédiat** lors de l'anonymisation (`syntax error at or near "EXISTS"`). | Remplacé par une boucle `DO $$ ... IF to_regclass(tbl) IS NOT NULL THEN EXECUTE format('TRUNCATE TABLE %s RESTART IDENTITY CASCADE', tbl); END IF; $$` couvrant les 11 tables à purger (`anonymize-preprod.sql:70-89`). |
| **SEC-03** | **CRITIQUE** | `run-preprod-prepare.sh` & `verify-preprod-isolation.sh` | Variables d'environnement PostgreSQL (`PGHOST`, `PGDATABASE`, `PGPORT`, `PGSERVICE`, etc.) non purgées et appel recommandé via `sudo -E`. | **Contournement de garde-fou :** un opérateur ayant `PGHOST=51.161.161.181` dans son shell pouvait rediriger `psql`/`pg_restore` vers un hôte distant. | Ajout de `unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS` + `sudo -u postgres env -i PATH=/usr/bin:/bin ...` + garde SQL `inet_server_addr()` strictement local (`NULL`/loopback, ≠ `51.161.161.181`) + refus absolu si `scodi_prod` existe sur le cluster PostgreSQL local. |
| **SEC-04** | **CRITIQUE** | `run-preprod-prepare.sh` & `plan-preproduction.md` | (1) Ne vérifiait pas que `scodi-api` était arrêté avant `pg_restore` ; (2) aucun `trap` de nettoyage de `scodi_preprod` en cas d'interruption avant fin d'anonymisation ; (3) aucune suppression sécurisée du dump brut ni support de déchiffrement en mémoire `tmpfs`. | Fenêtre d'exposition de données personnelles réelles à l'application ou persistance de données non anonymisées après un `Ctrl+C`/erreur. | Verrou `systemctl is-active --quiet scodi-api` → `exit 2` ; déchiffrement `.dump.gpg`/`.dump.age` en `/dev/shm` (`0700`) ; `trap cleanup_on_exit` exécutant **`DROP DATABASE scodi_preprod`** si `RESTORE_STARTED=1 && ANON_COMPLETED=0` ; **`shred -u -n 3`** automatique du dump brut après anonymisation réussie. |
| **SEC-05** | **HAUTE** | `run-preprod-prepare.sh:68,98,104` | Mot de passe passé via `PREPROD_TEST_PASSWORD='...' sudo -E` (exposé dans `~/.bash_history`) et hash bcrypt passé en argument `-v preprod_pw_hash=...` (visible dans `ps aux` / `/proc/<pid>/cmdline`). | Fuite du secret de test dans l'historique shell et la table des processus. | Lecture via `--password-file` (`chmod 600` en `/dev/shm`) ou `read -r -s` silencieux ; passage du hash à `node` par `stdin` et à `psql` via un fichier temporaire `\set` en `/dev/shm` (`chown postgres`, `chmod 600`), détruit par `shred` dans le `trap EXIT`. |
| **SEC-06** | **HAUTE** | `verify-preprod-isolation.sh:14,169` & `run-preprod-prepare.sh:109` | (1) `ENV_FILE` surchargeable par variable d'environnement (contournement vers un faux fichier `.env`) et aucune vérification que `scodi-api.service` pointe bien vers `/etc/scodi/scodi-preprod.env` ; (2) `run-preprod-prepare.sh` appelait `verify-preprod-isolation.sh` alors que `scodi-api` doit être arrêté → échec garanti du `curl` health check. | Faux positif/négatif de validation et blocage du pipeline de préparation. | Chemins verrouillés en `readonly` (`/etc/scodi/scodi-preprod.env`, `scodi_preprod`, `/opt/scodi/current`), contrôle de `systemctl cat scodi-api`, et séparation propre `--pre-start` (`V1`–`V5`) vs `--post-start` (`V1`–`V8`). |
| **SEC-07** | **HAUTE** | `seed-preprod-synthetic.sql:591` | Répartition `fanout <= 2` donnait **exactement `200`** notifications par agent dans `1..50` (pas `> 200` !) et `fanout 3..10` pouvait occasionnellement dupliquer un destinataire `(user_id, alert_id)`. | Échec du test `V6` (`ALL_CNT -gt 200` aurait retourné `200`) et doublons possibles de notifications sur une même alerte. | Corrigé : `fanout <= 3` → pool `1..50` (**exactement `300` alertes/agent**), `fanout 4..10` → pool disjoint `51..500` avec pas premier `53` (`6 × 53 = 318 < 450` → **0 doublon garanti**). |
| **SEC-08** | **HAUTE** | `plan-preproduction.md` (`V7`) | Test `gzip` initialement prévu sur `/api/v1/health` (~30 octets), inférieur à `gzip_min_length 1024`. De plus, `curl https://<DOMAINE_PREPROD>` depuis le VPS lui-même serait bloqué sous `UFW default deny outgoing`. | Test `V7` **irréaliste** (échec systématique garanti). | Corrigé dans `verify-preprod-isolation.sh` (`V7`) : `curl --resolve <HOST>:443:127.0.0.1` sur `/api/v1/eco-zones` (public, > 100 Ko) avec `allow 127.0.0.1; allow ::1;` dans Nginx préprod. |
| **SEC-09** | **HAUTE** | `anonymize-preprod.sql` (couverture PII & assertions) | `users.public_id`, `permits.metadata` et `hunter_dossier_verifications` n'étaient pas nettoyés ; `agents.matricule_sol` divergeait de `users.matricule` après le trigger `0044` ; absence d'assertion finale avant `COMMIT`. | Données résiduelles possibles ou incohérence `users`/`agents`. | Couverture ajoutée pour `public_id`, `permits.metadata`, `hunter_dossier_verifications` ; alignement `agents.matricule_sol = COALESCE(upper(users.matricule), ...)` ; bloc d'assertion bloquant avant `COMMIT` (rollback complet si `bad_emails > 0` ou `rem_push > 0`). |
| **SEC-10** | **MOYENNE** | `anonymize-preprod.sql` & `seed-preprod-synthetic.sql` | Absence de test `\if :{?scodi_env}` avant `SELECT set_config(..., :'scodi_env', ...)` si un opérateur lance `psql -f` sans passer les variables. | Message d'erreur `psql` cryptique au lieu d'un refus explicite lisible. | Ajout de gardes `\if :{?scodi_env}` et `\if :{?preprod_pw_hash}` avec `\quit 2` explicite avant toute instruction SQL. |
| **SEC-11** | **MOYENNE** | `seed-preprod-synthetic.sql:422` | Formule destinataire `((gs * 17) % 2000) + 1` moins lisible pour prouver `sender_id <> recipient_id`. | Risque de régression si le modulo évoluait. | Remplacé par `(((gs - 1) + 17) % 2000) + 1` (prouvé mathématiquement `≠ sender` pour tout `gs`). |
| **SEC-12** | **MOYENNE** | `plan-preproduction.md` (`V6`, `V8`) | Contrôles Socket.IO anonyme, cross-domain `403`, logs `journalctl` et snapshot `baseline-seeded.dump` décrits qualitativement sans automatisation ni critère d'arrêt. | Risque d'oubli humain lors de la recette préprod. | Intégrés et automatisés dans `verify-preprod-isolation.sh --post-start` avec critère PASS/FAIL strict et `exit 1` automatique. |

---

## 3. Audit Détaillé — Sécurité Réseau (Entrant & Sortant)

- **Défaut précédent :** `UFW default allow outgoing` laissait toute sortie libre (incompatible avec la promesse d'isolation réseau).
- **Politique corrigée :**
  - `default deny incoming` + **`default deny outgoing`**.
  - `insert 1 deny out to 51.161.161.181` (priorité absolue : impossible d'atteindre la production même durant la fenêtre d'installation).
  - `deny out 25/tcp`, `465/tcp`, `587/tcp` (blocage noyau SMTP).
  - **Exceptions permanentes minimales :** `lo` (loopback), `53/udp` + `53/tcp` (DNS), `123/udp` (NTP `chrony`).
  - **Exceptions temporaires de déploiement :** `80/tcp` et `443/tcp` sortants autorisés **uniquement** pendant les Phases A–B (`apt`, NodeSource, GitHub, `npm ci`, Certbot), puis **supprimés (`ufw delete allow out 80/tcp && ufw delete allow out 443/tcp`) avant restauration et démarrage de `scodi-api`**.
- **Cohérence UFW ↔ Nginx :**
  - UFW n'accepte `443/tcp` entrant que depuis `<IP_ADMIN>` et `<IP_GENERATEUR_K6>` (port `80/tcp` fermé ; privilégier Certbot DNS-01).
  - Nginx applique la même liste blanche (`allow 127.0.0.1; allow ::1; allow <IP_ADMIN>; allow <IP_GENERATEUR_K6>; deny all;`) + `X-Robots-Tag "noindex, nofollow, noarchive"`.
- **Résultat :** même si une vulnérabilité ou une erreur de configuration activait un client FCM/WebPush/SMTP/Supabase dans Node.js, **le noyau Linux rejette les paquets sortants**.

---

## 4. Audit Détaillé — Protection du Dump & Contournements `sudo`/Env

- **Chiffrement :** le dump de production est chiffré (`gpg --symmetric --cipher-algo AES256` ou `age`) avant transport SSH (`scp` avec clé dédiée préprod), déchiffré exclusivement en `tmpfs` (`/dev/shm`, `chmod 700`) et détruit par `shred -u -n 3` dès la fin de l'anonymisation.
- **Anti-contournement `sudo` / variables d'environnement :**
  - `run-preprod-prepare.sh` et `verify-preprod-isolation.sh` imposent `sudo` **sans `-E`**, exécutent `unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS`, appellent `psql`/`pg_restore` via `sudo -u postgres env -i PATH=/usr/bin:/bin ...`, verrouillent `ENV_FILE=/etc/scodi/scodi-preprod.env` en `readonly`, et refusent de s'exécuter si `scodi_prod` existe sur l'instance PostgreSQL.
  - Les scripts SQL vérifient indépendamment `scodi_env = 'preprod'`, `current_database() ~* '^scodi_(preprod|staging)'`, `<> 'scodi_prod'`, et `inet_server_addr()` strictement local (`NULL` ou loopback, ≠ `51.161.161.181`).
- **Comportement sur erreur / interruption :**
  - `set -euo pipefail` + `\set ON_ERROR_STOP on` + transactions atomiques `BEGIN; ... COMMIT;`.
  - Si `run-preprod-prepare.sh` est interrompu ou échoue après `pg_restore` et avant `ANON_COMPLETED=1`, le `trap` exécute **`DROP DATABASE scodi_preprod`** et `shred` le dossier temporaire en `/dev/shm`.

---

## 5. Audit des Contrôles `V1`–`V8`

Tous les contrôles `V1` à `V8` ont été vérifiés contre les routes et comportements réels du code (`server/index.ts`, `server/controllers/alerts.controller.ts`, `server/lib/socketAuth.ts`, `server/lib/passwordHash.ts`, `server/services/notification.service.ts`) :
- Chaque contrôle est désormais **exécutable sans intervention manuelle** via `verify-preprod-isolation.sh --pre-start` (`V1`–`V5`) et `--post-start` (`V1`–`V8`).
- Chaque contrôle dispose d'un **résultat attendu mesurable**, d'un **critère binaire `PASS`/`FAIL`** et provoque un **arrêt automatique (`exit 1`)** au moindre échec.
- Les deux hypothèses irréalistes détectées (`gzip` sur `/api/v1/health` < 1 Ko, et `ALL_CNT > 200` alors que `fanout <= 2` produisait exactement `200`) ont été corrigées.

---

## 6. Conditions Non Négociables au Moment du Provisionnement (Checklist GO)

Le **GO pour le provisionnement du VPS Option A (4 vCPU / 8 Go RAM / 80–160 Go NVMe)** est valide **sous réserve** de respecter strictement ces 5 conditions lors de la mise en œuvre :

1. **Identités & secrets neufs :** paire SSH `id_ed25519_scodi_preprod`, mot de passe PostgreSQL `scodi_preprod_app`, `SESSION_SECRET` et `JWT_SECRET` générés ex nihilo (zéro réutilisation de production).
2. **Fermeture egress avant restauration :** exécuter `ufw delete allow out 80/tcp && ufw delete allow out 443/tcp` **avant** de lancer `run-preprod-prepare.sh` et **avant** tout démarrage de `scodi-api`.
3. **Transfert chiffré du `.dump` seul :** transférer uniquement `scodi_prod.dump.gpg` (ou `.age`) + `SHA256SUMS` — **jamais** `uploads.tar.gz`, `/etc/scodi/scodi.env` ni `serviceAccountKey.json`.
4. **Validation bloquante en deux temps :**
   - `verify-preprod-isolation.sh --pre-start` = `PASS` (0 échec) **avant** le premier démarrage de `scodi-api` et **avant** la création du snapshot `baseline-seeded.dump`.
   - `verify-preprod-isolation.sh --post-start` = `PASS` (0 échec) **avant** d'autoriser les Étapes 4 (`EXPLAIN` + 9 index) et 5 (k6 10→300 VUs).
5. **Destruction du secret temporaire :** `shred -u -n 3 /dev/shm/preprod_pw.txt` immédiatement après `V1`–`V8`.
