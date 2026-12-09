# Rapport d'Audit - Anonymisation, Restauration & Scripts Préproduction SYSCoDi (Mission P1 - Étape 3)

- **Date :** 2026-12-01
- **Branche :** `syscodi-seo-mobile-step7`
- **Portée :** Audit statique complet (aucune exécution sur la production ni sur une base de données) de :
  - `performance-audit/scripts-monitoring/anonymize-preprod.sql`
  - `deploy/backup/scodi-pg-backup.sh` & `deploy/backup/scodi-pg-restore.sh`
  - `deploy/scripts/deploy-release.sh`, `deploy/nginx/scodi.conf.example`, `deploy/systemd/scodi-api.service`
  - `deploy/sql/01_post_drizzle_objects.sql`, `03_seed_reference_data.sql` et scripts `scripts/` / `server/scripts/`
  - Schéma réel `shared/schema.ts` + triggers SQL (`migrations/0003`, `0043`, `0044`, `0058`, `0059`, `0081`)

---

## 1. Synthèse des Risques Détectés Lors de l'Audit (Avant Corrections)

| # | Sévérité | Fichier / Objet audité | Constat technique réel | Risque | Statut |
|---|---|---|---|---|---|
| **A1** | **CRITIQUE** | `anonymize-preprod.sql` (v1) vs `shared/schema.ts:1695-1743` | `UPDATE hunter_attachments SET file_path = NULL, file_name = ...` ciblait des colonnes **inexistantes** (`hunter_attachments` a pour clé `hunter_id` et **7 colonnes BYTEA** : `id_card_data`, `weapon_permit_data`, `hunter_photo_data`, `treasury_stamp_data`, `weapon_receipt_data`, `insurance_data`, `moral_certificate_data`, pesant déjà `8,3 MB` sur `scodi_prod`). | **Crash SQL à l'exécution** ET fuite potentielle de scans CNI / photos / assurances de production. | **CORRIGÉ** dans `anonymize-preprod.sql` (v2) |
| **A2** | **CRITIQUE** | `anonymize-preprod.sql` (v1) vs `migrations/0081_create_partner_api_control.sql` | Les tables `api_partner_keys` (`1` ligne en prod), `api_partner_apps` et `api_partner_access_logs` n'étaient pas purgées. | Présence en préproduction d'une **clé partenaire de production** (hash + préfixe + métadonnées + logs IP). | **CORRIGÉ** (`TRUNCATE ... CASCADE`) |
| **A3** | **HAUTE** | `anonymize-preprod.sql` (v1) vs `shared/schema.ts` | Colonnes/tables PII supplémentaires non couvertes : `agents_secteurs_legacy` (mots de passe + emails + téléphones), `agents_verbalisateurs`, `taxes` (`external_hunter_name`, `hunter_name_snapshot`), `hunter_documents.file_data` (BYTEA), `infractions` (`photo_quittance`, `photo_infraction`, `autres_pieces`, `observations`), `proces_verbaux.fichier_pv`, `pepinieres` (`contact_name`, `contact_phone`, `piece_jointe`), `client_mutations`. | Fuite de PII, photos ou pièces justificatives réelles en préproduction. | **CORRIGÉ** dans `anonymize-preprod.sql` (v2) |
| **A4** | **HAUTE** | `anonymize-preprod.sql` (v1) - variable `:preprod_pw_hash` & garde-fou | Si `-v preprod_pw_hash` était omis, `psql` conservait littéralement `:'preprod_pw_hash'` ; le garde-fou ne vérifiait pas `scodi_env=preprod` ni le préfixe exact `^scodi_(preprod\|staging)`. | Mot de passe cassé ou lancement accidentel sur une mauvaise base. | **CORRIGÉ** (garde-fous triples + regex bcrypt 60 chars) |
| **A5** | **HAUTE** | `deploy/backup/scodi-pg-backup.sh` & `scodi-pg-restore.sh` | La sauvegarde quotidienne contient `uploads.tar.gz` (pièces jointes réelles) et `config/syscodi.org.conf` ; `scodi-pg-restore.sh` n'autorise que `^scodi_.*restore_test$` (refuse `scodi_preprod`). | Risque d'extraction des pièces jointes de production dans `/var/lib/scodi/uploads` de la préproduction si un opérateur copie manuellement l'archive complète. | **MITIGÉ** (`run-preprod-prepare.sh` vérifie et restaure **uniquement le `.dump`**, jamais `uploads.tar.gz`) |
| **A6** | **MOYENNE** | `server/index.ts:464` & `scripts/` existants | Si `NODE_ENV !== 'production'` ou `SEED_REFOREST_ADMIN=true`, le backend crée automatiquement `reforest_admin / rpassword22`. Par ailleurs, `deploy/scripts/deploy-release.sh` cible `main` par défaut (`GIT_REF="${2:-main}"`) et n'a pas de garde `SCODI_ENV`. | Création d'un compte à mot de passe faible en préprod ou déploiement de la mauvaise branche (`main` au lieu de `syscodi-seo-mobile-step7`). | **DOCUMENTÉ & BLOQUÉ** (`NODE_ENV=production`, `SEED_REFOREST_ADMIN=false`, vérifié par `verify-preprod-isolation.sh`, branche explicite obligatoire) |
| **A7** | **MOYENNE** | `server/lib/messageAttachmentStorage.ts:14-27` | `deriveSupabaseUrl()` déduit une URL Supabase depuis `DATABASE_URL` si elle contient `postgres.<ref>`, mais `getSupabaseConfig()` retourne `null` dès que `SUPABASE_SERVICE_ROLE_KEY` est vide. | Aucun appel Supabase possible tant que `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont vides et `DATABASE_URL` local (`127.0.0.1`). | **VÉRIFIÉ & CONTRÔLÉ** dans `verify-preprod-isolation.sh` |
| **A8** | **INFO (Trigger)** | `migrations/0059_prevent_update_admins_and_superadmins.sql` & `0044_sync_agents_registry_trigger.sql` | Le trigger `0059` bloque `UPDATE OF role, is_active, active, is_suspended` sur admins/superadmins ; le trigger `0044` synchronise `users.matricule` → `agents`. | `anonymize-preprod.sql` ne touche **jamais** `role`/`is_active`/`active`/`is_suspended`, évitant tout rejet par `0059`, et exécute `UPDATE users` avant `UPDATE agents` pour rester cohérent avec `0044`. | **COMPATIBILITÉ VÉRIFIÉE** |

---

## 2. Audit Détaillé par Catégorie

### 2.1 Audit de `anonymize-preprod.sql` (version durcie v2)
- **Emplacement :** `performance-audit/scripts-monitoring/anonymize-preprod.sql`
- **Garde-fous bloquants en entrée :**
  1. `-v scodi_env=preprod` obligatoire (`env_val <> 'preprod'` → `RAISE EXCEPTION`).
  2. `current_database()` différent de `'scodi_prod'` **et** conforme à `^scodi_(preprod|staging)(_[a-z0-9_]+)?$`.
  3. `-v preprod_pw_hash` obligatoire et validé contre `^\$2[ab]\$[0-9]{2}\$.{53}$`.
- **Tables purgées (`TRUNCATE`) :** `push_subscriptions`, `active_sessions`, `session`, `idempotency_keys`, `api_telemetry_events`, `client_mutations`, `api_partner_access_logs`, `api_partner_keys`, `api_partner_apps`, `message_attachment_blobs`.
- **Tables anonymisées (`UPDATE`, FK et référentiels préservés) :** `users`, `agents`, `agents_verbalisateurs`, `agents_secteurs_legacy`, `hunters`, `hunting_guides`, `guardians`, `taxes`, `hunter_attachments` (7 colonnes BYTEA + métadonnées), `hunter_documents`, `contrevenants` (photos, CNI, biométrie), `infractions`, `proces_verbaux`, `pepinieres`, `messages`, `group_messages`, `alerts`, `notifications`, `history`.
- **Données conservées volontairement :** référentiels géographiques PostGIS (`regions`, `departements`, `arrondissements`, `communes`, `localites`, `zones`, `protected_zones`, `eco_geographie_zones`, `spatial_ref_sys`), `domaines`, `roles_metier`, `permit_categories`, `permit_category_prices`, `especes`, `weapon_*`, `zone_*`, `theme_systeme`.

### 2.2 Audit des scripts de sauvegarde, restauration et déploiement
- **`deploy/backup/scodi-pg-backup.sh` :**
  - Bonnes pratiques déjà présentes : `umask 077`, `pg_restore --list`, masquage des secrets dans `config/scodi.env.keys` (`<REDACTED>`), `SHA256SUMS`, `chmod 600`.
  - **Règle préprod :** ne transférer vers le VPS de préproduction **que** le fichier `scodi_prod.dump` + `SHA256SUMS` (ne jamais transférer `uploads.tar.gz` ni `/etc/scodi/scodi.env` ni `serviceAccountKey.json`).
- **`deploy/backup/scodi-pg-restore.sh` :**
  - Bon garde-fou existant (`^scodi_.*restore_test$`), conçu pour les tests de restauration sur la production, **pas** pour alimenter `scodi_preprod`.
  - Remplacé pour la préproduction par l'orchestrateur dédié `performance-audit/scripts-monitoring/run-preprod-prepare.sh` qui impose `SCODI_ENV=preprod`, vérifie hostname ≠ `vps-8fcd4844` et IP ≠ `51.161.161.181`, ignore `uploads.tar.gz`, restaure dans `scodi_preprod` et enchaîne immédiatement `anonymize-preprod.sql` avant tout démarrage de `scodi-api`.
- **`deploy/sql/03_seed_reference_data.sql` :**
  - Idempotent, n'insère aucun compte utilisateur ni mot de passe. Sans risque pour la préproduction.
- **Scripts de développement / historiques (`scripts/`, `server/scripts/`) :**
  - Scripts tels que `scripts/test_db_prod.ts`, `scripts/test_live_login.ts`, `server/scripts/init-users.ts`, `server/scripts/update-superadmin-password.ts`, `migrations/0053*` et `0054*` sont **interdits d'exécution en préproduction** (risque de connexion à une mauvaise cible ou de création de comptes non contrôlés).

### 2.3 Risque d'envoi de notifications réelles - Matrice d'isolation

| Canal sortant | Mécanisme dans le code | Blocage en préproduction | Contrôle automatisé (`verify-preprod-isolation.sh`) |
|---|---|---|---|
| **Firebase Cloud Messaging (FCM)** | `server/services/notification.service.ts:38-46` charge `serviceAccountKey.json` depuis `process.cwd()` | Fichier `serviceAccountKey.json` **strictement absent** + table `push_subscriptions` vidée (`0` ligne) | Vérifie absence du fichier ET `count(push_subscriptions) = 0` |
| **Web Push (VAPID)** | `server/services/notification.service.ts:21-34` lit `VAPID_PUBLIC_KEY` & `VAPID_PRIVATE_KEY` | Variables **`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_EMAIL` vides** + `push_subscriptions = 0` | Échoue si une seule variable `VAPID_*` est non vide |
| **SMTP / Emails (OVH `ssl0.ovh.net`)** | `server/utils/mailer.ts:49-52` retourne `null` si `SMTP_USER` ou `SMTP_PASS` manque | Variables **`SMTP_USER` et `SMTP_PASS` vides** | Échoue si `SMTP_USER` ou `SMTP_PASS` est non vide |
| **Supabase Storage** | `server/lib/messageAttachmentStorage.ts:22-27` retourne `null` si `SUPABASE_SERVICE_ROLE_KEY` vide | Variables **`SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` vides** | Échoue si `SUPABASE_URL` ou `SUPABASE_SERVICE_ROLE_KEY` est non vide |
| **Socket.IO temps réel** | Envoie uniquement aux clients connectés à l'instance locale de préprod | Instance totalement isolée (aucun client prod ni APK prod ne pointe vers la préprod) | Vérifie accès privé Nginx + CORS strict préprod |

---

## 3. Conditions de Validation Post-Anonymisation (à exécuter après provisionnement)

L'anonymisation sur `scodi_preprod` ne sera considérée **VALIDÉE** que si toutes les requêtes suivantes retournent `0` (contrôlées automatiquement par `verify-preprod-isolation.sh`) :
1. `SELECT count(*) FROM public.push_subscriptions;` = `0`
2. `SELECT count(*) FROM public.active_sessions;` = `0` et `SELECT count(*) FROM public.session;` = `0`
3. `SELECT count(*) FROM public.api_partner_keys;` = `0` et `SELECT count(*) FROM public.api_partner_apps;` = `0`
4. `SELECT count(*) FROM public.message_attachment_blobs;` = `0`
5. `SELECT count(*) FROM public.users WHERE email NOT LIKE '%@preprod.invalid';` = `0`
6. `SELECT count(*) FROM public.hunter_attachments WHERE id_card_data IS NOT NULL OR hunter_photo_data IS NOT NULL;` = `0`
7. `/var/lib/scodi/uploads` vide (aucune archive `uploads.tar.gz` de production extraite).
