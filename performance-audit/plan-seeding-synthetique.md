# Plan de Seeding Synthétique Reproductible - Préproduction SYSCoDi (Mission P1 - Étape 3)

- **Date :** 2026-12-01
- **Script préparé (non exécuté) :** `performance-audit/scripts-monitoring/seed-preprod-synthetic.sql`
- **Orchestrateur préparé (non exécuté) :** `performance-audit/scripts-monitoring/run-preprod-prepare.sh`
- **Motivation factuelle :** La collecte passive du `2026-12-01` sur `scodi_prod` a montré que la base de production actuelle ne contient que **8 utilisateurs, 1 chasseur, 1 permis, 41 messages et 0 alerte** (`73 MB`). Pour évaluer de manière fiable les plans `EXPLAIN (ANALYZE, BUFFERS)` (Étape 4) et la tenue en charge k6 jusqu'à 300 VUs (Étape 5) dans une cible de **2 000 utilisateurs**, un jeu de données synthétiques réaliste et reproductible est indispensable en préproduction.

---

## 1. Volumétrie Cible & Modèle Réel (`shared/schema.ts`)

Toutes les colonnes, types, enums et triggers ont été vérifiés directement dans `shared/schema.ts` et `migrations/` (aucune colonne inventée) :

| Table réelle | Volume généré | Contraintes & triggers réels respectés | Répartition métier synthétique |
|---|---|---|---|
| `public.users` | **2 000** | `username UNIQUE` (`synth_user_0001..2000`), `email UNIQUE` (`@preprod.invalid`), `public_id UNIQUE` (`SYNTH-USR-00001..`), `matricule UNIQUE` (`MAT-SYNTH-0011..0500`), enum `user_role`, trigger `0043` (`agents_regionaux`/`agents_secteurs`), trigger `0044` (`agents`), trigger `0059` (non déclenché à l'INSERT). | `10` `admin`, `140` `agent` (IREF), `350` `sub-agent` (secteurs), `100` `hunting-guide`, `1 400` `hunter` ; répartis sur les **14 régions du Sénégal** (`regionEnum`). |
| `public.user_domains` | **~2 805** | FK `user_id -> users.id`, `domaine_id -> domaines.id`, actif (`active = TRUE`). | 100 % ont `CHASSE` (2 000), `550` ont `ALERTE` (admins + agents + sub-agents + 50 % guides), `255` ont `REBOISEMENT` (test multi-domaines). |
| `public.agents` | **490** (auto) | Alimenté automatiquement par le trigger réel `0044_sync_agents_registry_trigger.sql` dès l'`INSERT` des `490` agents/sub-agents avec `matricule`. | Cohérence 1:1 garantie avec `users.matricule`, `agents_regionaux` et `agents_secteurs`. |
| `public.hunters` | **2 000** | `id_number UNIQUE` (`CNI-SYNTH-000001..002000`), `date_of_birth` (adultes 1965-2003, > 7 ans), `weapon_type` enum (`fusil`/`carabine`), FK `created_by_user_id -> users.id` (agents `11..500`). | `60 %` `resident`, `20 %` `coutumier`, `20 %` `touriste` ; `95 %` actifs ; les `1 400` comptes `users.role='hunter'` sont liés via `users.hunter_id`. |
| `public.permits` | **3 000** | `permit_number UNIQUE` (`PERM-SYNTH-2026-000001..003000`), `receipt_number UNIQUE` (`QUIT-SYNTH-2026-000001..003000`) compatible avec le trigger réel `0003_enforce_receipt_number_uniqueness.sql` (`receipt_registry`), `hunter_id -> hunters.id`, `created_by -> users.id`. | `2 000` permis campagne `2025-2026` (`96 %` `active`, `4 %` `suspended`) + `1 000` permis campagne `2024-2025` (`expired`) ; 4 catégories de `permit_categories`. |
| `public.messages` | **20 000** | `sender_id` & `recipient_id` -> `users.id`, enum `message_type` (`standard`, `information`, `urgent`, `notification`), `domaine_id -> domaines.id`, `parent_message_id` chaîné. | `15 000` messages racines + **`5 000` réponses** (`parent_message_id` non nul) pour exercer `getMessagesByParentIds` et l'index `idx_messages_parent_id`. |
| `public.alerts` | **5 000** | `sender_id -> users.id`, `nature` (`feux_de_brousse`, `braconnage`, `trafic_bois`, `autre`), coordonnées GPS `lat`/`lon` + `zone = 'lat,lon'` réalistes dans les 14 régions du Sénégal. | `90 %` avec `departement`/`arrondissement`/`commune` renseignés, **`10 %` (500 alertes)** sans zones administratives pour tester la déduplication PostGIS P0. |
| `public.notifications` | **50 000** | `user_id -> users.id` (admins/agents/sub-agents), `alert_id -> alerts.id`, `type = 'ALERT'`, `status` (`NON_LU`/`READ`) cohérent avec `is_read`. | 10 destinataires par alerte ; les 50 premiers admins/agents reçoivent **> 250 alertes chacun** afin de valider en conditions réelles la pagination **au-delà de 200 résultats** (Contrôle 1). |

---

## 2. Reproductibilité & Identités 100 % Fictives

- **Graine aléatoire déterministe :** `SELECT setseed(0.20261201)` (configurable via `-v seed_value='0.20261201'`). Deux exécutions sur un dump restauré identique produisent exactement les mêmes répartitions, volumes et coordonnées.
- **Identités strictement fictives :**
  - Utilisateurs : `synth_user_0001` à `synth_user_2000`, emails `@preprod.invalid` (TLD RFC 2606 non routable), téléphones fictifs `778100001..778102000`, `public_id` `SYNTH-USR-*`, `matricule` `MAT-SYNTH-*`.
  - Chasseurs : `ChasseurNomSynth1..2000`, `CNI-SYNTH-000001..002000`, adresses `Quartier Synth ...`.
  - Mot de passe unique dédié préproduction (jamais un mot de passe de production), haché avec `bcrypt` coût 10 avant exécution et passé via `-v preprod_pw_hash` (jamais inscrit en dur dans le script SQL ni dans Git).
- **Compatibilité directe avec k6 (`performance-audit/scenarios-k6/lib/auth.js`) :**
  - Les comptes `synth_user_0001` (`admin`, `CHASSE`/`ALERTE`/`REBOISEMENT`), `synth_user_0011..0150` (`agent`, `CHASSE`/`ALERTE`), `synth_user_0151..0500` (`sub-agent`), `synth_user_0601..2000` (`hunter`, `CHASSE`) peuvent être injectés directement dans `TEST_USERS_JSON` côté générateur k6.

---

## 3. Garde-Fous de Sécurité Intégrés au Script

`seed-preprod-synthetic.sql` échoue **avant le `BEGIN`** (0 ligne insérée) si une seule des conditions suivantes est violée :
1. `-v scodi_env=preprod` absent ou différent de `preprod`.
2. `current_database() = 'scodi_prod'` ou ne correspond pas à `^scodi_(preprod|staging)(_[a-z0-9_]+)?$`.
3. `-v preprod_pw_hash` absent ou ne correspond pas au format bcrypt strict `^\$2[ab]\$[0-9]{2}\$.{53}$`.
4. `count(*) FROM public.push_subscriptions > 0` (prouve que l'anonymisation n'a pas été exécutée).
5. `count(*) FROM public.users WHERE email NOT LIKE '%@preprod.invalid' > 0` (prouve qu'il reste des emails non anonymisés).
6. `count(*) FROM public.users WHERE username LIKE 'synth_user_%' > 0` (anti-doublon / idempotence).

---

## 4. Commande d'Exécution (Réservée à la Préproduction Après Provisionnement)

> **NE PAS EXÉCUTER MAINTENANT.** À exécuter uniquement sur le VPS de préproduction isolée après autorisation :

```bash
# Via l'orchestrateur sécurisé (restauration dump + anonymisation + seeding + contrôle d'isolation) :
SCODI_ENV=preprod \
TARGET_DB=scodi_preprod \
SEED_VALUE=0.20261201 \
PREPROD_TEST_PASSWORD='<MOT_DE_PASSE_FORT_DEDIE_PREPROD>' \
  sudo -E bash /opt/scodi/current/performance-audit/scripts-monitoring/run-preprod-prepare.sh \
  /var/backups/scodi-preprod-import/<TIMESTAMP>
```

Ou exécution SQL unitaire (après anonymisation réussie) :
```bash
sudo -u postgres psql -d scodi_preprod -v ON_ERROR_STOP=1 \
  -v scodi_env=preprod \
  -v preprod_pw_hash="${PREPROD_PW_HASH}" \
  -v seed_value=0.20261201 \
  -f /opt/scodi/current/performance-audit/scripts-monitoring/seed-preprod-synthetic.sql
```

---

## 5. Contrôles de Cohérence & Rapport de Volumétrie Automatique

En fin d'exécution, `seed-preprod-synthetic.sql` exécute `ANALYZE` puis deux requêtes de contrôle qui doivent produire :
- **Volumétrie :** `users = 2 000`, `user_domains = 2 805`, `agents = 490`, `hunters = 2 000`, `permits = 3 000`, `messages = 20 000`, `alerts = 5 000`, `notifications = 50 000`.
- **Intégrité référentielle & sécurité (tous strictement `= 0`) :**
  - `permits_orphan_hunters = 0`
  - `messages_orphan_senders = 0`
  - `messages_orphan_recipients = 0`
  - `alerts_orphan_senders = 0`
  - `notifications_orphan_alerts = 0`
  - `push_subscriptions_must_be_zero = 0`
  - `non_preprod_emails_must_be_zero = 0`
- **Vérification complémentaire :** `SELECT count(*) FROM public.receipt_registry WHERE receipt_number LIKE 'QUIT-SYNTH-2026-%';` doit retourner `3 000` (preuve que le trigger réel `0003` a bien fonctionné).
