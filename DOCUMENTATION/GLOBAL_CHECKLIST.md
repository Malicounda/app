# DOCUMENT 9 - GLOBAL CHECKLIST (SYNTHÈSE ET CHECKLIST OPÉRATIONNELLE) - SYSCoDi

Ce document regroupe le tableau de synthèse général par domaine (Phase 5) et la checklist opérationnelle complète ordonnée selon la séquence de renforcement adaptée aux risques réellement constatés dans le code (Phase 6).

---

## 1. Tableau de synthèse générale (Post-correctifs chirurgicaux)

| Domaine | État actuel | Constat initial et travaux restants | Priorité restante | Action suivante |
|---|---|---|---|---|
| **Sécurité** | **Durci (P0/P1 corrigés et testés)** - 5 failles critiques et 6 failles élevées fermées, 200/200 tests Jest | Mass Assignment, Path Traversal, IDOR pièces chasseurs, `active-sessions`, bypass `token_version`, XSS `MapComponent` et `/users/login` **corrigés**. Reste CSP progressive et `PARTNER_KEY_VAULT_SECRET` dédié VPS | **Moyenne** (Phase 2) | Déployer le lot, exécuter `07_audit_security_and_perf_indexes.sql` (trigger SQL), séparer `PARTNER_KEY_VAULT_SECRET` et activer CSP `Report-Only` |
| **API** | **Durci** - 4 routes Express démasquées, RBAC rétabli, passerelle partenaire verrouillée | Gardes RBAC (`permit-requests`, `zones`, `statuses`, `species`, `themes`) et `sessionToken` partenaire **corrigés**. Reste l'option OTP par contact partenaire et la mise à jour complète de `docs/openapi.yaml` | **Moyenne** (Phase 2) | Ajouter OTP par contact partenaire multi-utilisateurs si requis et enrichir `docs/openapi.yaml` |
| **Base de données** | **Prêt à migrer** - Script `07_audit_security_and_perf_indexes.sql` prêt | 7 index FK `CONCURRENTLY` + index unique paiements + trigger SQL prêts. Reste l'exécution `db-migrate.yml`, `statement_timeout` sur `scodi_app`, transactions `deleteUser`/`deleteHunter` et alignement `shared/schema.ts` | **Élevée** (DBA / Phase 2) | Lancer `db-migrate.yml` (`07_audit_security_and_perf_indexes.sql`), poser `statement_timeout` et aligner `shared/schema.ts` |
| **Frontend** | **Stabilisé** - Bugs critiques UI/Mobile corrigés, confirmations SCODI ajoutées | Double menu `Sidebar`, `MobileBackButtonHandler`, `/permit-simple`, `.bg-red-600`, 401 `authenticatedFetch`, modales confirmation Partenaires et accès `/reboisement/reports` **corrigés**. Reste convergence 3 écrans `/api/attachments/*` et `<TableSkeleton>` | **Moyenne** (Phase 2) | Converger les 3 derniers écrans documents chasseurs et généraliser `<TableSkeleton>` |
| **Performance** | **Optimisé (Lot 1 livré)** - `-1,81 Mo` polices, `-31,8 %` `index.js`, `175 .br`, timeouts externes | `material-icons` supprimé, `index.js` réduit de `762,6 Ko` à `520,42 Ko`, Brotli `.br` généré, `ApiCenterPage` conditionné par onglet, timeouts ajoutés. Reste PostGIS `hunting-activities`, boucles N+1, `bcrypt` natif et invalidation Redis `TtlCache` | **Moyenne** (Phase 2) | Exécuter les 7 index `07_*.sql`, optimiser `hunting-activities` et migrer les 6 appels `bcryptjs` |
| **Infrastructure** | **Corrigé** - `Dockerfile`, watchdog 5xx, `scodi-worker` et Nginx OTA `cites` alignés | `Dockerfile` (`build:client` + `HEALTHCHECK`), `scodi_access.log`, `scodi-worker.service` et regex OTA `cites` **corrigés**. Reste rolling restart multi-instances et évaluation CDN | **Moyenne** (Phase 2) | Implémenter le rolling restart sur `scodi-api@3000/3002/3003` et évaluer un CDN pour `/assets/*` et `/ota/*` |
| **RGPD / CDP** | **Renforcé** - Masquage `?token=` logs et purges cron automatiques activés | Masquage `?token=` HTTP/Partenaires et purges cron (`api_partner_access_logs`, jetons OTP) **implémentés**. Reste consentement horodaté, endpoint `/api/auth/me/export` et audit `donnees_biometriques` | **Moyenne** (Phase 2) | Tracer le consentement à l'inscription et ajouter `GET /api/auth/me/export` |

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
- [x] **4.1** Vérifié en production (`scodi_prod`) : le rôle `scodi_app` dispose déjà de `statement_timeout = 30000` (30 s) et `idle_in_transaction_session_timeout = 60000` (60 s).
- [x] **4.2** Préparer l'index unique partiel `ON api_partner_payments(key_id) WHERE status = 'pending_review'` dans `deploy/sql/07_audit_security_and_perf_indexes.sql` (prêt pour exécution production via `db-migrate.yml`).
- [x] **4.3** Encapsuler `storage.deleteUser` et `storage.deleteHunter` dans `db.transaction(...)` avec gestion explicite des tables dépendantes (via `SAVEPOINT` pour les tables optionnelles) et nettoyage des objets S3 après validation (`commit`).
- [x] **4.4** Activer le contrôle de verrouillage optimiste (`extractExpectedVersion` / `sendVersionConflict`) sur les 4 tables dotées de `version` non encore contrôlées (`permit_requests`, `alerts`, `hunting_reports` via `storage.updateHuntingReport`, `declaration_especes`) en restant 100 % rétrocompatible lorsque `version` n'est pas fourni.
- [x] **4.5** *(Partiel - colonnes `users` et enums alignés)* : 10 colonnes `users` manquantes (`passwordResetCount`, `passwordChangeCount`, `welcomeEmailSentAt`, `allowedDevices`, `allowScreenshots`, `strictDeviceBinding`, `boundDeviceUuid`, `lastDeviceInfo`, `tokenVersion`, `allowedApps`) ajoutées dans `shared/schema.ts` et omises de `insertUserSchema`, et les 6 `pgEnum` dupliqués (`messageType`, `niveauHierarchique`, `permitRequestStatus`, `region`, `userRole`, `weaponType`) dédoublonnés en alias. *Reste : mise à niveau `drizzle-zod` (`0.5.1` -> `0.7+`, incompatible en inférence TS avec `drizzle-orm 0.45.4`) qui débloquera le retrait de `// @ts-nocheck` sur `server/storage.ts` (21 erreurs liées à `drizzle-zod`) et `server/routes/users.routes.ts` (156 erreurs liées à l'inférence `{}`).*
- [x] **4.6** Audit en lecture seule réalisé sur `scodi_prod` (83 FK déjà présentes, 24/27 colonnes à 0 orphelin, 8 lignes orphelines historiques isolées sur `messages` et `guide_hunter_associations`) et migration `deploy/sql/08_safe_foreign_keys.sql` créée (18 FK sûres avec `NOT VALID` + `VALIDATE CONSTRAINT`, compatibles `deleteUser`/`deleteHunter`).

### Étape 5 - Correction des bugs fonctionnels et convergence documentaire chasseurs (P1)
- [x] **5.1** Corriger la condition de rôle dans `client/src/components/layout/Sidebar.tsx` pour supprimer le double menu sur `sous-secteur`, `brigade`, `triage` et `poste-control`.
- [x] **5.2** Corriger l'appel `getHomePage(...)` dans `MobileBackButtonHandler` (`client/src/App.tsx`) et placer `/permit-simple` sous `ProtectedRoute`.
- [x] **5.3** Unifier les écrans frontend documents chasseurs (`DemandePermisChasse.tsx`, `PermitRequestReception.tsx`) vers `/api/attachments/*` (y compris `moralCertificate`, correction de l'en-tête `Authorization` sur `PermitRequestReception.tsx`) avec lecture de repli sécurisée vers `/api/hunter-documents/*` tant que des types personnalisés `AUTRE_*` peuvent exister. *(Audit `scodi_prod` : 0 ligne dans `hunter_documents`, 2 dans `hunter_attachments`).*
- [x] **5.4** Ajouter un lien d'accès direct vers `/reboisement/reports` (en `<button type="button">` sémantique) sur `ReforestationDepartementDashboard.tsx`.

### Étape 6 - Optimisation des performances Frontend, SQL et Cache (P2)
- [x] **6.1** Supprimer `@import 'material-icons/iconfont/material-icons.css'` (`client/src/index.css`) (**gain vérifié au build : 0 fichier `material-icons` dans `client/dist`, `-1,81 Mo`**).
- [x] **6.2** Retirer `import 'core-js/stable'` et les polyfills IE9/IE11 de `client/src/polyfills.ts` et affiner `manualChunks` (`vendor-react`, `vendor-query`, `vendor-motion`, `maplibre-gl`) dans `client/vite.simple.config.ts` (**résultat vérifié : `index.js` passé de `762,6 Ko` à `520,42 Ko` / `160,82 Ko` gzip, soit `-242,2 Ko` / `-31,8 %`**).
- [x] **6.3** Ajouter la pré-compression Brotli (`.br`, niveau 11) dans `scripts/prerender-seo.mjs` (**vérifié : 175 fichiers `.br` + 175 fichiers `.gz` générés**).
- [x] **6.4** Créer le script `deploy/sql/07_audit_security_and_perf_indexes.sql` (`CREATE INDEX CONCURRENTLY`) pour les 7 index FK manquants (`messages.parent_message_id`, `group_message_reads.message_id`, `notifications.alert_id`, `permits.category_id`, `history(entity_type, entity_id)`, `users.hunter_id`, `agents.user_id`) (prêt pour exécution production via `db-migrate.yml`).
- [x] **6.5** Réécrire la jointure spatiale (CTE `amodiee_zones` pré-reprojetée en `EPSG:4326` avec pré-filtre GIST `&&`) et supprimer `md5(photo_data::text)` (remplacé par `octet_length(photo_data)`) sur `hunting-activities.routes.ts`, mettre en cache `protectedZones.controller.ts` via `TtlCache` avec invalidation automatique sur écritures (`protectedZones`, `settings`, `shapefile`). (Les boucles séquentielles restantes sur imports `localites` et envois `messages` restent documentées en suivi).
- [x] **6.6** Remplacer tous les appels directs à `bcryptjs` en code serveur (`storage.ts`, `agents.controller.ts`, `cites.controller.ts`, `amodiataires.routes.ts`, `guides.routes.ts`, `users.routes.ts`, `init-users.ts`, `debugLogin.ts`) par `server/lib/passwordHash.ts` (`bcrypt` natif non bloquant avec repli `bcryptjs`).
- [x] **6.7** Conditionner les 9 `useQuery` d'onglets par `enabled: activeTab === ...` et le `refetchInterval` de `overviewQuery` dans `ApiCenterPage.tsx`. (Invalideur Redis Pub/Sub des `TtlCache` en Phase 2).
- [x] **6.8** Étendre `useVirtualTableWindow` + `table-fixed` + `<colgroup>` à `SecurityEventsJournal.tsx`, `ApkHistoryPage.tsx` (Sessions, Alertes, Messages), `ApkDiagnosticsTab.tsx` et `PartnerApiAccountsTab.tsx` (tables `Sector*` restantes si volume élevé).

### Étape 7 - Amélioration de l'expérience utilisateur, Design System et Accessibilité (P2)
- [x] **7.1** Ajouter des modales de confirmation `Dialog` SCODI dans `PartnerApiControlTab.tsx` (suppression d'application, révocation de clé active), `PartnerApiBillingSection.tsx` (validation paiement) et `PartnerApiAccountsTab.tsx` (déconnexion forcée de session).
- [x] **7.2** Remplacer les appels natifs `alert()` (`AgentDefaultPage.tsx`, `AdminHistory.tsx`) par `sonner` `toast.error()`, corriger les tirets longs (`—`/`–`) et les esperluettes (`&`) repérés (`WebStealthGate`, `ChasseSynthesisBoard`, `CarnetDesignerPanel`, `offlineSessionUnlock`, `client/index.html`, `NationalOverviewSection`, `TerritoryDashboardView`).
- [x] **7.3** Corriger `.bg-red-600.text-white` dans `client/src/styles/darkSuperAdmin.css` (les boutons destructifs restent rouge `#b91c1c` au lieu de turquoise `#29a195`).
- [x] **7.4** Ajouter le composant réutilisable `<TableSkeleton />` (`client/src/components/ui/TableSkeleton.tsx`) intégré aux journaux SOC/APK/Partenaires, un lien d'évitement clavier (`Aller au contenu principal`) dans `MainLayout.tsx` et les attributs `aria-label` manquants sur `AlerteLogin.tsx`, `ReboisementLogin.tsx` et `SystemLogin.tsx`.

### Étape 8 - Optimisation de l'infrastructure et du pipeline CI/CD (P1/P2)
- [x] **8.1** Corriger `Dockerfile` (exécuter `npm run build:client` + `npm prune --omit=dev`, copier uniquement les artefacts nécessaires en stage `runner` et ajouter `HEALTHCHECK`).
- [x] **8.2** Corriger `deploy/scripts/deploy-ci-release.sh` et `check-5xx-and-rollback.sh` : pointer vers `/var/log/nginx/scodi_access.log`, vérifier `/api/v1/health/ready` (fallback `/api/v1/health`) et redémarrer `scodi-worker.service` lors des déploiements API. (Rolling restart multi-instances en Phase 2).
- [x] **8.3** Ajouter `cites` dans la règle Nginx `^/ota/(alerte|chasse|cites)/manifest\.json$` (`deploy/nginx/scodi.conf.example` et `scodi-scale.conf.example`).
- [x] **8.4** Réutiliser l'artefact compilé et vérifié SHA-256 de Staging pour le job Production dans `.github/workflows/deploy.yml` (promotion directe via `/tmp/scodi-promote-latest` sur le VPS, sans double build, sans quota GitHub Artifact ni masquage secret). *(Évaluation CDN : Nginx + Brotli `.br`/`.gz` + `Cache-Control: immutable` déjà suffisants pour la charge actuelle ; Cloudflare proxy recommandé seulement si forte croissance de trafic international sur `/assets/*` et `/ota/bundles/*`).*

### Étape 9 - Monitoring, Observabilité et Conformité RGPD / CDP (P2)
- [x] **9.1** Masquer automatiquement `?token=...` dans les journaux de requêtes HTTP (`server/index.ts`) et dans les journaux d'accès partenaires (`server/routes/partner-gateway.routes.ts`). (Refonte `server/utils/logger.ts` en JSON structuré + `AsyncLocalStorage` en Phase 2).
- [x] **9.2** Ajouter un échantillonnage configurable sur les événements `2xx` rapides (`API_TELEMETRY_FAST_2XX_SAMPLE_RATE`, `API_TELEMETRY_FAST_2XX_THRESHOLD_MS`) dans `apiTelemetryMiddleware`, avec compteur `sampledOut` et test unitaire dédié.
- [x] **9.3** Câbler dans le cron de maintenance (`server/index.ts`) la purge automatique de `api_partner_access_logs` (selon `auditRetentionDays`) et des jetons expirés/consommés (`password_reset_tokens`, `email_change_tokens` > 7 jours).
- [x] **9.4** Ajouter l'enregistrement horodaté du consentement lors de l'auto-inscription (`rgpd_consent_recorded` dans `history`), créer l'endpoint `GET /api/auth/me/export` (export JSON portable sans secrets) et auditer `contrevenants.donnees_biometriques` (confirmé exclu de la passerelle partenaire et renvoyé en booléen sur la liste).

### Étape 10 - Documentation, Hygiène des dépendances et Maintenance (P3)
- [x] **10.1** Ajouter `*.bak` dans `.gitignore` et supprimer les 19 fichiers morts et scripts résiduels confirmés zéro-référence (`_patch_*` dans `client/src/`, `schema-fixed.ts`, `permit-requests-simple.routes.ts`, `server/src/controllers/weapons.controller.ts`, `client/src/index.tsx`, `client/src/lib/axios.ts`, `use-toast.ts/tsx`, `HunterDocumentsTab.tsx`, `Taxes_backup.tsx`, `Taxes_fixed.tsx`, `CarteGC_fixed.tsx`, `AlertePage.tsx`, `AgentsSecteur.tsx`, `HunterDetailsWithDocuments.tsx`).
- [x] **10.2** Désinstaller les paquets npm inutilisés (`axios`, `react-router-dom`, `install` à la racine ; `axios`, `material-icons`, `react-router-dom`, `install`, `@shadcn/ui`, `core-js`, `es6-promise`, `abortcontroller-polyfill`, `whatwg-fetch`, `intersection-observer`, `resize-observer-polyfill`, `url-polyfill`, `react-toastify` dans `client/`), remplacer `axios` dans `server/scripts/testLogin.ts` et `client/vite.config.ts`, et régénérer `package-lock.json` (`-1287` lignes).
- [x] **10.3** Mettre à jour `docs/openapi.yaml` (validation 3.1.0 OK : 41 chemins, 46 opérations) et `docs/API.md` (verrouillage optimiste étendu + `GET /api/v1/auth/me/export`). *(Vérification périodique de `Cle API_use/GUIDE_UTILISATION_CLES_API.md` lors d'ajout de nouveaux endpoints partenaires).*
