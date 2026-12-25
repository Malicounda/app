# DOCUMENT 6 - IMPLEMENTATION PLAN (PLAN COMPLET DES TRAVAUX) - SYSCoDi

**Règle directrice** : Aucune reconstruction, aucune suppression de fonctionnalité métier, aucun remplacement technologique non justifié. Toutes les interventions s'appuient sur les briques existantes (Express, Drizzle/PostgreSQL, Redis, BullMQ, React 18, Wouter, Tailwind) pour sécuriser, fiabiliser et optimiser la plateforme en production.

---

## 1. Classification générale de l'existant (6 catégories)

### 1.1 Déjà correctement implémenté (à préserver intact)
- Architecture d'authentification OTP à 6 chiffres (`passwordReset.ts`, `emailChange.ts`, `cites` public OTP) : `crypto.randomInt`, `HMAC-SHA256`, `crypto.timingSafeEqual`, consommation atomique, zéro lien cliquable, délai plancher anti-énumération 180 ms.
- Unicité de session active par compte (`singleSession.ts`) avec révocation WebSocket multi-instances via Redis Pub/Sub (`socketAuth.ts`) et verrouillage d'inactivité limité au Web (`SessionLockOverlay.tsx`).
- Module métier **e-CITES** complet (cycle CoP19, blocage automatique des quotas annuels, visa frontalier Case 14, moteur PDF officiel partagé client/serveur, vérification publique QR bilingue).
- Moteur hors-ligne **Carnet de chasse Lot 2** (`harvestOutboxWorker.ts` en 2 étapes : chunks SHA-256 + `X-Idempotency-Key` 72h + purge locale à la déconnexion).
- Architecture de sécurité des terminaux (`ScodiSecureBridgeActivity` Android `FLAG_SECURE`, Electron `setContentProtection(true)`, registre SHA-256 des builds officiels et garde-fous anti-lockout SuperAdmin).
- Moteur de gouvernance des données partenaires à **3 niveaux** (`App ∩ User ∩ SuperAdminRestrictions`), validation transactionnelle atomique des paiements (`approvePartnerPaymentAndExtendKey` avec `FOR UPDATE`) et webhook Telegram protégé par `timingSafeEqual`.
- Compression WebP systématique des téléversements clients (`shared/imageCompression.ts`), réparation d'encodage UTF-8/CP1252 (`filenameEncoding.ts`, `shapefileUtils.ts`, `textEncoding.ts`), virtualisation native (`useVirtualTableWindow.ts`) sur 29 tableaux et verrouillage global du zoom piloté par `AppearanceDialog`.

### 1.2 À corriger (failles critiques, bugs avérés et routes masquées)
- **IMP-01** : Escalade de privilèges Mass Assignment sur `PUT /api/users/:id` et `insertUserSchema`.
- **IMP-02** : Lecture arbitraire de fichiers (Path Traversal) via `uploadsPath.ts`, `/api/alerts/attachment/:key`, `offlineAttachment.attachId` et `/uploads/*`.
- **IMP-03** : IDOR/BOLA sur `/api/attachments/:hunterId*`, `/api/hunter-documents/:hunterId*` et `/api/messages/group/:id/attachment`.
- **IMP-04** : Exposition sans contrôle de rôle de `GET /api/auth/active-sessions` et des routes d'écriture `permit-requests`, `zones`, `statuses`, `species` et `themes`.
- **IMP-05** : Contournement de `token_version` sur les requêtes `Authorization: Bearer` (`server/index.ts:492` -> `auth.middleware.ts:22`) et dans `resolveOptionalUserContext` (`partner-gateway.routes.ts:116`).
- **IMP-06** : Route legacy `POST /api/users/login` contournant `authLimiter` et la session unique.
- **IMP-07** : XSS stocké dans les popups `MapComponent.tsx` et téléchargements servis en `Content-Disposition: inline` avec MIME client non filtré.
- **IMP-08** : 5 routes Express masquées par ordre de déclaration (`taxes/usage`, `users/regions-zones`, `roles-metier/default`, `history/user/:userId`, `eco-zones`), double error-handler Express et script cron manquant `scripts/auto-approve-declarations.ts`.
- **IMP-09** : Bugs Frontend (`Sidebar.tsx:960` double menu sous-agents, `MobileBackButtonHandler` dans `App.tsx:1774`, `/permit-simple` public, double pipeline documents chasseurs, collision `.bg-red-600` dans `darkSuperAdmin.css:313`, sélecteurs morts dans `appearance.css`).
- **IMP-10** : Bugs d'infrastructure (`Dockerfile` sans `build:client`, `deploy-ci-release.sh` sans restart `scodi-worker` et mauvais chemin `access.log` Nginx, regex Nginx OTA sans `cites`).

### 1.3 À renforcer (sécurité partenaires, intégrité DB et ergonomie)
- **IMP-11** : Authentification individuelle des contacts sur l'API Partenaires, exigence de `sessionToken` sur `/session/disconnect` et `/session/offline`, purge des sessions à la révocation et rate-limit IP pré-authentification.
- **IMP-12** : Durcissement cryptographique de l'export clé `.json` (longueur minimale PIN/passphrase), séparation stricte de `PARTNER_KEY_VAULT_SECRET` et journalisation SOC de `GET /keys/:id/secret`.
- **IMP-13** : Ajout de modales `AlertDialog` de confirmation sur les actions critiques de l'UI Partenaires API et remplacement des 3 `alert()`/`confirm()` natifs restants.
- **IMP-14** : Synchronisation du schéma Drizzle (`shared/schema.ts`) avec les 47 tables SQL/runtime, retrait progressif de `// @ts-nocheck` sur `storage.ts` / `users.routes.ts`, transactions atomiques sur `deleteUser`/`deleteHunter`, clés étrangères manquantes et verrouillage optimiste sur les 4 tables restantes.
- **IMP-15** : Activation d'une Content-Security-Policy (CSP), protection CSRF par vérification d'`Origin`, masquage de `?token=` dans les logs et durcissement de `extractClientIp`.

### 1.4 À optimiser (performances, bundles, SQL, cache et observabilité)
- **IMP-16** : Suppression de `material-icons` (`-1,81 Mo`) et `core-js/stable` + découpage `manualChunks` (`index.js` de `762 Ko` vers `~380 Ko`) + optimisation WebP des PNG statiques de `client/public/` + pré-compression Brotli `.br`.
- **IMP-17** : Ajout des 7 index SQL `CONCURRENTLY` manquants + index `pg_trgm`, correction de la requête spatiale/MD5 de `hunting-activities.routes.ts`, élimination des boucles N+1 (`cites`, `localites`, `messages`, `alerts`), et migration des 6 derniers appels `bcryptjs` vers `passwordHash.ts`.
- **IMP-18** : Conditionnement (`enabled`) des requêtes d'onglets (`ApiCenterPage`, `PartnerApiControlTab`), réduction des pollings `3s`/`5s`/`10s`, virtualisation des 26 tableaux restants (`SecurityEventsJournal`, `ApkHistoryPage`, `ApkDiagnosticsTab`, `PartnerApiAccountsTab`, `Sector*`), `loading="lazy"` sur les images et `<Skeleton>` sur les pages lourdes.
- **IMP-19** : Mutualisation Redis des `TtlCache` multi-instances, ajout de timeouts explicites sur S3/FCM/WebPush/Species+/tile-proxy, et déport des tâches lourdes (SMTP, push fan-out, PDF/SIG) dans BullMQ `scodi-background`.
- **IMP-20** : Journalisation structurée JSON avec `requestId` et échantillonnage/allègement de `api_telemetry_events`.

### 1.5 Manquant (fonctionnalités et conformité à implémenter)
- **IMP-21** : Conformité RGPD / CDP Sénégal (consentement horodaté à l'inscription, export personnel `/api/auth/me/export`, procédure d'anonymisation + suppression S3, purges automatiques `api_partner_access_logs` / jetons OTP / crashs APK, audit/suppression de `contrevenants.donnees_biometriques`).
- **IMP-22** : Page et endpoint publics de vérification QR des permis de chasse (`/verify/permit/:token`), à l'image de `/verify/cites/:token`.
- **IMP-23** : Jeton d'installation partenaire éphémère à usage unique (si l'enrôlement sans transfert manuel du fichier `.json` est requis) et filtrage géographique optionnel `allowedRegions` par application partenaire.
- **IMP-24** : Plugin natif Swift `DeviceSecurityPlugin` sur iOS (`ios/App/App/`), finalisation ou masquage propre des 3 pages stubs Reboisement (`Demandes`, `Suivi`, `Communautes`), et mise à jour complète de `docs/openapi.yaml`.

### 1.6 Non applicable
- **Streaming de réponses IA (SSE LLM)** : Aucun moteur d'IA générative ou LLM n'est intégré ni requis dans le périmètre actuel de SYSCoDi.
- **Server-Side Rendering (SSR) Node.js dynamique** : Incompatible avec le bundle local embarqué dans les APK Capacitor hors-ligne et l'application Desktop Electron ; le pré-rendu statique SEO au build (`scripts/prerender-seo.mjs`) est l'architecture appropriée.

---

## 2. Fiches détaillées des travaux prioritaires

### IMP-01 - Verrouiller `insertUserSchema` et `PUT /api/users/:id` contre le Mass Assignment
- **Catégorie** : À corriger | **Priorité** : **Critique**
- **Problème constaté** : `insertUserSchema` n'omet ni `isSuperAdmin` ni `hunterId` ni `activeSessionId`, et `PUT /api/users/:id` recopie toutes les clés validées lors d'une auto-modification.
- **Justification** : Empêcher toute élévation directe au rang SuperAdmin par un compte ordinaire.
- **Fichiers concernés** : `shared/schema.ts:63-70`, `server/routes/users.routes.ts:1521-1705`, migration SQL ajoutant une garde dans `prevent_update_protected_users()`.
- **Dépendances** : Recompilation `npm run build:shared`.
- **Solution proposée** : Omettre `isSuperAdmin`, `active`, `activeSessionId`, `hunterId`, `createdByUserId`, `role` de `insertUserSchema` ; définir deux schémas Zod explicites `.pick(...)` (`selfUpdateUserSchema` limité à `firstName`, `lastName`, `phone`, `password` et `adminUpdateUserSchema` réservé aux admins/SuperAdmins) ; bloquer en trigger SQL toute modification de `is_super_admin` hors session transactionnelle SuperAdmin explicite.
- **Risque de régression** : Faible si les formulaires légitimes de création/édition d'agent et de profil (`Changeprofil`, `Accounts.tsx`) sont vérifiés.
- **Tests à effectuer** : Test Jest Supertest `PUT /api/users/:selfId` avec `{ isSuperAdmin: true, hunterId: 999 }` -> vérifier HTTP `400`/`403` et absence de modification en base.
- **Critères de validation** : Aucun champ de privilège ou de liaison ne peut être modifié par un non-SuperAdmin.

### IMP-02 - Éliminer le Path Traversal sur les pièces jointes et sécuriser `/uploads/*`
- **Catégorie** : À corriger | **Priorité** : **Critique**
- **Problème constaté** : `resolveAttachmentFilePath` accepte les chemins absolus et les séquences `../`, exploitable via `GET /api/alerts/attachment/:key` et `offlineAttachment.attachId` ; `/uploads/*` est public et accepte `?mime=`.
- **Justification** : Protéger les fichiers système et `.env` du serveur contre toute lecture non autorisée et bloquer le XSS via `?mime=text/html`.
- **Fichiers concernés** : `server/lib/uploadsPath.ts`, `server/lib/messageAttachmentStorage.ts`, `server/routes/alerts.routes.ts:74-80`, `server/routes/messages.routes.ts:811,900`, `server/index.ts:736-750`.
- **Dépendances** : Aucune.
- **Solution proposée** : Valider strictement les clés/noms de fichiers par regex (`^[a-zA-Z0-9._-]{1,160}$`, aucun `/` ni `..`), résoudre avec `path.resolve(baseDir, path.basename(clean))` et vérifier `resolved.startsWith(baseDir + path.sep)` ; supprimer `?mime=` sur `/uploads/*`, exiger `isAuthenticated` et forcer `X-Content-Type-Options: nosniff`.
- **Risque de régression** : Moyen sur d'anciennes pièces jointes stockées avec un préfixe `uploads/filename.ext` -> conserver uniquement l'extraction sécurisée `path.basename` après retrait du préfixe `uploads/`.
- **Tests à effectuer** : Tests Supertest avec `%2e%2e%2fpackage.json` et chemins absolus sur `/api/alerts/attachment/:key` et `/api/messages` -> exiger HTTP `400`/`404`.
- **Critères de validation** : Impossibilité mathématique de sortir de `getUploadsDir()`.

### IMP-03 - Corriger les IDOR sur les pièces chasseurs et unifier le pipeline documentaire
- **Catégorie** : À corriger | **Priorité** : **Critique**
- **Problème constaté** : `/api/attachments/:hunterId*` et `/api/hunter-documents/:hunterId*` ne vérifient ni la propriété du dossier ni le rôle staff, et le frontend utilise les deux pipelines selon les pages ; `/api/messages/group/:id/attachment` ne vérifie pas l'appartenance au groupe.
- **Justification** : Protéger les CNI, passeports et permis d'armes (données KYC hautement sensibles) et supprimer les incohérences de dossiers chasseurs.
- **Fichiers concernés** : `server/controllers/hunterAttachments.controller.ts`, `server/controllers/hunterDocuments.controller.ts`, `server/routes/messages.routes.ts:1277`, `client/src/pages/Permis/DemandePermisChasse.tsx`, `PermitRequestReception.tsx`, `Hunter/Dashboard.tsx`.
- **Dépendances** : Aucune.
- **Solution proposée** : Créer un garde partagé `assertHunterDocumentAccess(req, hunterId)` (propriétaire `user.hunterId === hunterId`, guide actif associé en lecture limitée, ou agent/admin dans son périmètre territorial) ; appliquer une liste blanche MIME stricte pour `inline` (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`) ; rediriger les 3 écrans legacy vers `/api/attachments/*` avec lecture de repli transparente sur `hunter_documents`.
- **Risque de régression** : Moyen sur la consultation des pièces par les agents secteurs/régionaux -> tester les 4 rôles (`hunter`, `guide`, `sub-agent`, `admin`).
- **Tests à effectuer** : Un chasseur `A` tente `GET /api/attachments/<hunterB>/idCard` -> HTTP `403`.
- **Critères de validation** : 100 % des accès documentaires vérifient l'autorisation sur le `hunterId` cible.

### IMP-04 - Rétablir les gardes RBAC manquantes (`active-sessions`, `permit-requests`, `zones`, `statuses`, `species`, `themes`)
- **Catégorie** : À corriger | **Priorité** : **Critique**
- **Problème constaté** : Plusieurs routes sensibles n'ont que `isAuthenticated` (ou aucun middleware local) sans contrôle de rôle `isAdmin` / `isSuperAdmin` / `isAdminAgentOrSubAgent`, et `server/src/middleware/roles.ts` rejette un SuperAdmin dont `role !== 'admin'`.
- **Justification** : Empêcher un compte standard de lister les sessions/GPS de tous les agents, d'approuver un permis, de supprimer une ZIC, de fermer la chasse dans une région ou d'écraser le thème global.
- **Fichiers concernés** : `server/routes/auth.routes.ts:27`, `server/controllers/auth.controller.ts:1237`, `server/routes/permit-requests.routes.ts`, `server/routes/zones.routes.ts`, `server/controllers/zones.controller.ts`, `server/routes/index.ts:195-199`, `server/routes/species.routes.ts`, `server/routes/themes.routes.ts`, `server/src/middleware/roles.ts`.
- **Dépendances** : Unifier `server/src/middleware/roles.ts` avec `server/routes/middlewares/auth.middleware.ts` pour reconnaître systématiquement `req.user.isSuperAdmin`.
- **Solution proposée** :
  - `GET /api/auth/active-sessions` : ajouter `isAdmin` et retirer `session_token` brut de la réponse JSON.
  - `permit-requests.routes.ts` (`process`, `approve`, `reject`, `reexamine`, `deliver`, `bulk-*`, `DELETE`) : exiger `isAdminAgentOrSubAgent` + câbler `hunterDossierVerification` à la place du stub ligne 8.
  - `zones.routes.ts` (`POST/PUT/DELETE/import*`), `PUT /api/statuses/*`, `POST/PUT/DELETE /api/species/*` : exiger `isAuthenticated` + `isAdmin` (ou `isAdminAgentOrSubAgent` selon périmètre).
  - `themes.routes.ts` (`POST/DELETE`) : exiger `isAuthenticated` + `isSuperAdmin`.
- **Risque de régression** : Faible à moyen (vérifier si un Agent Régional doit pouvoir modifier un statut départemental avant de choisir `isAdmin` vs `isAgentOrAdmin`).
- **Tests à effectuer** : Matrice de tests RBAC Jest avec un jeton `role: 'hunter'` sur chacune de ces routes -> HTTP `403` systématique.
- **Critères de validation** : Aucune mutation administrative n'est accessible aux rôles `hunter`, `hunting-guide`, `amodiataire` ou `cites-applicant`.

### IMP-05 - Assurer l'application universelle de `token_version` et `verifyActiveSessionForUser` + supprimer `POST /api/users/login`
- **Catégorie** : À corriger | **Priorité** : **Critique**
- **Problème constaté** : `server/index.ts:492-506` pré-remplit `req.user` sans vérifier `token_version`, ce qui fait sauter le bloc `lines 22-74` de `auth.middleware.ts` ; `partner-gateway.routes.ts:116` et `socketAuth.ts:154` ne vérifient pas non plus `token_version` (ni `isSuspended` sur la passerelle partenaire) ; `POST /api/users/login` contourne `authLimiter` et `singleSession`.
- **Justification** : Garantir qu'une révocation de sécurité terminal, une suspension de compte ou une réinitialisation de mot de passe invalide **immédiatement** les JWT sur 100 % des canaux (API REST, WebSockets et Passerelle Partenaire).
- **Fichiers concernés** : `server/index.ts:491-506`, `server/routes/middlewares/auth.middleware.ts:104-142`, `server/routes/partner-gateway.routes.ts:115-138`, `server/lib/socketAuth.ts:154-175`, `server/routes/users.routes.ts:1437-1518`.
- **Dépendances** : Aucune.
- **Solution proposée** : Extraire une fonction unique `verifyJwtAndSessionState(token)` vérifiant signature JWT + `verifyActiveSessionForUser` + `token_version` + statut actif en cache/DB, appelée par `auth.middleware.ts` (dans les deux branches), `partner-gateway.routes.ts` et `socketAuth.ts` ; déléguer ou supprimer `POST /api/users/login`.
- **Risque de régression** : Faible (`NODE_ENV === 'test'` conserve son comportement existant pour les mocks unitaires).
- **Tests à effectuer** : Incrémenter `token_version` d'un utilisateur puis appeler une route avec `Authorization: Bearer <ancien_jwt>` -> exiger `401 TOKEN_OUTDATED` sur `/api/hunters`, `/api/partner/v1/catalog` et Socket.IO.
- **Critères de validation** : Révocation instantanée effective sur les 3 points d'entrée.

### IMP-06 - Corriger le XSS stocké (`MapComponent.tsx` + téléchargements) et activer une CSP progressive
- **Catégorie** : À corriger | **Priorité** : **Élevé**
- **Problème constaté** : Interpolation HTML brute et `onclick="..."` dans les popups Leaflet de `MapComponent.tsx` ; `Content-Disposition: inline` avec MIME client sur les pièces jointes ; `contentSecurityPolicy: false` dans `server/index.ts:100`.
- **Justification** : Empêcher le vol de jeton JWT dans `localStorage` via une alerte ou un document malveillant.
- **Fichiers concernés** : `client/src/components/MapComponent.tsx`, `server/controllers/hunterAttachments.controller.ts`, `server/controllers/hunterDocuments.controller.ts`, `server/routes/amodiataires.routes.ts`, `server/index.ts:97-108`.
- **Dépendances** : Inventorier les domaines de tuiles cartographiques autorisés dans `img-src` / `connect-src`.
- **Solution proposée** : Créer un helper `escapeHtml` appliqué à tous les champs interpolés dans `L.popup` et attacher les clics via écouteurs DOM (`popupopen`) ; forcer `Content-Disposition: attachment` sur tout fichier hors images raster/PDF ; déployer la CSP d'abord en `Content-Security-Policy-Report-Only`, puis en mode bloquant (`script-src 'self'`).
- **Risque de régression** : Moyen pour la CSP si un domaine de tuiles SIG ou blob worker MapLibre (`worker-src 'self' blob:`) était oublié -> valider sur la carte SIG et le rendu PDF.
- **Tests à effectuer** : Injecter `<img src=x onerror=alert(1)>` comme titre d'alerte en environnement de test -> vérifier l'affichage en texte inoffensif sur la carte.
- **Critères de validation** : Zéro exécution JS possible depuis une donnée utilisateur ou un fichier téléversé.

### IMP-07 - Renforcer la sécurité multi-contacts, les coffres et l'UI de l'API Partenaires
- **Catégorie** : À renforcer | **Priorité** : **Élevé**
- **Problème constaté** : Absence de preuve d'identité par contact sur une clé partagée ; `/session/disconnect` et `/session/offline` sans `sessionToken` ; matching téléphone par suffixe 7 chiffres ; sessions non purgées à la révocation ; PIN `.json` dès 4 chiffres ; fallback du coffre sur `SESSION_SECRET` ; absence de confirmations UI (`AlertDialog`) sur suppression d'application / révocation de clé / approbation de paiement.
- **Justification** : Garantir l'imputabilité individuelle des accès partenaires, la résistance hors-ligne des fichiers clés exportés et la prévention des erreurs humaines SuperAdmin.
- **Fichiers concernés** : `server/routes/partner-gateway.routes.ts`, `server/lib/partnerAccessControl.ts`, `server/lib/partnerApiControl.ts`, `server/routes/superadmin-partner-api.routes.ts`, `client/src/components/superadmin/PartnerApiControlTab.tsx`, `PartnerApiBillingSection.tsx`, `PartnerApiAccountsTab.tsx`.
- **Dépendances** : `mailer.ts` (si option OTP e-mail à l'ouverture de session partenaire activée).
- **Solution proposée** :
  1. Exiger un `sessionToken` valide pour `/session/disconnect` et `/session/offline`, et supprimer le matching flou par suffixe 7 chiffres.
  2. Ajouter une option par clé `require_contact_otp` (envoi d'un OTP 6 chiffres à l'e-mail du contact lors de `/session/connect` sur un nouvel appareil) ou recommander 1 clé dédiée par contact.
  3. Purger `api_partner_sessions` lors de `POST /keys/:id/revoke`, ajouter un rate-limit IP dédié (`30/min`) sur les échecs de clés et `/session/connect`, et un index unique partiel `ON api_partner_payments(key_id) WHERE status = 'pending_review'`.
  4. Porter le secret d'export `.json` à au moins 8 chiffres (ou phrase secrète >= 10 caractères), exiger `PARTNER_KEY_VAULT_SECRET` distinct en production, et journaliser `GET /keys/:id/secret` dans `system_security_events`.
  5. Ajouter des `AlertDialog` de confirmation SCODI sur `deleteApp`, `revokeKey`, `approvePayment` et `disconnectSession`.
- **Risque de régression** : Faible (les clés existantes et leurs intégrations `X-API-Key` serveur-à-serveur continuent de fonctionner sans rupture).
- **Tests à effectuer** : Suite Jest dédiée `partnerSecurity.test.ts` couvrant usurpation de déconnexion, race condition paiement, révocation avec purge de session et rate-limit.
- **Critères de validation** : Toute action destructive SuperAdmin requiert confirmation, et un contact ne peut ni déconnecter ni usurper un pair.

### IMP-08 - Corriger les 5 routes Express masquées, les bugs Frontend et les scripts CI/Docker
- **Catégorie** : À corriger | **Priorité** : **Élevé**
- **Problème constaté** : Ordre des routes Express dans `taxes.routes.ts`, `users.routes.ts`, `rolesMetier.routes.ts`, `history.routes.ts` et `routes/index.ts` (`eco-zones`) ; cron `auto-approve-declarations.ts` absent ; double menu `Sidebar.tsx:960` ; `MobileBackButtonHandler` `App.tsx:1774` ; `Dockerfile` sans `build:client` ; `deploy-ci-release.sh` sans restart `scodi-worker` et mauvais log Nginx.
- **Justification** : Rétablir le fonctionnement nominal des routes existantes, du déploiement automatisé et du rollback 5xx.
- **Fichiers concernés** : `server/routes/{taxes,users,rolesMetier,history,index}.routes.ts`, `server/index.ts`, `client/src/components/layout/Sidebar.tsx`, `client/src/App.tsx`, `Dockerfile`, `deploy/scripts/deploy-ci-release.sh`, `deploy/scripts/check-5xx-and-rollback.sh`, `deploy/nginx/scodi*.conf.example`.
- **Dépendances** : Aucune.
- **Solution proposée** : Déclarer toutes les routes statiques (`/usage`, `/regions-zones`, `/default`, `/user/:userId`) **avant** les routes paramétrées (`/:id`, `/:entityType/:entityId`) ; résoudre le conflit `/eco-zones` ; corriger `Sidebar.tsx:960` (`user?.role === 'sub-agent' && subType === 'sub-agent'`) ; passer les bons arguments à `getHomePage` dans `App.tsx:1774` ; protéger `/permit-simple` ; ajouter `npm run build:client` et un stage de production épuré dans `Dockerfile` ; ajouter `systemctl restart scodi-worker` et `/var/log/nginx/scodi_access.log` dans les scripts de déploiement + `(alerte|chasse|cites)` dans Nginx OTA.
- **Risque de régression** : Très faible.
- **Tests à effectuer** : Tests d'intégration sur les 5 routes précédemment masquées + `docker build` de vérification.
- **Critères de validation** : Les 5 endpoints répondent avec leur contrôleur dédié et le watchdog 5xx lit le vrai fichier de log Nginx.

### IMP-09 - Unifier le schéma de base de données, sécuriser les transactions et activer les 4 verrous optimistes restants
- **Catégorie** : À renforcer | **Priorité** : **Moyen**
- **Problème constaté** : 47 tables et 9 colonnes `users` absentes de `shared/schema.ts`, `// @ts-nocheck` sur `storage.ts` et `users.routes.ts`, suppressions `deleteUser`/`deleteHunter` non transactionnelles, 4 tables dotées de `version` sans vérification HTTP 409.
- **Justification** : Éliminer tout risque d'orphelins ou de perte partielle de données et fiabiliser le typage TypeScript.
- **Fichiers concernés** : `shared/schema.ts`, `server/storage.ts`, `server/routes/permit-requests.routes.ts`, `server/controllers/alerts.controller.ts`, `server/controllers/huntingReports.controller.ts`, `server/routes/declaration-especes.routes.ts`, `deploy/sql/01_post_drizzle_objects.sql`.
- **Dépendances** : Audit préalable en lecture seule des orphelins existants en base (`SELECT ... LEFT JOIN ... WHERE parent.id IS NULL`) avant d'ajouter les contraintes `FOREIGN KEY ... NOT VALID` puis `VALIDATE CONSTRAINT`.
- **Solution proposée** : Intégrer les tables manquantes dans un module propre `shared/schema/` réexporté par `shared/schema.ts`, supprimer les 6 `pgEnum` en doublon, encapsuler `deleteUser` et `deleteHunter` dans `db.transaction(...)` avec nettoyage S3 post-commit, et brancher `extractExpectedVersion` / `sendVersionConflict` sur les 4 tables restantes.
- **Risque de régression** : Moyen lors de l'ajout de FK si des données historiques orphelines existent en production -> utiliser impérativement `NOT VALID` + script de réconciliation.
- **Tests à effectuer** : `npm run check`, `jest optimisticLock.test.ts` étendu aux 9 tables, test transactionnel `rollback` sur `deleteHunter`.
- **Critères de validation** : `tsc --noEmit` passe sans `@ts-nocheck` et aucune suppression échouée ne laisse la base dans un état partiel.

### IMP-10 - Plan d'optimisation des performances Frontend, SQL, Redis et BullMQ
- **Catégorie** : À optimiser | **Priorité** : **Moyen à Élevé**
- **Problème constaté** : `1,81 Mo` de polices `material-icons` inutilisées, `762 Ko` d'entrée JS (`core-js/stable`), 7 index SQL manquants, jointure spatiale non indexée + `md5(photo_data)` sur `hunting-activities`, boucles N+1, polling 3s/5s/10s, 7 `TtlCache` locaux non partagés, absence de timeouts sur 5 appels externes.
- **Justification** : Réduire de ~50 % le poids initial Web/APK/OTA, diviser par 5 à 10 la charge SQL de fond et garantir la tenue à 5 000 utilisateurs simultanés.
- **Fichiers concernés** : `client/src/index.css`, `client/src/polyfills.ts`, `client/vite.simple.config.ts`, `scripts/prerender-seo.mjs`, `deploy/sql/07_audit_missing_indexes.sql` (nouveau), `server/routes/hunting-activities.routes.ts`, `server/controllers/{cites,alerts,protectedZones}.controller.ts`, `server/lib/{objectStorage,ttlCache,jobQueue,jobProcessor}.ts`, `client/src/pages/SuperAdmin/{ApiCenterPage,ApkHistoryPage}.tsx`, `client/src/pages/Historique/SecurityEventsJournal.tsx`.
- **Dépendances** : Redis actif pour BullMQ et le cache distribué.
- **Solution proposée** :
  1. Retirer `material-icons` et `core-js/stable`, affiner `manualChunks`, générer `.br` (Brotli) dans `prerender-seo.mjs`, convertir les PNG lourds de `client/public/` en WebP.
  2. Déployer un script `07_audit_missing_indexes.sql` (`CONCURRENTLY`) pour les 7 index FK + index `pg_trgm`, réécrire la jointure spatiale `hunting-activities` pour exploiter l'index GIST et remplacer `md5(photo_data)` par une colonne/métadonnée légère.
  3. Remplacer les `bcryptjs` restants par `passwordHash.ts`, ajouter `AbortSignal.timeout(...)` / `NodeHttpHandler` sur S3, FCM, WebPush, Species+ et `tile-proxy`, et basculer l'invalidation des `TtlCache` sur Redis Pub/Sub.
  4. Conditionner les `useQuery` par onglet actif, remplacer les pollings `3s`/`5s`/`10s` par invalidation Socket.IO, et virtualiser `SecurityEventsJournal`, `ApkHistoryPage`, `ApkDiagnosticsTab` et `PartnerApiAccountsTab`.
- **Risque de régression** : Faible (chaque optimisation est isolée et mesurable).
- **Tests à effectuer** : Comparaison taille `client/dist/` avant/après, `EXPLAIN (ANALYZE, BUFFERS)` sur les requêtes réécrites, exécution des scénarios k6 existants dans `performance-audit/`.
- **Critères de validation** : Entrée `index.js < 420 Ko`, suppression complète des `1,81 Mo` de polices mortes, 0 scan séquentiel sur les 7 jointures indexées, 60 fps constants sur les journaux SOC/APK.

### IMP-11 - Conformité RGPD / CDP Sénégal et nettoyage du dépôt
- **Catégorie** : Manquant / Maintenance | **Priorité** : **Moyen**
- **Problème constaté** : Absence de consentement tracé, d'export personnel, de purge automatique des logs partenaires/OTP/crashs, présence de la colonne inutilisée `donnees_biometriques`, `docs/openapi.yaml` obsolète et 43+ fichiers temporaires à la racine.
- **Justification** : Conformité légale (Loi sénégalaise 2008-12 CDP / RGPD) et maintenabilité à long terme.
- **Fichiers concernés** : `RegisterForm.tsx`, `CitesLogin.tsx`, `auth.routes.ts`, `server/index.ts` (cron), `.gitignore`, `docs/openapi.yaml`, fichiers temporaires racine.
- **Solution proposée** : Ajouter `privacy_accepted_at` / `privacy_version` à l'inscription, créer `GET /api/auth/me/export`, câbler la purge cron de `api_partner_access_logs` selon `auditRetentionDays` + jetons OTP expirés, supprimer `donnees_biometriques` après confirmation qu'elle est vide, ajouter `*.bak` à `.gitignore`, archiver/nettoyer les scripts temporaires racine et régénérer `docs/openapi.yaml`.
- **Risque de régression** : Nul à faible.
- **Tests à effectuer** : Vérification `git status`, validation `npm run openapi:validate`, test d'export JSON personnel et test du cron de purge.
- **Critères de validation** : Dépôt propre, OpenAPI synchronisé et obligations CDP/RGPD couvertes techniquement.
