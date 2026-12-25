# DOCUMENT 3 - APPLICATION FLOW (CARTOGRAPHIE DES PARCOURS UTILISATEURS) - SYSCoDi

**Périmètre** : Ensemble des parcours publics, authentifiés, mobiles (APK), Desktop (Electron) et SuperAdmin / Partenaires API vérifiés dans `client/src/App.tsx` (90 routes protégées + 17 routes publiques), `shared/opaqueRoutes.ts`, `client/src/components/layout/*` et les pages associées.

---

## 1. Architecture de navigation et routage opaque

### 1.1 Mécanisme global d'entrée et d'URL opaques
- **Routeur actif** : `wouter` branché sur `useOpaqueBrowserLocation` (`client/src/lib/opaqueRouter.ts` + `shared/opaqueRoutes.ts`).
- **Routes publiques (17 chemins lisibles)** : `/`, `/login`, `/alerte-login`, `/alerte`, `/cites-login`, `/reboisement-login`, `/connexion`, `/register`, `/chasse`, `/alertes`, `/produits-forestiers`, `/reboisement-pepinieres`, `/verify/cites`, `/verify/cites/:token`, `/permit-simple` *(anomalie : devrait être protégée)*.
- **Routes protégées (90 chemins canoniques)** : automatiquement réécrites dans la barre d'adresse sous la forme `/c/<uuid_session>`. Toute saisie manuelle d'une URL canonique protégée (ex. `/superadmin/agents` ou `/hunters`) est interceptée (`/__opaque_blocked__`) et redirige l'utilisateur vers sa page d'accueil métier autorisée.

```mermaid
flowchart TD
  Start(["Arrivée sur l'application (/)"]) --> Channel{"Canal d'exécution ?"}
  Channel -->|"ChasseAPK"| IntroC{"Intro déjà vue ?"}
  IntroC -->|"Non"| ApkIntro["Écran ApkFirstRunIntro"] --> LoginChasse["/login (Chasse)"]
  IntroC -->|"Oui"| LoginChasse
  Channel -->|"AlerteAPK"| IntroA{"Intro déjà vue ?"}
  IntroA -->|"Non"| ApkIntroA["Écran ApkFirstRunIntro"] --> LoginAlerte["/alerte-login (EF Alerte)"]
  IntroA -->|"Oui"| LoginAlerte
  Channel -->|"CitesAPK"| LoginCites["/cites-login (SN e-CITES)"]
  Channel -->|"SN Chasse Desktop"| LoginChasse
  Channel -->|"Navigateur Web"| DomainsQuery["GET /api/domaines/public/active\n(cache local scodi_portal_domains_cache_v1)"]

  DomainsQuery --> WebAllowed{"Canal Web autorisé\net domaines visibles ?"}
  WebAllowed -->|"0 domaine visible / Web coupé"| Stealth["WebStealthGate (image maintenance)\nRaccourci secret Ctrl+Shift+G -> /connexion"]
  WebAllowed -->|"1 seul domaine visible"| AutoLogin["Redirection directe vers le login du domaine"]
  WebAllowed -->|"> 1 domaines visibles"| Portal["Portail HomePage (/)\nSélecteur de domaines + pages vitrines"]

  Portal -->|"Choix Chasse"| LoginChasse
  Portal -->|"Choix Alerte"| LoginAlerte
  Portal -->|"Choix e-CITES"| LoginCites
  Portal -->|"Choix Reboisement"| LoginReb["/reboisement-login"]
  Portal -->|"Choix Produits Forestiers"| PubPF["/produits-forestiers (vitrine en développement)"]
```

---

## 2. Parcours transverses d'authentification, OTP et session

### 2.1 Connexion multi-domaines et aiguillage après authentification

| Écran / Route | Composant | Champs et Boutons | Appels API | Redirection après succès (`getHomePage`) |
|---|---|---|---|---|
| `/login` | `pages/Login.tsx` | Fil d'Ariane `Domaines` (Web si >1 domaine), `identifiant` (username/e-mail/téléphone), `mot de passe`, bouton `Se connecter`, liens `Mot de passe oublié ?` et `Créer un compte` (masqué sur Desktop Electron) | `POST /api/auth/login` (`X-Domain: CHASSE` + métadonnées `deviceSecurityClient`) | `/admin`, `/regional`, `/sector`, `/sous-secteur`, `/brigade`, `/triage`, `/poste-control`, `/amodiataire`, `/guide`, `/hunter` ou `/pilotage` |
| `/alerte-login` | `pages/AlerteLogin.tsx` | Fil d'Ariane `Domaines`, `matricule / identifiant`, `code secret`, boutons `Se connecter`, `Mot de passe oublié ?`, icône `Licence` | `POST /api/auth/login` (`X-Domain: ALERTE`) | `/supervisor` (Superviseur) ou `/default-home` (Agent Alerte) |
| `/cites-login` | `pages/Cites/CitesLogin.tsx` | Fil d'Ariane `Domaines`, onglets/vues `Connexion`, `Créer un compte opérateur (OTP)` et `Mot de passe oublié (OTP)`, lien `Vérifier un permis QR` | `POST /api/auth/login` (`X-Domain: CITES`), `POST /api/public/cites/register/*`, `POST /api/public/cites/password-reset/*` | `/cites` (`CitesWorkspacePage`) |
| `/reboisement-login` | `pages/ReboisementLogin.tsx` | Fil d'Ariane `Domaines`, `identifiant`, `mot de passe`, `Se connecter`, `Mot de passe oublié ?` | `POST /api/auth/login` (`X-Domain: REBOISEMENT`) | `/reboisement/admin`, `/reboisement/regional` ou `/reboisement/departement` |
| `/connexion` | `pages/SystemLogin.tsx` | Identifiant, mot de passe, `Se connecter`, `Mot de passe oublié ?` | `POST /api/auth/login` (`X-Domain: SYSTEM`, limité à 5 échecs/15 min) | `/superadmin/agents` (SuperAdmin) ou accueil domaine |

- **États de chargement** : Bouton de soumission désactivé avec spinner pendant l'appel `POST /api/auth/login` ; lecture instantanée (0 ms) du cache `scodi_portal_domains_cache_v1` pour afficher le lien « Mot de passe oublié ? » sans clignotement.
- **Messages d'erreur gérés** : Identifiants invalides (`401`), canal bloqué (`403 CHANNEL_NOT_ALLOWED`), appareil non autorisé ou build non reconnu (`403 DEVICE_*`), compte suspendu/inactif, bannière d'expiration/remplacement de session (`SESSION_REPLACED` lorsqu'un second appareil se connecte au même compte).

### 2.2 Flux unifié de récupération de mot de passe par OTP (4 étapes sans lien cliquable)

```mermaid
sequenceDiagram
  actor U as Utilisateur
  participant UI as ForgotPasswordDialog / CitesLogin
  participant API as POST /api/auth/* ou /api/public/cites/*
  participant Mail as Serveur SMTP

  U->>UI: 1. Saisit identifiant ou e-mail et valide
  UI->>API: POST /forgot-password (rate-limit IP + compte, plancher 180 ms)
  API-->>Mail: Envoi asynchrone code OTP 6 chiffres (HMAC-SHA256, TTL 10-15 min)
  API-->>UI: 200 Réponse générique anti-énumération (+ e-mail masqué)
  U->>UI: 2. Saisit les 6 chiffres dans CitesOtpVerificationView
  UI->>API: POST /verify-reset-otp (comparaison timingSafeEqual, max 5 essais)
  API-->>UI: 200 Jeton de réinitialisation vérifié (ou 400 secousse erreur)
  U->>UI: 3. Saisit nouveau mot de passe (PasswordStrengthMeter)
  UI->>API: POST /reset-password (consommation atomique WHERE consumed_at IS NULL)
  API-->>Mail: E-mail d'alerte sécurité confirmation changement
  API-->>UI: 200 Révocation sessions actives + WebSockets + incrément password_reset_count
  UI-->>U: 4. Écran Confirmation -> Retour connexion
```

### 2.3 Maintien de session, verrouillage d'inactivité et sortie hors-ligne
- **Heartbeat** : `useSessionHeartbeat.ts` interroge `GET /api/auth/heartbeat` périodiquement ; en cas de révocation (`401 SESSION_REPLACED` / `SESSION_REVOKED`) ou événement Socket.IO `force_logout`, `AuthContext` vide le cache React Query, réinitialise la table d'URL opaques et redirige vers la page de connexion du domaine avec le motif explicite.
- **Verrouillage d'inactivité (`SessionLockOverlay.tsx`)** : Actif **uniquement sur navigateur Web** pour les rôles administratifs ; totalement désactivé sur tous les APK mobiles Capacitor et sur Desktop Electron.
- **Garde de déconnexion hors-ligne (`LogoutPendingGuardDialog.tsx`)** : Si un chasseur ou guide clique sur `Déconnexion` alors que `harvest_outbox` contient des prélèvements non synchronisés, une modale SCODI bloque la perte accidentelle de données et propose d'attendre la synchronisation ou de confirmer la purge locale.

---

## 3. Cartographie des parcours par rôle et domaine

### 3.1 Domaine Chasse - Parcours Chasseur et Guide de chasse
- **Chasseur** (interface épurée sans barre latérale lourde : en-tête vert DEFCCS + barre de navigation basse mobile) :
  1. **Inscription (`/register` - `RegisterForm.tsx`)** : Formulaire en 2 étapes (état civil, nationalité, CNI/passeport, option mineur/tuteur, identifiants) -> `POST /api/auth/register` -> redirection tableau de bord chasseur.
  2. **Complétion profil et pièces (`/hunter`, `/profile`)** : Tant que le profil est incomplet (`!isProfileComplete`), la navigation basse verrouille l'accès aux autres sections ; téléversement des justificatifs WebP (`FileUpload` -> `/api/attachments/*` ou `/api/hunter-documents/*`) et suivi de validation (`GET /api/hunters/me/dossier-status`).
  3. **Demande et consultation de permis (`/permit-request`, `/hunter-permits`, `/gestion-permis`)** : Sélection catégorie/armes -> `POST /api/permit-requests` ; téléchargement de la carte permis PDF avec QR (`PermitCard.tsx`).
  4. **Carnet de chasse en ligne et hors-ligne (`/hunting-reports`, `/hunting-activities`, `/hunting-declarations`)** :
     - Chargement initial `GET /api/carnet/bootstrap` mis en cache IndexedDB (`carnet_cache`).
     - Saisie d'un abattage : choix du permis actif, espèce autorisée, quantité, sexe, capture photo caméra compressée WebP, coordonnées GPS -> écriture optimiste immédiate dans IndexedDB (`harvest_outbox` + `harvest_photos`), puis envoi séquentiel par `harvestOutboxWorker.ts` (Étape 1 : chunks `/api/attachments/chunk` ; Étape 2 : `POST /api/hunting-reports` avec `X-Idempotency-Key`).
- **Guide de chasse (`/guide`, `/guides/associate-hunters`)** :
  - Associe un chasseur par recherche ou scan caméra QR (`qr-scanner`) -> `/api/guides/*` ; saisit des déclarations d'espèces pour les chasseurs associés ; consulte ses alertes et sa messagerie (`/sms`, `/alerts`).

### 3.2 Domaine Chasse - Parcours Amodiataire
- **Navigation** : `AmodiataireNavBar.tsx` (bouton `Actualiser` à gauche, onglets centraux, pilule identité à droite avec statut réseau En ligne/Hors ligne, `À propos` ouvrant `LicenseDialog`, et `Déconnexion`).
- **Écrans (`/amodiataire` - `AmodiatairesPage.tsx`)** : Synthèse concession, Licences, Paiements de redevances, Registre des pisteurs, Activités d'aménagement de l'habitat, Investissements socio-économiques, Carte interactive de la zone amodiée (`AmodiataireMapView.tsx`) et Chat WhatsApp-like (`AmodiataireWhatsAppChat.tsx` -> `/api/amodiataires/chat/*`).

### 3.3 Domaine Chasse - Parcours Agents (Brigade/Triage/Poste, Secteur, Régional, Admin)
- **Sous-agents terrain (`/sous-secteur/*`, `/brigade/*`, `/triage/*`, `/poste-control/*`)** : Tableau de bord local, saisie et suivi des PV d'infractions (`/infractions`), messagerie interne (`/sms`), carte et alertes (pour Sous-Secteur).
- **Agent Secteur (`/sector*`), Agent Régional (`/regional*`) et Administrateur (`/admin`, `/hunters`, `/permits`, `/taxes`, etc.)** :
  - En-tête fin `Header.tsx` (`h-12` Web / `h-10` Desktop) intégrant les raccourcis rapides `Navbar.tsx` et barre latérale `Sidebar.tsx` (auto-repliée entre `768px` et `1099px`).
  - Gestion des chasseurs (`Hunters.tsx` : bouton `Analyse` ouvrant la modale KPI centrée + bouton d'action principal, recherche différée `useDeferredValue`, tableau virtualisé `useVirtualTableWindow` + validation de dossiers).
  - Réception et décision sur les demandes de permis (`PermitRequestReception.tsx`), gestion des permis (`Permits.tsx`), émission des taxes d'abattage (`Taxes.tsx`), gestion des espèces et quotas (`EspecesFauniques.tsx`), gestion des zones et statuts d'ouverture (`RegionsZones.tsx`), carte SIG et atelier `SigWorkbenchBar.tsx` (`MapPage.tsx`), statistiques nationales (`NationalStatistics.tsx`) et archives historiques (`ArchivesPage.tsx`).

### 3.4 Domaine Alerte - Parcours Agent Terrain et Superviseur
- **Agent Alerte (`/default-home`, `/alerts`, `/sms`, `/map`, `/profile`)** : Saisie rapide d'alerte (choix icône nature, GPS automatique, photo WebP, enregistrement vocal, description) -> `POST /api/alerts` ; réception push FCM/WebSocket avec clic deep-link ouvrant directement le détail de l'alerte.
- **Superviseur (`/supervisor` - `SupervisorPage.tsx`)** : Vue consolidée de sa zone de supervision avec carte temps réel (`SupervisorMapCard.tsx`), filtrage par statut (`nouvelle`, `en_cours`, `resolue`), prise en charge et clôture motivée (`PATCH /api/alerts/:id/status`).

### 3.5 Domaine e-CITES - Parcours Opérateur, Instructeur, Signataire, Frontière et Vérificateur Public

```mermaid
flowchart LR
  Reg["Opérateur (/cites-login)\nAuto-inscription OTP 6 chiffres"] --> Draft["Création demande CITES\n(CitesPermitFormDialog)\nSpécimens Blocs A-D + Pièces WebP"]
  Draft -->|"POST /api/cites/permits/:id/submit"| Review["Instruction Autorité de Gestion\n+ Avis Autorité Scientifique\n+ Contrôle automatique quota annuel"]
  Review -->|"Complément requis"| Draft
  Review -->|"Prêt pour signature"| Issue["Signature et Émission Case 13\n(POST /api/cites/permits/:id/issue)\nSceau + QR Token + PDF officiel"]
  Issue --> Border["Contrôle Poste Frontalier Case 14\n(CitesBorderVisaTab - AIBD/Port)\nScan QR + Imputation quantités réelles"]
  Issue --> PublicQR["Vérification Publique Internationale\n(/verify/cites/:token)\nVerdict bilingue FR/EN + PDF serveur"]
  Border --> PublicQR
```

### 3.6 Domaine Reboisement et Observateur Pilotage KPI
- **Reboisement (`ReforestLayout.tsx`)** : Tableaux de bord National (`/reboisement/admin`), Régional (`/reboisement/regional`) et Départemental (`/reboisement/departement`), saisie et consolidation des rapports de quinzaine (`/reboisement/reports`), carte des pépinières et parcelles (`/reboisement/localisation`), catalogue d'essences (`/reboisement/catalogue-especes`) et messagerie (`/reboisement/messagerie`).
- **Observateur Pilotage KPI (`/pilotage` - `TerritorialDashboardPage.tsx`)** : Vue exécutive plein écran en lecture seule (`GET /api/territorial-kpi/overview`), strictement isolée des écrans de gestion par `ProtectedRoute`.

### 3.7 Parcours SuperAdmin et Gouvernance API Multi-Partenaires
- **Gestion RH et Plateforme** : `/superadmin/agents`, `/superadmin/affectations`, `/superadmin/domaines` (interrupteurs temps réel Web / Desktop / APK, auto-inscription, OTP, réinitialisation statistiques), `/superadmin/roles-metier`, `/accounts` (comptes, visibilité menus, politiques d'export, annuaire partenaires API), `/settings`, `/superadmin/theme`.
- **Centre API et Partenaires (`/superadmin/api-center` - `ApiCenterPage.tsx` + `PartnerApiControlTab.tsx` + `PartnerApiBillingSection.tsx`)** :
  1. Consultation télémétrie API, catalogue OpenAPI, santé DB/sessions et Hub Infrastructure VPS (`VpsInfraSection.tsx`).
  2. Gouvernance du catalogue PostgreSQL par domaine (`GET /partners/catalog/db-schema` -> sélection tables/colonnes/sensibilité -> `PUT /partners/catalog/domains/:code`).
  3. Création d'une application partenaire et matrice de permissions à 3 niveaux (`POST/PUT /partners/apps`).
  4. Émission d'une clé API `scodi_live_...` (`POST /partners/keys`), configuration des contacts autorisés téléphone/e-mail, activation de l'approbation d'appareils, export `.json` chiffré par PIN, gestion de l'expiration et révocation.
  5. Gestion des formules tarifaires FCFA, configuration Wave / Orange Money / Tigo-Yas / PI-SPI (liens, alias, cartes QR), validation des preuves de paiement et configuration de la télécommande privée Telegram.
- **Outils Sécurité et Base de données** : `/admin/history` (`SecurityEventsJournal` SOC), `/superadmin/apk-history` (sessions clients et crashs APK), `/superadmin/devices` (liaison matérielle terminaux et registre SHA-256 des builds officiels), `/superadmin/database` (explorateur PostgreSQL complet).

---

## 4. Parcours incomplets, ruptures de flux et incohérences d'interaction identifiés

| Réf. | Localisation exacte | Problème d'interaction ou de parcours vérifié | Sévérité |
|---|---|---|---|
| **FLOW-01** | `client/src/components/layout/Sidebar.tsx:960` et `:1155-1408` | **Double menu latéral pour 4 sous-rôles** : la condition `user?.role === 'sub-agent'` à la ligne 960 affiche tout le menu *Agent Secteur* en plus du menu dédié *Sous-Secteur / Brigade / Triage / Poste de contrôle*. Les liens `/sector*` affichés redirigent ensuite l'utilisateur vers son accueil car `ProtectedRoute` les lui refuse. | **Élevée** |
| **FLOW-02** | `client/src/components/superadmin/PartnerApiControlTab.tsx:1793, 2246`, `PartnerApiBillingSection.tsx:872`, `PartnerApiAccountsTab.tsx:535` | **Actions destructives ou financières en 1 clic sans modale de confirmation** : suppression d'une application partenaire (et de toutes ses clés), révocation immédiate d'une clé API active, validation/prolongation d'un paiement et déconnexion forcée d'une session partenaire s'exécutent sans `AlertDialog` de confirmation. | **Élevée** |
| **FLOW-03** | `client/src/App.tsx:1774` (`MobileBackButtonHandler`) | **Mauvaise détection de l'écran d'accueil sur le bouton Retour Android** : appelle `getHomePage(userRef.current as any)` en passant l'objet `user` au lieu de `(user.role, user.type, ...)`, faussant le déclenchement du double-appui « Appuyez à nouveau pour quitter ». | **Moyenne** |
| **FLOW-04** | `client/src/App.tsx:394` | **Route `/permit-simple` exposée hors `ProtectedRoute`** : rend le formulaire `DemandePermisChasse` accessible sans authentification préalable, provoquant des échecs API 401 à la soumission. | **Moyenne** |
| **FLOW-05** | `client/src/pages/Reboisement/Demandes.tsx`, `Suivi.tsx`, `Communautes.tsx`, `ReforestationDepartementDashboard.tsx` | **Impasse fonctionnelle sur le tableau de bord départemental Reboisement** : les 3 cartes d'accueil mènent exclusivement vers 3 pages vides (« Contenu à venir... ») et omettent un raccourci direct vers `/reboisement/reports` (pourtant fonctionnel). | **Moyenne** |
| **FLOW-06** | `client/src/lib/authenticatedFetch.ts` vs `queryClient.ts` | **Gestion 401 incohérente entre clients HTTP** : les 36 fichiers utilisant `authenticatedFetch` (et les 12 utilisant `citesFetch`) ne déclenchent pas l'événement global `sessionExpired` sur réponse `401`, contrairement à `queryClient.ts`, laissant parfois l'interface sur un écran en erreur au lieu de rediriger proprement vers la reconnexion. | **Moyenne** |
| **FLOW-07** | `client/src/pages/Cites/CitesLogin.tsx:258-260` | **Double toast d'erreur à l'échec de connexion e-CITES** : `apiRequest` émet déjà un toast via `AppErrorDialog`, puis le bloc `catch` local appelle `toast.error(...)` une seconde fois. | **Faible** |
| **FLOW-08** | `MapComponent.tsx:5061`, `AgentDefaultPage.tsx:151`, `AdminHistory.tsx:454` | **3 boîtes de dialogue natives du navigateur (`confirm` / `alert`) restantes**, contraires au standard ergonomique de l'application (qui impose `Dialog` / `AlertDialog` SCODI). | **Faible** |
| **FLOW-09** | `client/src/components/permits/PermitCard.tsx` | **QR Code de permis de chasse sans page publique de vérification** : contrairement au QR e-CITES (`/verify/cites/:token`), scanner un QR de permis de chasse hors application ne dispose pas d'une route publique `/verify/permit/:token`. | **Moyenne** |
| **FLOW-10** | `ApiCenterPage.tsx:286-370` et `PartnerApiControlTab.tsx` | **Rafale d'appels API au chargement initial** : les 9 requêtes React Query des onglets du Centre API partent simultanément dès l'ouverture de la page au lieu d'être conditionnées par l'onglet actif (`enabled: activeTab === ...`). | **Moyenne** |
