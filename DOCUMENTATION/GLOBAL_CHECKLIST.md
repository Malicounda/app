# DOCUMENT 9 - GLOBAL CHECKLIST (SYNTHÈSE ET CHECKLIST OPÉRATIONNELLE) - SYSCoDi

Ce document regroupe le tableau de synthèse général par domaine (Phase 5) et la checklist opérationnelle complète ordonnée selon la séquence de renforcement adaptée aux risques réellement constatés dans le code (Phase 6).

---

## 1. Tableau de synthèse générale de l'audit

| Domaine | État actuel | Problème principal constaté | Priorité | Action prioritaire |
|---|---|---|---|---|
| **Sécurité** | Audité - Fondations avancées (OTP HMAC, session unique, terminaux SHA-256, SOC), mais **5 failles critiques** identifiées | Mass Assignment `isSuperAdmin` (`PUT /api/users/:id`), Path Traversal (`uploadsPath.ts` / `alerts` / `messages`), IDOR sur pièces chasseurs, exposition de `GET /api/auth/active-sessions`, contournement de `token_version` sur Bearer JWT, XSS `MapComponent` sans CSP, route `POST /api/users/login` hors rate-limit | **Critique** | Appliquer le lot P0 de correctifs serveur (schéma Zod strict, confinement `uploads`, garde propriété `hunterId`, RBAC `active-sessions`, validation unifiée `token_version`, suppression `/users/login`, échappement HTML popups) |
| **API** | Audité - `500+` endpoints (`/api/v1` + `/api` + `/api/partner/v1`), idempotence 72h, gouvernance partenaire 3 niveaux | 5 routes Express masquées par ordre de déclaration ; gardes RBAC manquantes sur `permit-requests`, `zones`, `statuses`, `species`, `themes` ; usurpation/déconnexion inter-contacts sur une clé partenaire partagée ; `docs/openapi.yaml` obsolète (40 routes) | **Critique / Élevée** | Réordonner les 5 routes Express, rétablir les middlewares `isAdmin` / `isAdminAgentOrSubAgent`, exiger `sessionToken` et durcir l'accès multi-contacts partenaire, régénérer la spécification OpenAPI |
| **Base de données** | Audité - ~155 tables/vues PostgreSQL/PostGIS, PgBouncer, index `CONCURRENTLY` (`04`/`06`) | Dérive de schéma (**47 tables** et 9 colonnes `users` hors `shared/schema.ts`), `// @ts-nocheck` sur `storage.ts`, suppressions `deleteUser`/`deleteHunter` hors transaction, 46 FK seulement, 7 index FK chauds manquants, 4 tables avec colonne `version` sans check 409 | **Élevée** | Synchroniser `shared/schema.ts`, encapsuler les suppressions dans `db.transaction`, déployer les 7 index `CONCURRENTLY`, activer les 4 verrous optimistes restants et appliquer `statement_timeout` sur le rôle `scodi_app` |
| **Frontend** | Audité - 470 fichiers `client/src/`, 85 pages lazy, routeur opaque `/c/<uuid>`, offline IndexedDB v7, 3 APK + Desktop Electron | Double menu latéral `Sidebar.tsx:960` pour 4 sous-rôles ; absence d'`AlertDialog` sur actions critiques UI Partenaires ; double pipeline documents chasseurs ; bug `MobileBackButtonHandler` ; 4 clients HTTP avec 401 divergent ; `.bg-red-600` rendu turquoise en thème sombre | **Élevée** | Corriger `Sidebar.tsx:960` et `App.tsx:1774`, ajouter les `AlertDialog` de confirmation, unifier `/api/attachments/*`, propager `sessionExpired` dans `authenticatedFetch` et corriger `darkSuperAdmin.css:313` |
| **Performance** | Audité - WebP uploads, 29 tables virtualisées, Gzip statique, Redis, PgBouncer | `1,81 Mo` de polices `material-icons` mortes ; `index.js` initial à `762,6 Ko` (`core-js/stable`) ; jointure PostGIS non indexée + `md5(photo_data)` sur `hunting-activities` ; boucles N+1 ; pollings `3s-10s` ; 7 `TtlCache` locaux non partagés ; 5 appels externes sans timeout | **Moyenne à Élevée** | Supprimer `material-icons` et `core-js/stable`, ajouter Brotli `.br`, optimiser les requêtes SQL/PostGIS, conditionner les `useQuery` par onglet, virtualiser les journaux SOC/APK et ajouter les timeouts externes |
| **Infrastructure** | Audité - CI GitHub Actions (tests + Gitleaks), déploiement atomique symlink, backups `pg_dump` vérifiés | `Dockerfile` n'exécute pas `build:client` ; `deploy-ci-release.sh` ne redémarre pas `scodi-worker` et inspecte `/var/log/nginx/access.log` au lieu de `scodi_access.log` (watchdog 5xx aveugle) ; regex Nginx OTA sans `cites` ; absence de rolling restart et de CDN | **Élevée** | Corriger `Dockerfile`, aligner le chemin de log Nginx du watchdog 5xx, redémarrer `scodi-worker` et implémenter le redémarrage progressif instance par instance |
| **RGPD / CDP** | Audité - Minimisation PII native sur API Partenaires, OTP hachés, purge locale Carnet au logout | Absence de traçabilité du consentement à l'inscription, pas d'endpoint `/api/auth/me/export`, pas de procédure d'anonymisation + purge S3, `auditRetentionDays` non exécuté en cron, colonne inutilisée `contrevenants.donnees_biometriques`, `?token=` possible dans les logs | **Moyenne** | Tracer le consentement à l'inscription, créer l'export personnel, automatiser les purges de rétention en cron, masquer `?token=` dans les logs et retirer `donnees_biometriques` si vide |

---

## 2. Checklist opérationnelle de renforcement (ordonnée par criticité réelle)

### Étape 1 - Failles de sécurité critiques (P0 - Immédiat)
- [x] **1.1** Omettre `isSuperAdmin`, `hunterId`, `active`, `activeSessionId` et `createdByUserId` de `insertUserSchema` dans `shared/schema.ts` et recompiler `shared` (`role` conservé pour la compatibilité de création d'agents par administrateur, filtré strictement sur les routes).
- [x] **1.2** Durcir `PUT /api/users/:id` (`server/routes/users.routes.ts`) contre le Mass Assignment (rejet des champs de privilège/statut/rattachement pour tout non-admin/non-superadmin + liste noire `FORBIDDEN_UPDATE_KEYS`), et préparer le trigger SQL durci `prevent_update_protected_users()` dans `deploy/sql/07_audit_security_and_perf_indexes.sql` (à exécuter en production via `db-migrate.yml`).
- [x] **1.3** Confiner strictement `resolveAttachmentFilePath` (`server/lib/uploadsPath.ts`) et `readMessageAttachment` (`server/lib/messageAttachmentStorage.ts`) : rejet des chemins absolus hors racines autorisées, `\0`, `..`, validation stricte `isValidAttachmentKey` dans `GET /api/alerts/attachment/:key` et `POST /api/messages` (`offlineAttachment.attachId`).
- [x] **1.4** Sécuriser `/uploads/*` (`server/index.ts`) : confinement strict `path.resolve`, suppression du paramètre `?mime=` contrôlé par le client, ajout `X-Content-Type-Options: nosniff` et téléchargement forcé (`attachment`) pour `.html`, `.htm`, `.svg`, `.js`, `.mjs`, `.xml`, `.xhtml` (compatible avec les `<img>` publics Web/APK).
- [x] **1.5** Protéger `GET /api/auth/active-sessions`, `POST /active-sessions/bulk-delete` et `DELETE /active-sessions/:id` (`server/routes/auth.routes.ts` et `auth.controller.ts`) par `isAdmin` / `isSuperAdmin` et retirer `session_token` brut de la réponse JSON.
- [x] **1.6** Supprimer la route doublon non protégée `POST /api/users/login` (`server/routes/users.routes.ts`).

### Étape 2 - Isolation des données, autorisations RBAC et sécurité Multi-Partenaires (P0/P1)
- [x] **2.1** Ajouter un garde d'autorisation propriétaire/guide associé/staff (`canAccessHunterRecord` / `canAccessHunterDocuments`) sur tous les endpoints `/api/attachments/:hunterId*` et `/api/hunter-documents/:hunterId*`, avec liste blanche MIME inline et `nosniff`.
- [x] **2.2** Vérifier l'appartenance au groupe cible (expéditeur, admin ou rôle/région cible) + liste blanche MIME inline + `nosniff` sur `GET /api/messages/group/:id/attachment`.
- [x] **2.3** Unifier `server/src/middleware/roles.ts` avec `server/routes/middlewares/auth.middleware.ts` afin que `isSuperAdmin` soit reconnu partout sur les gardes staff sans dépendre de `users.role === 'admin'`.
- [x] **2.4** Ajouter les middlewares RBAC manquants sur :
  - [x] `server/routes/permit-requests.routes.ts` (scoping `GET /` par `hunterId` pour les non-staff, `isAdminAgentOrSubAgent` sur `process`, `approve`, `reject`, `reexamine`, `deliver`, `bulk-approve`, `bulk-reject`, protection `DELETE /:requestId`).
  - [x] `server/routes/zones.routes.ts` (`isAuthenticated` + `isAdmin` sur `POST /`, `PUT /:id`, `POST /import`, `POST /import-shapefile`, `DELETE /:id`).
  - [x] `server/routes/index.ts` (`isAdmin` sur `PUT /regions/statuses` et `PUT /statuses/regions/:idOrName`, `isAdminAgentOrSubAgent` sur `departements`/`communes`/`arrondissements`).
  - [x] `server/routes/species.routes.ts` (`isAdmin` sur `POST`, `PUT`, `DELETE`).
  - [x] `server/routes/themes.routes.ts` (`isAdmin` sur `GET /`, `POST`, `DELETE`).
- [x] **2.5** Unifier la validation JWT (`verifyActiveSessionForUser` + `token_version` + vérification compte actif/non suspendu) entre `server/index.ts`, `auth.middleware.ts`, `partner-gateway.routes.ts` (`resolveOptionalUserContext`) et `socketAuth.ts`.
- [x] **2.6** Durcir la passerelle `/api/partner/v1/*` :
  - [x] Exiger un `sessionToken` valide sur `POST /session/disconnect` et `POST /session/offline` (401 si absent).
  - [x] Supprimer le matching téléphonique flou par suffixe 7 chiffres dans `resolveMatchedAllowedIdentifier`.
  - [ ] Ajouter une option d'authentification individuelle par contact (OTP e-mail à la connexion d'un nouvel appareil) pour les clés multi-contacts (évolution fonctionnelle Phase 2).
  - [x] Purger `api_partner_sessions` lors de `POST /keys/:id/revoke`.
  - [x] Tracer `GET /keys/:id/secret` dans `system_security_events` (`PARTNER_KEY_VAULT_SECRET_REVEALED`). (La séparation `PARTNER_KEY_VAULT_SECRET` reste une opération de variables d'environnement VPS).
  - [x] Compléter `FORBIDDEN_CATALOG_TABLES` (+18 tables sensibles) et `FORBIDDEN_CATALOG_COLUMNS` (+8 colonnes sensibles).
- [x] **2.7** Échapper systématiquement le HTML dans les popups `MapComponent.tsx` (suppression des `onclick` inline au profit de `data-*` + `popupopen`), restreindre `Content-Disposition: inline` aux types images raster/PDF sûrs et sandboxing SVG sur `amodiataires.routes.ts`. (Activation progressive d'une CSP globale en `Report-Only` recommandée en Phase 2 après vérification des scripts tiers).

### Étape 3 - Fiabilité des API et protection réseau (P1)
- [x] **3.1** Réordonner les routes Express masquées (`/taxes/usage`, `/users/regions-zones`, `/roles-metier/default`, `/history/user/:userId`) avant les paramètres dynamiques `/:id`.
- [x] **3.2** Supprimer le premier error-handler pré-routes (`server/index.ts`) et protéger/retirer les 3 routes de debug/test (`permits/debug/count` -> `isAdmin`, `stats/debug/regions` -> `isAdmin`, `infractions/test-resolve` supprimée).
- [x] **3.3** Nettoyer le cron 30 min de `server/index.ts` (suppression du bruit de log sur le script optionnel absent `scripts/auto-approve-declarations.ts`).
- [x] **3.4** Ajouter un rate-limit distribué par IP (`30 req/min/IP`) sur les clés partenaires invalides (`partner:invalid-key`) et `/session/connect` (`partner:connect`).
- [x] **3.5** Ajouter des timeouts explicites (`AbortSignal.timeout`) sur `api.speciesplus.net` (15 s), `/api/sig-workbench/tile-proxy` (10 s) et WebPush (10 s).
- [x] **3.6** Propager l'événement global `sessionExpired` sur les réponses `401` dans `client/src/lib/authenticatedFetch.ts`.

### Étape 4 - Intégrité et cohérence de la base de données (P1/P2)
- [ ] **4.1** Appliquer `ALTER ROLE scodi_app SET statement_timeout = '30s'` et `idle_in_transaction_session_timeout = '60s'` côté PostgreSQL (opération DBA VPS).
- [x] **4.2** Préparer l'index unique partiel `ON api_partner_payments(key_id) WHERE status = 'pending_review'` dans `deploy/sql/07_audit_security_and_perf_indexes.sql` (prêt pour exécution production via `db-migrate.yml`).
- [ ] **4.3** Encapsuler `storage.deleteUser` et `storage.deleteHunter` dans `db.transaction(...)` avec gestion explicite des tables dépendantes et nettoyage des objets S3 après validation (chantier Phase 2).
- [ ] **4.4** Activer le contrôle de verrouillage optimiste (`extractExpectedVersion` / `sendVersionConflict`) sur les 4 tables dotées de `version` non encore contrôlées (`permit_requests`, `alerts`, `hunting_reports`, `declaration_especes`) (chantier Phase 2).
- [ ] **4.5** Aligner `shared/schema.ts` avec les 47 tables SQL/runtime et les 9 colonnes `users` récentes, supprimer les 6 `pgEnum` dupliqués et retirer progressivement `// @ts-nocheck` de `server/storage.ts` et `users.routes.ts` (chantier Phase 2).
- [ ] **4.6** Auditer les lignes orphelines en lecture seule puis ajouter progressivement les contraintes `FOREIGN KEY ... NOT VALID` + `VALIDATE CONSTRAINT` sur les tables métier principales (chantier Phase 2).

### Étape 5 - Correction des bugs fonctionnels et convergence documentaire chasseurs (P1)
- [x] **5.1** Corriger la condition de rôle dans `client/src/components/layout/Sidebar.tsx` pour supprimer le double menu sur `sous-secteur`, `brigade`, `triage` et `poste-control`.
- [x] **5.2** Corriger l'appel `getHomePage(...)` dans `MobileBackButtonHandler` (`client/src/App.tsx`) et placer `/permit-simple` sous `ProtectedRoute`.
- [ ] **5.3** Unifier les 3 derniers écrans frontend utilisant `/api/hunter-documents/*` (`DemandePermisChasse.tsx`, `PermitRequestReception.tsx`, `Hunter/Dashboard.tsx`) vers `/api/attachments/*` avec lecture de repli serveur (les deux endpoints sont désormais sécurisés par contrôle d'accès propriétaire/staff ; la convergence complète reste en Phase 2).
- [x] **5.4** Ajouter un lien d'accès direct vers `/reboisement/reports` (en `<button type="button">` sémantique) sur `ReforestationDepartementDashboard.tsx`.

### Étape 6 - Optimisation des performances Frontend, SQL et Cache (P2)
- [x] **6.1** Supprimer `@import 'material-icons/iconfont/material-icons.css'` (`client/src/index.css`) (**gain vérifié au build : 0 fichier `material-icons` dans `client/dist`, `-1,81 Mo`**).
- [x] **6.2** Retirer `import 'core-js/stable'` et les polyfills IE9/IE11 de `client/src/polyfills.ts` et affiner `manualChunks` (`vendor-react`, `vendor-query`, `vendor-motion`, `maplibre-gl`) dans `client/vite.simple.config.ts` (**résultat vérifié : `index.js` passé de `762,6 Ko` à `520,42 Ko` / `160,82 Ko` gzip, soit `-242,2 Ko` / `-31,8 %`**).
- [x] **6.3** Ajouter la pré-compression Brotli (`.br`, niveau 11) dans `scripts/prerender-seo.mjs` (**vérifié : 175 fichiers `.br` + 175 fichiers `.gz` générés**).
- [x] **6.4** Créer le script `deploy/sql/07_audit_security_and_perf_indexes.sql` (`CREATE INDEX CONCURRENTLY`) pour les 7 index FK manquants (`messages.parent_message_id`, `group_message_reads.message_id`, `notifications.alert_id`, `permits.category_id`, `history(entity_type, entity_id)`, `users.hunter_id`, `agents.user_id`) (prêt pour exécution production via `db-migrate.yml`).
- [ ] **6.5** Réécrire la jointure spatiale et supprimer `md5(photo_data)` sur `hunting-activities.routes.ts`, mettre en cache `protectedZones.controller.ts` et éliminer les boucles N+1 (`cites`, `localites`, `messages`, `alerts`) (chantier Phase 2).
- [ ] **6.6** Remplacer les 6 appels directs à `bcryptjs` par `server/lib/passwordHash.ts` (`bcrypt` natif non bloquant) (chantier Phase 2).
- [x] **6.7** Conditionner les 9 `useQuery` d'onglets par `enabled: activeTab === ...` et le `refetchInterval` de `overviewQuery` dans `ApiCenterPage.tsx`. (Invalideur Redis Pub/Sub des `TtlCache` en Phase 2).
- [ ] **6.8** Étendre `useVirtualTableWindow` + `table-fixed` à `SecurityEventsJournal.tsx`, `ApkHistoryPage.tsx`, `ApkDiagnosticsTab.tsx`, `PartnerApiAccountsTab.tsx` et aux tables `Sector*` (chantier Phase 2).

### Étape 7 - Amélioration de l'expérience utilisateur, Design System et Accessibilité (P2)
- [x] **7.1** Ajouter des modales de confirmation `Dialog` SCODI dans `PartnerApiControlTab.tsx` (suppression d'application, révocation de clé active), `PartnerApiBillingSection.tsx` (validation paiement) et `PartnerApiAccountsTab.tsx` (déconnexion forcée de session).
- [x] **7.2** Remplacer les appels natifs `alert()` (`AgentDefaultPage.tsx`, `AdminHistory.tsx`) par `sonner` `toast.error()`, corriger les tirets longs (`—`/`–`) et les esperluettes (`&`) repérés (`WebStealthGate`, `ChasseSynthesisBoard`, `CarnetDesignerPanel`, `offlineSessionUnlock`, `client/index.html`, `NationalOverviewSection`, `TerritoryDashboardView`).
- [x] **7.3** Corriger `.bg-red-600.text-white` dans `client/src/styles/darkSuperAdmin.css` (les boutons destructifs restent rouge `#b91c1c` au lieu de turquoise `#29a195`).
- [ ] **7.4** Ajouter un composant `<TableSkeleton />` sur les tableaux principaux, un lien d'évitement clavier et les attributs `aria-label` / `<Label>` manquants sur les écrans de connexion secondaires (chantier Phase 2).

### Étape 8 - Optimisation de l'infrastructure et du pipeline CI/CD (P1/P2)
- [x] **8.1** Corriger `Dockerfile` (exécuter `npm run build:client` + `npm prune --omit=dev`, copier uniquement les artefacts nécessaires en stage `runner` et ajouter `HEALTHCHECK`).
- [x] **8.2** Corriger `deploy/scripts/deploy-ci-release.sh` et `check-5xx-and-rollback.sh` : pointer vers `/var/log/nginx/scodi_access.log`, vérifier `/api/v1/health/ready` (fallback `/api/v1/health`) et redémarrer `scodi-worker.service` lors des déploiements API. (Rolling restart multi-instances en Phase 2).
- [x] **8.3** Ajouter `cites` dans la règle Nginx `^/ota/(alerte|chasse|cites)/manifest\.json$` (`deploy/nginx/scodi.conf.example` et `scodi-scale.conf.example`).
- [ ] **8.4** Réutiliser l'artefact compilé de Staging pour le job Production dans `.github/workflows/deploy.yml` et évaluer un CDN frontal pour `/assets/*` et `/ota/bundles/*` (chantier Phase 2).

### Étape 9 - Monitoring, Observabilité et Conformité RGPD / CDP (P2)
- [x] **9.1** Masquer automatiquement `?token=...` dans les journaux de requêtes HTTP (`server/index.ts`) et dans les journaux d'accès partenaires (`server/routes/partner-gateway.routes.ts`). (Refonte `server/utils/logger.ts` en JSON structuré + `AsyncLocalStorage` en Phase 2).
- [ ] **9.2** Ajouter un échantillonnage configurable sur les événements `2xx` rapides dans `apiTelemetryMiddleware` (chantier Phase 2).
- [x] **9.3** Câbler dans le cron de maintenance (`server/index.ts`) la purge automatique de `api_partner_access_logs` (selon `auditRetentionDays`) et des jetons expirés/consommés (`password_reset_tokens`, `email_change_tokens` > 7 jours).
- [ ] **9.4** Ajouter l'enregistrement horodaté du consentement lors de l'auto-inscription, créer un endpoint `GET /api/auth/me/export` et auditer `contrevenants.donnees_biometriques` (chantier Phase 2).

### Étape 10 - Documentation, Hygiène des dépendances et Maintenance (P3)
- [x] **10.1** Ajouter `*.bak` dans `.gitignore` et supprimer les 19 fichiers morts et scripts résiduels confirmés zéro-référence (`_patch_*` dans `client/src/`, `schema-fixed.ts`, `permit-requests-simple.routes.ts`, `server/src/controllers/weapons.controller.ts`, `client/src/index.tsx`, `client/src/lib/axios.ts`, `use-toast.ts/tsx`, `HunterDocumentsTab.tsx`, `Taxes_backup.tsx`, `Taxes_fixed.tsx`, `CarteGC_fixed.tsx`, `AlertePage.tsx`, `AgentsSecteur.tsx`, `HunterDetailsWithDocuments.tsx`).
- [ ] **10.2** Aligner les versions entre workspaces et désinstaller les paquets npm inutilisés (`material-icons`, `axios`, `react-router-dom`, etc.) lors d'une fenêtre dédiée `package-lock.json` (chantier Phase 2).
- [ ] **10.3** Mettre à jour `docs/openapi.yaml`, `docs/API.md` et `Cle API_use/GUIDE_UTILISATION_CLES_API.md` (chantier Phase 2).
