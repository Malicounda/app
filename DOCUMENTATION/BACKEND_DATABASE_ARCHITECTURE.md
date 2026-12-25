# DOCUMENT 5 - BACKEND ARCHITECTURE ET DATABASE SCHEMA - SYSCoDi

**Périmètre audité** : `server/` (232 fichiers), `shared/` (26 fichiers), `migrations/` (134 migrations SQL + 3 archives), `deploy/sql/00..06` (7 scripts SQL de production).  
Ce document intègre la revue méthodique des 18 points de la Phase 1 ainsi que l'analyse détaillée de l'isolation multi-partenaires, des transactions et de la protection des données personnelles (RGPD et Loi sénégalaise CDP n° 2008-12).

---

## 1. Synthèse méthodique de l'existant (18 points Phase 1)

| # | Domaine audité | Ce qui existe et où | Fonctionnement et points forts | Incomplet / Risques / Renforcements requis |
|---|---|---|---|---|
| **1** | **Structure du projet** | Monorepo npm workspaces (`client`, `server`, `shared`) + `desktop-chasse`, `android`, `ios`, `migrations`, `deploy`, `scripts`. | Séparation claire SPA / API / types partagés + builds multi-canaux industrialisés. | **Encombrement racine** : 43+ scripts/fichiers temporaires (`temp_*.ts`, `fix_*.cjs`, `.bak`, APK binaires) à la racine et 5 scripts `_patch_*` dans `client/src/`. Fichiers morts (`schema-fixed.ts`, `permit-requests-simple.routes.ts`, `server/src/controllers/weapons.controller.ts`). |
| **2** | **Frontend et composants** | `client/src/` (470 fichiers : 125 pages, 206 composants, 64 libs, 18 hooks). | Lazy-loading de 85 pages, routeur opaque `/c/<uuid>`, moteur offline IndexedDB v7 (19 stores) + outbox 2 étapes. | 4 clients HTTP coexistants (`queryClient`, `authenticatedFetch`, `citesFetch`, `api.ts`) avec gestion 401 divergente ; bug de double menu `Sidebar.tsx:960` ; dépendances mortes (`react-router-dom`, `axios`, `react-toastify`, `material-icons`). |
| **3** | **Backend et services** | `server/index.ts` (API + Socket.IO), `server/worker.ts` (BullMQ), `server/storage.ts` (3 890 lignes), `server/controllers/` (25), `server/lib/` (45), `server/services/` (3). | Architecture modulaire riche : stockage hybride S3/BYTEA, PDF e-CITES serveur, SIG multi-formats/GDAL, télémétrie, sonde SOC. | **`// @ts-nocheck` en ligne 1 de `server/storage.ts` et `users.routes.ts`** ; double middleware `roles.ts` vs `auth.middleware.ts` ; cron `auto-approve-declarations.ts` manquant ; double error-handler dans `server/index.ts`. |
| **4** | **Routes et endpoints API** | 60 fichiers dans `server/routes/`, double montage `/api/v1` et `/api` (`500+` endpoints). | Compatibilité ascendante complète `/api` et `/api/v1`, idempotence 72h, verrouillage optimiste HTTP 409 sur 5 modules. | **5 routes masquées** par ordre Express (`taxes/usage`, `users/regions-zones`, `roles-metier/default`, `history/user/:userId`, `eco-zones`) ; `docs/openapi.yaml` ne couvre que 40 routes sur 500+ ; routes debug laissées en prod. |
| **5** | **Base de données et relations** | PostgreSQL + PostGIS : 108 `pgTable` dans `shared/schema.ts` + **47 tables créées uniquement par SQL/runtime** (~155 objets). | Indexation `CONCURRENTLY` poussée (`04` et `06`), séquences atomiques, triggers métier et vues PostGIS. | **Forte dérive de schéma** (47 tables et 9 colonnes `users` absentes de `shared/schema.ts`), **0 `relations()` Drizzle**, seulement 46 FK déclarées (tables majeures sans FK), 6 `pgEnum` dupliqués, 31 préfixes de migrations en doublon. |
| **6** | **Authentification et autorisations** | `auth.controller.ts`, `auth.middleware.ts`, `domain.middleware.ts`, `singleSession.ts`, `deviceSecurity.ts`, `passwordReset.ts`. | Session active unique Redis/PG + éviction Socket.IO, OTP 6 chiffres HMAC-SHA256 sans lien cliquable, sécurité terminaux SHA-256. | **Critique** : Mass Assignment `isSuperAdmin` sur `PUT /api/users/:id` ; `GET /api/auth/active-sessions` sans garde admin ; contournement de `token_version` par `server/index.ts:492` ; route `POST /api/users/login` hors rate-limit ; absences RBAC sur `permit-requests`, `zones`, `statuses`, `species`, `themes`. |
| **7** | **Gestion des partenaires** | `superadmin-partner-api.routes.ts`, `partnerApiControl.ts`, `partnerBilling.ts`, `partnerTelegram.ts` (`api_partner_apps`, `plans`, `payments`). | Cycle complet : création d'apps, quotas/min, abonnements FCFA Wave/OM/Tigo/PI-SPI, validation atomique `FOR UPDATE`, bot Telegram privé. | Suppression d'app en 1 clic sans confirmation UI ; absence de filtrage géographique par partenaire sur les données métier. |
| **8** | **Gestion des clés API** | `api_partner_keys` (`partnerApiControl.ts:522-560`, `superadmin-partner-api.routes.ts:539-910`). | Format `scodi_live_<24B>` (192 bits), hash `SHA-256` + coffre AES-256-GCM + export `.json` PBKDF2-SHA256 chiffré par PIN. | Coffre serveur retombe sur `SESSION_SECRET` si `PARTNER_KEY_VAULT_SECRET` est absent ; PIN `.json` autorisé dès 4 chiffres (cassable hors-ligne) ; lecture `/keys/:id/secret` non journalisée dans le SOC. |
| **9** | **Association utilisateurs par e-mail ou téléphone** | `partnerAccessControl.ts`, `shared/partnerContacts.ts`, `api_partner_keys.allowed_contacts` / `allowed_phones`, `api_partner_sessions`. | Normalisation E.164 / e-mail minuscule, 1 session unique par personne même en basculant téléphone <-> e-mail. | **Aucune preuve de possession (pas d'OTP ni secret par contact)** à `/session/connect` : sur une clé multi-contacts, un contact peut usurper un autre contact de la même clé ; matching par suffixe 7 chiffres trop permissif ; `/session/disconnect` sans `sessionToken` peut déconnecter autrui. |
| **10** | **Codes d'installation** | Vérifié sur tout le dépôt (`server/`, `client/`, `shared/`, `migrations/`). | **Aucun mécanisme de « code d'installation » à usage unique n'existe.** L'enrôlement utilise le fichier `.json` chiffré par PIN + approbation d'appareil (`api_partner_devices`). | Si un enrôlement de poste sans transmission préalable du `.json` est souhaité, un jeton d'installation éphémère à usage unique (TTL 15 min, HMAC-SHA256) est à créer. |
| **11** | **Gestion des permissions et périmètres** | `partnerApiControl.ts` (`resolveEffectiveFields`, `checkUserEffectiveDomainAccess`), `partner-gateway.routes.ts`. | Gouvernance à **3 niveaux** (Domaine -> Module/Table -> Champs) avec intersection `App ∩ User ∩ SuperAdminRestrictions` + blocage PII par défaut. | Pas de périmètre régional par partenaire ; en mode `requireUserContext`, seul le rôle `hunter` filtre les lignes (`hunterUserScope`), pas les rôles `agent`/`sub-agent` ni les tables dynamiques ; listes `FORBIDDEN_CATALOG_*` à compléter. |
| **12** | **Révocation et suppression des clés** | `POST /keys/:id/revoke` et `DELETE /keys/:id` (`superadmin-partner-api.routes.ts:967, 1061`). | Révocation **immédiate** en base (0 cache mémoire sur les clés) ; suppression physique autorisée uniquement après révocation en conservant les logs d'audit. | La révocation ne purge pas `api_partner_sessions` ; le Bearer JWT utilisateur optionnel dans `resolveOptionalUserContext` ne vérifie ni `active_session_id`, ni `token_version`, ni `isSuspended`. |
| **13** | **Journal des accès** | `api_partner_access_logs` (`partner-gateway.routes.ts:158-210`), `api_telemetry_events`, `system_security_events`, `history`. | Trace app, préfixe clé, contact, utilisateur, module, opération (`connect`/`read`/`download`/`media_view`), champs exposés/bloqués, IP, durée, motif refus. | `auditRetentionDays` (90j) n'est exécuté par aucun cron de purge ; `req.originalUrl` logué en clair (risque si `?token=` présent) ; flood possible par clés invalides jusqu'à 1000 req/min/IP. |
| **14** | **Gestion des erreurs** | `server/index.ts:558, 798, 968`, `securityMonitor.ts`, `apkCrashReporter.ts`, `AppErrorDialog.tsx`. | Masquage 5xx en prod sur le handler final, capture SOC des exceptions serveur, télémétrie crashs clients, nettoyage des fuites de rôles côté UI. | Premier error-handler placé avant les routes (`index.ts:558`) divulguant `err.message` brut ; `catch {}` silencieux dans les suppressions multi-tables de `storage.ts`. |
| **15** | **Services externes** | SMTP (`mailer.ts`), S3 (`objectStorage.ts`), FCM/VAPID (`notification.service.ts`), Telegram (`partnerTelegram.ts`), Species+ (`cites.controller.ts`), tuiles SIG (`sigWorkbench.routes.ts`). | Découplage gracieux si un service externe est absent ; timeouts explicites sur SMTP (10-15s) et Telegram (12-15s). | **Absence de timeout explicite** sur `fetch` Species+, proxy de tuiles SIG, client AWS S3, Firebase FCM et WebPush ; transport Nodemailer recréé à chaque e-mail sans pool. |
| **16** | **Infrastructure et déploiement** | Nginx, PgBouncer, systemd (`scodi-api@`, `scodi-worker`), Docker, GitHub Actions (`ci`, `deploy`, `db-migrate`, `build-ios-ipa`), `scodi-pg-backup.sh`. | Pipeline CI avec Gitleaks + tests + backup pré-migration + déploiement atomique par symlink + watchdog 5xx. | `Dockerfile` oublie `build:client` ; `deploy-ci-release.sh` ne redémarre pas `scodi-worker` et lit le mauvais fichier `access.log` Nginx ; regex Nginx OTA oublie `cites`. |
| **17** | **Cache et performances** | Redis 7, `TtlCache` mémoire, `httpMediaCache` ETag, IndexedDB v7, SW v11, `useVirtualTableWindow` (29 tables), 85 routes lazy. | Excellente fondation d'échelle (PgBouncer, index `CONCURRENTLY`, compression WebP uploads). | 7 `TtlCache` locaux non synchronisés en multi-instances ; `index.js` initial de `762 Ko` (`core-js`) ; `1,81 Mo` de polices `material-icons` mortes ; polling 3s/5s/10s ; requêtes N+1 et PostGIS non indexé sur `hunting-activities`. |
| **18** | **Dépendances et bibliothèques** | `package.json` racine + 3 workspaces + `desktop-chasse`. | Écosystème mature et standard (React 18, Express 4, Drizzle, Capacitor 8, Electron 45). | Versions divergentes entre workspaces (`react`, `react-query`, `framer-motion`, `lucide-react`, `sonner`) et paquets doublons/morts (`react-router-dom`, `axios`, `react-toastify`, `bcryptjs`, `@neondatabase/serverless`, `install`, `passport`). |

---

## 2. Architecture des services Backend et Pipeline HTTP

### 2.1 Chaîne d'exécution des middlewares (`server/index.ts` -> `server/routes/index.ts`)

```mermaid
flowchart TD
  Req(["Requête HTTP entrante"]) --> M1["1. metricsMiddleware (latence + compteurs Prometheus)"]
  M1 --> M2["2. helmet (HSTS prod, nosniff, CORP cross-origin ; CSP désactivée)"]
  M2 --> M3["3. globalEncodingFixer (réparation UTF-8/CP1252 Multer + RFC 5987)"]
  M3 --> M4{"4. corsSelector"}
  M4 -->|"/api/partner/v1/*"| CorsP["CORS Partenaire (origin: '*', credentials: false)"]
  M4 -->|"Autres routes"| CorsA["CORS App (origin allowlist, credentials: true)"]
  CorsP --> M5["5. compression + json/urlencoded (10mb)"]
  CorsA --> M5
  M5 --> M6["6. sessionMiddleware (Redis scodi:sess:* ou PostgreSQL CustomPGStore)"]
  M6 --> M7["7. securityInspectionMiddleware (sonde SOC non bloquante SQLi/XSS/Traversal)"]
  M7 --> M8["8. Rate Limiters (strictAdmin 5/15m, authLimiter 25/15m, apiLimiter 1000/1m)"]
  M8 --> M9["9. Garde JWT/Session globale + Cache-Control: no-store sur /api*"]
  M9 --> M10["10. Routeur unifié (/api/v1 et /api)\napiTelemetryMiddleware -> idempotencyMiddleware -> 57 modules de routes"]
  M10 --> M11["11. Error Handler global post-routes (masquage 5xx en production)"]
```

### 2.2 Couches internes du serveur
- **Contrôleurs et Routes (`server/routes/`, `server/controllers/`)** : 60 fichiers de routes et 25 contrôleurs couvrant l'intégralité des domaines métier. Double exposition systématique sur `/api/v1/*` (`X-API-Version: v1`) et `/api/*` (`X-API-Version: legacy`).
- **Couche d'accès aux données (`server/db.ts` + `server/storage.ts`)** : Pool `postgres.js` partagé ; `DatabaseStorage` centralise les opérations historiques mais comporte `// @ts-nocheck` en tête de fichier, tandis que les modules récents (e-CITES, Partenaires, Sécurité Terminaux, Centre API, VPS) exécutent directement des requêtes Drizzle/SQL paramétrées `db.execute(sql\`...\`)`.
- **Services transverses (`server/services/` et `server/lib/`)** :
  - `NotificationService` : diffusion simultanée Socket.IO (`user:<id>`) + Firebase FCM natif + Web Push VAPID.
  - `MessagingService` : résolution de contexte multi-domaines et contrôle d'accès aux conversations.
  - `hunterDossierVerification` : validation documentaire par campagne et règles d'auto-validation.
  - `objectStorage` : lecture/écriture transparente `s3://<key>` ou `BYTEA` / Base64.
  - `citesOfficialPdfServer` : génération PDF A4 Recto/Verso CITES côté Node.js.
  - `sigFileParser` et `sigGdalBridge` : import géospatial 18 formats et pont `ogr2ogr` sécurisé (`execFile` sans shell, timeout 25 s).

---

## 3. Modèles de données, Tables, Relations, Clés étrangères et Index

### 3.1 Inventaire global du schéma PostgreSQL (~155 tables et vues)

1. **108 tables/vues déclarées dans `shared/schema.ts`** :
   - *Identité, RBAC et Domaines (12)* : `users`, `super_admins`, `domaines`, `user_domains`, `admin_domains`, `agent_domains`, `agents`, `agent_grades`, `roles_metier`, `affectations`, `export_action_rules`, `theme_systeme`.
   - *Chasse, Permis, Taxes et Carnet (22)* : `hunters`, `guardians`, `hunter_attachments`, `hunter_documents`, `permit_categories`, `permit_category_prices`, `permit_requests`, `permits`, `taxes`, `taxe_especes`, `receipt_registry`, `especes`, `authorized_species`, `hunting_campaigns`, `hunting_campaign_category_periods`, `campagnes`, `hunting_guides`, `guide_hunter_associations`, `hunting_reports`, `hunted_species`, `declaration_especes`, `hunting_activities`.
   - *Armes (3)* : `weapon_types`, `weapon_brands`, `weapon_calibers`.
   - *Amodiataires (6)* : `amodiataires`, `amodiataire_licences`, `zone_amodiation_payments`, `zone_pisteurs`, `amodiataire_habitat_activities`, `amodiataire_socio_investments`.
   - *Infractions et Contentieux (12)* : `infractions`, `proces_verbaux`, `contrevenants`, `contrevenants_infractions`, `agents_verbalisateurs`, `code_infractions`, `code_infraction_items`, `code_infraction_documents`, `code_item_units_config`, `units`, `saisie_groups`, `saisie_items`.
   - *Alertes, Messagerie et Push (7)* : `alerts`, `notifications`, `messages`, `group_messages`, `group_message_reads`, `message_attachment_blobs`, `push_subscriptions`.
   - *SIG et Référentiel Territorial (15)* : `regions`, `region_coordinates`, `departements`, `arrondissements`, `mapping_arr_dept`, `communes`, `localites`, `lieux`, `eco_geographie_zones`, `zones`, `zone_types`, `zone_statuses`, `zone_guides`, `protected_zones`, `protected_zone_types`.
   - *Reboisement (11)* : `pepinieres`, `reforestation_zones`, `reforestation_localites`, `reforestation_nursery_types`, `reforestation_species_categories`, `reforestation_species_catalog`, `reforestation_reports`, `reforestation_production_data`, `reforestation_plants_data`, `reforestation_species_data`, `reforestation_field_data`.
   - *Opérations, Sync et SOC (9)* : `history`, `settings`, `system_settings`, `active_sessions`, `idempotency_keys`, `client_mutations`, `api_telemetry_events`, `system_security_events`, `apk_crash_reports`.
   - *Vues SQL et catalogues PostGIS déclarés à tort comme `pgTable` (11)* : `spatial_ref_sys`, `geometry_columns`, `geography_columns`, `regional_agents_view`, `sector_agents_view`, `all_agents_view`, `users_agents_labels`, `agents_regionaux`, `agents_secteurs`, `agents_regionaux_legacy`, `agents_secteurs_legacy`.

2. **47 tables créées hors `shared/schema.ts` (migrations SQL brutes `0074..0095` ou DDL runtime `CREATE TABLE IF NOT EXISTS`)** :
   - *e-CITES (19 tables)* : `cites_permits`, `cites_permit_items`, `cites_permit_types`, `cites_purpose_codes`, `cites_reference_items`, `cites_species`, `cites_products`, `cites_border_posts`, `cites_signatories`, `cites_applicant_types`, `cites_applicants`, `cites_user_profiles`, `cites_agent_roles`, `cites_attachments`, `cites_events`, `cites_alerts`, `cites_alert_categories`, `cites_settings`, `cites_email_otps`.
   - *API Multi-Partenaires et Facturation (9 tables)* : `api_partner_apps`, `api_partner_keys`, `api_partner_access_logs`, `api_partner_sessions`, `api_partner_devices`, `api_partner_messages`, `api_partner_plans`, `api_payment_methods`, `api_partner_payments`.
   - *Sécurité Terminaux et OTP Auth (6 tables)* : `allowed_client_builds`, `device_security_settings`, `device_security_audit_logs`, `password_reset_tokens`, `email_change_tokens`, `nav_menu_rules`.
   - *Infra, Archives, Dossiers, Chat et SIG (13 tables)* : `vps_infra_config`, `vps_usage_snapshots`, `chasse_archives_historiques`, `chasse_archives_pression_regionale`, `campaign_health_snapshots`, `hunter_dossier_verifications`, `hunter_autovalidation_rules`, `amodiataire_group_messages`, `amodiataire_group_reads`, `sig_work_layers`, `session`, `countries`, `hunting_campaign_periods`.

### 3.2 Diagramme Entité-Relation (Coeur Métier et Plateforme Multi-Partenaires)

```mermaid
erDiagram
  USERS ||--o{ USER_DOMAINS : "habilitations"
  DOMAINES ||--o{ USER_DOMAINS : "couvre"
  USERS ||--o| SUPER_ADMINS : "elevation"
  USERS ||--o| AGENTS : "profil_rh"
  USERS ||--o| HUNTERS : "hunter_id"
  USERS ||--o{ ACTIVE_SESSIONS : "sessions"

  HUNTERS ||--o{ HUNTER_ATTACHMENTS : "pieces_kyc"
  HUNTERS ||--o{ PERMIT_REQUESTS : "depose"
  HUNTERS ||--o{ PERMITS : "titulaire"
  PERMITS ||--o{ TAXES : "quittances"
  PERMITS ||--o{ HUNTING_REPORTS : "rapports"
  HUNTING_REPORTS ||--o{ HUNTED_SPECIES : "lignes"
  HUNTERS ||--o{ HUNTING_ACTIVITIES : "prelevements"

  CITES_APPLICANTS ||--o{ CITES_PERMITS : "demande"
  CITES_PERMITS ||--o{ CITES_PERMIT_ITEMS : "specimens"
  CITES_PERMITS ||--o{ CITES_EVENTS : "journal"
  CITES_BORDER_POSTS ||--o{ CITES_PERMITS : "visa_case_14"

  API_PARTNER_APPS ||--o{ API_PARTNER_KEYS : "app_id (CASCADE)"
  API_PARTNER_KEYS ||--o{ API_PARTNER_SESSIONS : "key_id (CASCADE)"
  API_PARTNER_KEYS ||--o{ API_PARTNER_DEVICES : "key_id (CASCADE)"
  API_PARTNER_KEYS ||--o{ API_PARTNER_MESSAGES : "key_id (CASCADE)"
  API_PARTNER_KEYS ||--o{ API_PARTNER_PAYMENTS : "key_id (CASCADE)"
  API_PARTNER_APPS ||--o{ API_PARTNER_PAYMENTS : "app_id (CASCADE)"
  API_PARTNER_APPS ||--o{ API_PARTNER_ACCESS_LOGS : "trace_audit"
```

### 3.3 Audit des clés étrangères et intégrité référentielle
- **Clés étrangères bien configurées** : Le sous-système API Partenaires (`api_partner_keys`, `api_partner_sessions`, `api_partner_devices`, `api_partner_messages`, `api_partner_payments`) et le module e-CITES (`0094_cites_permits_module.sql`) définissent proprement leurs clés étrangères `REFERENCES ... ON DELETE CASCADE`.
- **Déficit majeur sur le schéma historique (`shared/schema.ts`)** : Seulement **46 FK** sur 108 tables. Des relations critiques sont dépourvues de contrainte FK SQL (`permits.hunter_id`, `taxes.hunter_id`, `taxes.permit_id`, `permit_requests.hunter_id`, `hunting_reports.hunter_id`, `hunted_species.report_id`, `declaration_especes.hunter_id`, `hunting_activities.hunter_id`, `messages.sender_id`, `notifications.alert_id`, et les 6 tables `amodiataires*`).
- **Conséquence vérifiée** : Les suppressions applicatives dans `storage.deleteUser` et `storage.deleteHunter` (exécutées hors transaction SQL !) peuvent laisser des enregistrements orphelins ou échouer à mi-parcours sur `hunter_documents_hunter_id_fkey` après avoir déjà détruit les taxes et demandes associées.

### 3.4 Audit des index SQL
- **Existant solide** : 227 index créés dans les migrations et scripts `deploy/sql/04_perf_lot1_indexes.sql` et `06_scale_5000_indexes.sql` (`CREATE INDEX CONCURRENTLY`), incluant des index GIST PostGIS (`regions`, `departements`, `zones`, `protected_zones`, `localites`), des index partiels (`active_sessions`, `api_partner_payments` anti-réutilisation de référence) et des index fonctionnels (`lower(username)`, `lower(email)`).
- **7 index manquants vérifiés sur colonnes chaudes** : `messages(parent_message_id)`, `group_message_reads(message_id)`, `notifications(alert_id)`, `permits(category_id)`, `history(entity_type, entity_id)`, `users(hunter_id)`, `agents(user_id)` + absence d'index trigrammes `pg_trgm` malgré 89 clauses `ILIKE '%...%'`.
- **5 doublons d'index à nettoyer** : index GIST/B-Tree redondants sur `regions`, `departements`, `zones`, `protected_zones` et `session`.

---

## 4. Architecture Multi-Partenaires, Isolation, Clés, Sessions et Facturation

### 4.1 Modèle d'autorisation à 3 niveaux et intersection des droits
Chaque requête sur `/api/partner/v1/catalog`, `/api/partner/v1/data/:moduleKey` ou `/api/partner/v1/media/:moduleKey/:recordRef` évalue dans l'ordre :
1. **Validation de la clé API** : calcul `SHA-256` (`hashPartnerApiKey`) -> jointure `api_partner_keys INNER JOIN api_partner_apps` -> rejet immédiat si `key_status !== 'active'`, `app_status !== 'active'` ou mode maintenance actif.
2. **Contrôle d'accès contact / session / appareil** (si `allowed_phones` non vide ou `require_device_approval = true`) :
   - Vérification de `X-Partner-Phone` dans la liste blanche normalisée (`isPhoneInAllowedList`).
   - Vérification en temps constant (`crypto.timingSafeEqual`) du jeton `X-Partner-Session` (`psess_...`) dans `api_partner_sessions` (garantissant **1 seule session active par personne**).
   - Si `require_device_approval = true`, vérification que le couple `(key_id, phone_normalized/alias, device_id)` a le statut `approved` dans `api_partner_devices`.
3. **Contrôle de facturation (`evaluateKeyBillingAccess`)** :
   - Mode `exempt` : vérifie `expires_at > NOW()`.
   - Mode `paid` : exige `subscription_status === 'active'` ET `expires_at > NOW()` (sinon HTTP `402` avec état du paiement en attente éventuel).
4. **Quota de débit distribué** : `Math.min(app.rate_limit_per_min, policy.globalMaxRateLimitPerMin)` vérifié via script Lua Redis `checkDistributedRateLimit('partner:key:' + keyId)` (repli mémoire si Redis absent).
5. **Intersection stricte à 3 niveaux (`App ∩ User ∩ SuperAdminRestrictions`)** :
   - **Niveau 1 (Domaine)** : `mod.domain` doit figurer dans `app.allowed_domains` ET (si contexte utilisateur Bearer actif) dans les domaines actifs de l'utilisateur (`checkUserEffectiveDomainAccess`).
   - **Niveau 2 (Module / Table)** : `app.permissions[mod.key].read === true`, et pour les tables dynamiques, exclusion stricte de `FORBIDDEN_CATALOG_TABLES` + validation contre `information_schema.columns`.
   - **Niveau 3 (Champs)** : `resolveEffectiveFields` retire systématiquement tout champ figurant dans `policy.globalBlockedFields` (`password`, `idNumber`, `phone`, `email`, `address` par défaut) ou `app.superadmin_restrictions.blockedFields`, ainsi que `FORBIDDEN_CATALOG_COLUMNS`.

### 4.2 Vérification de l'isolation entre partenaires (`Partenaire A` vs `Partenaire B`)

| Ressource / Endpoint | Isolation Partenaire A vs Partenaire B | Isolation entre 2 contacts d'une MÊME clé | Verdict et observations |
|---|---|---|---|
| Administration `/api/superadmin/api-center/partners/*` | **Totale** (réservé SuperAdmin vérifié en DB) | N/A | Aucun partenaire ne peut appeler ces routes. |
| Paiements et facturation (`/billing/status`, `/billing/proofs`) | **Totale** (`WHERE key_id = ctx.keyId`) | Partagée à l'échelle de la clé | Un partenaire ne peut jamais lire ni modifier les paiements d'un autre partenaire. |
| Fils de messagerie support (`/messages`, `/messages/read`) | **Totale entre clés** (`WHERE key_id = ctx.keyId`) | **Faible / Usurpable** | Entre deux partenaires distincts : 100 % isolé. Sur une même clé partagée : absence d'OTP/secret individuel permettant à un contact d'envoyer l'identifiant d'un collègue dans `/session/connect` ou `X-Partner-Phone`. |
| Sessions et appareils (`/session/*`) | **Totale entre clés** (`key_id = ctx.keyId`) | **Défectueuse sur `/disconnect` et `/offline`** | `/session/disconnect` et `/session/offline` acceptent de fermer la session d'un identifiant de la même clé même sans présenter le `sessionToken` actif. |
| Lecture des données métier (`/data/:moduleKey`, `/media/*`) | **Filtrée par périmètre (lecture seule du référentiel national)** | Identique à la clé (+ `hunterUserScope` si JWT chasseur) | La passerelle expose des données institutionnelles SCODI en lecture seule selon les droits de l'application ; il n'existe pas de cloisonnement géographique (`allowedRegions`) par partenaire. |

### 4.3 Révocation, suppression et journal des accès
- **Révocation** : `POST /api/superadmin/api-center/partners/keys/:id/revoke` passe `status = 'revoked'`. Comme `authenticatePartnerKey` interroge `api_partner_keys` à chaque appel sans cache intermédiaire, **l'effet est instantané (0 ms de fenêtre résiduelle)**. *À compléter : supprimer simultanément les entrées de `api_partner_sessions` pour mettre à jour l'indicateur « En ligne ».*
- **Suppression** : `DELETE /keys/:id` impose que la clé soit préalablement `revoked`. Les lignes de `api_partner_access_logs` n'ont pas de `ON DELETE CASCADE` vers `api_partner_keys`, ce qui **préserve intégralement la piste d'audit historique** après suppression de la clé.

---

## 5. Transactions, Verrouillage optimiste et Cache

- **Transactions PostgreSQL (`db.transaction`)** : Utilisées de façon exemplaire dans `approvePartnerPaymentAndExtendKey` (`SELECT ... FOR UPDATE` sur le paiement et la clé), `agents.controller.ts`, `affectations.controller.ts`, `layerTables.routes.ts`, `superadmin-database.routes.ts` et `reboisement` (`storage.ts`), mais **manquantes** dans `storage.deleteUser`, `storage.deleteHunter` et `POST /api/partner/v1/billing/proofs`.
- **Verrouillage optimiste (`optimisticLock.ts`)** : Bien que 9 tables possèdent une colonne `version` (migration `0076`), seules **5** l'appliquent côté serveur (`hunters`, `permits`, `infractions`, `reforestation_reports`, `messages`). Les 4 tables `permit_requests`, `alerts`, `hunting_reports` et `declaration_especes` doivent être câblées.

---

## 6. Protection des données personnelles et conformité RGPD / CDP Sénégal

Le traitement de données personnelles par SYSCoDi relève de la **Loi sénégalaise n° 2008-12 du 25 janvier 2008** (Commission de Protection des Données Personnelles - CDP) et des standards **RGPD** (notamment pour les chasseurs touristes européens et opérateurs internationaux e-CITES).

### 6.1 Données à caractère personnel et sensibles traitées
- **Identité et KYC** : Nom, prénom, date de naissance, nationalité, profession, téléphone, e-mail, adresse, numéros et scans CNI/passeport, permis de port d'arme, photo portrait (`users`, `hunters`, `hunter_attachments`, `hunter_documents`, `guardians`, `cites_applicants`).
- **Données judiciaires/contentieuses et biométriques** : Table `contrevenants` (infractions, PV, `piece_identite` BYTEA, et colonne `donnees_biometriques` BYTEA dans `shared/schema.ts:1253`).
- **Géolocalisation** : Coordonnées GPS temps réel des agents (`users.agent_lat/lon`, `active_sessions.lat/lon`) et géolocalisation des alertes et prélèvements.
- **Traces techniques** : Adresses IP, `User-Agent`, `device_uuid` Widevine/`MACHINE_ID`, journaux SOC et accès partenaires.

### 6.2 État de conformité vérifié dans le code et écarts à combler

1. **Minimisation par défaut sur l'API Partenaires (Conforme)** : `DEFAULT_SECURITY_POLICY.globalBlockedFields` bloque nativement `password`, `idNumber`, `phone`, `email`, `address` et marque les colonnes sensibles dans le catalogue dynamique.
2. **Sécurité des secrets d'authentification (Conforme)** : Mots de passe hachés bcrypt, codes OTP hachés `HMAC-SHA256`, coffres AES-256-GCM pour secrets partenaires et VPS, purge locale `wipeCarnetOfflineData` à la déconnexion mobile.
3. **Traçabilité du consentement et mentions légales (Manquant)** : Aucune table ou colonne d'horodatage d'acceptation des conditions/politique de confidentialité lors de l'auto-inscription (`/register` Chasse et `/cites-login` e-CITES).
4. **Droit d'accès, de portabilité et d'effacement/anonymisation (Incomplet)** :
   - Aucun endpoint self-service d'export des données personnelles (`/api/auth/me/export`).
   - Les suppressions administratives (`deleteUser` / `deleteHunter`) ne sont ni atomiques ni anonymisantes pour les archives légales (permis, quittances fiscales, CITES, PV) et n'effacent pas les objets S3 associés.
5. **Politiques de rétention et purges automatiques (Partiel)** :
   - Purges actives : `session` (60 min), `idempotency_keys` (72 h), `active_sessions` inactives (30 j), `api_telemetry_events` (30 j).
   - Purges automatiques **manquantes** : `api_partner_access_logs` (`auditRetentionDays` non exécuté), `password_reset_tokens` / `email_change_tokens` expirés, `apk_crash_reports`, `system_security_events`.
6. **Chiffrement au repos et journalisation (À renforcer)** :
   - Vérifier/supprimer la colonne `contrevenants.donnees_biometriques` si inutilisée (aucun traitement biométrique actif constaté dans le code, sa simple présence crée une obligation déclarative lourde auprès de la CDP).
   - Activer le chiffrement serveur S3 (`ServerSideEncryption: 'AES256'`) dans `objectStorage.ts` et masquer systématiquement `?token=` dans le logger HTTP (`server/index.ts:534`).
