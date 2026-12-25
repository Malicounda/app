# DOCUMENT 1 - PRODUCT REQUIREMENTS DOCUMENT (PRD) - SYSCoDi

**Projet** : SYSCoDi (Système de Contrôle et de Digitalisation - Direction des Eaux, Forêts, Chasses et de la Conservation des Sols du Sénégal - DEFCCS)  
**Périmètre audité** : Monorepo complet (`client/`, `server/`, `shared/`, `migrations/`, `deploy/`, `desktop-chasse/`, `android/`, `ios/`, `scripts/`)  
**Méthode** : Audit statique intégral du code source, des routes Express, des composants React, des schémas Drizzle et des 134 migrations SQL (`[FAIT VÉRIFIÉ]`). Aucune modification de code ni action intrusive sur la production (`https://syscodi.org`).

---

## 1. Légende des états d'implémentation

Conformément aux règles d'audit, aucune fonctionnalité n'est réputée opérationnelle sur la seule existence d'un écran. Chaque brique a été vérifiée sur la chaîne complète **Frontend -> Route API -> Contrôleur / Service -> Table PostgreSQL** :

- **Existante** : Fonctionnalité complète et câblée de bout en bout (UI, API, règles métier et persistance base de données).
- **Partielle** : Fonctionnalité utilisable sur un périmètre réduit, ou dont une couche (UI, garde serveur, cron ou canal mobile) est incomplète.
- **Défectueuse** : Fonctionnalité présente dans le code mais affectée par un bug avéré, une route Express masquée, un double pipeline incohérent ou un défaut de contrôle d'accès (RBAC/IDOR).
- **Absente** : Fonctionnalité non implémentée, écran vitrine/stub « à venir », ou module résiduel mort sans route serveur.

---

## 2. Vue synthétique du portefeuille fonctionnel

| Domaine métier | Code domaine | Canaux supportés | Nombre de sous-modules | Maturité fonctionnelle |
|---|---|---|---|---|
| Gestion cynégétique (Chasse) | `CHASSE` | Web, PWA, APK Android (`SN Chasse`), Desktop Electron (`SN Chasse`), iOS (partiel) | 14 | Élevée (avec 4 anomalies ciblées à corriger) |
| Alertes et surveillance forestière | `ALERTE` | Web, PWA, APK Android (`EF Alerte`), iOS (partiel) | 5 | Élevée (escalade automatique absente) |
| Permis internationaux CITES | `CITES` | Web, PWA, APK Android (`SN e-CITES`) | 6 | Très élevée (conforme Rés. Conf. 12.3 CoP19) |
| Reboisement national | `REBOISEMENT` | Web, PWA | 4 | Moyenne (rapports CNR actifs, 3 sous-modules stubs) |
| Produits forestiers | `PRODUITS FORESTIERS` | Web (vitrine publique uniquement) | 1 | Absente (page publique « en développement ») |
| Cartographie SIG et découpage territorial | Transverse | Web, Desktop, APK | 6 | Très élevée (1 défaut RBAC critique sur suppression zone) |
| Administration, RH Agents et Multi-Domaines | Transverse / `PILOTAGE` | Web, Desktop, APK | 6 | Élevée (3 routes masquées par ordre Express) |
| Gouvernance SuperAdmin et API Multi-Partenaires | `SYSTEM` / SuperAdmin | Web, Desktop, Passerelle REST `/api/partner/v1` | 8 | Très élevée (durcissements sécurité requis) |

---

## 3. Catalogue détaillé des fonctionnalités par domaine

### 3.1 Domaine 1 - Chasse (`CHASSE`)

#### F-CHA-01 : Gestion des profils chasseurs et liaison de comptes
- **État d'implémentation** : **Existante**
- **Description** : Enregistrement, recherche, consultation, modification, activation, suspension et liaison des profils chasseurs aux comptes utilisateurs.
- **Objectif métier** : Tenir le fichier national des chasseurs (résidents, coutumiers, touristes/non-résidents) et contrôler leur éligibilité administrative.
- **Utilisateurs concernés** : Administrateur Chasse, Agent Régional, Agent Secteur, Chasseur (son propre profil), Guide de chasse (chasseurs associés).
- **Actions possibles** : Créer un chasseur (`POST /api/hunters`), modifier avec verrouillage optimiste (`PUT /api/hunters/:id`), activer/suspendre (`PUT /api/hunters/:id/activate|suspend`), lier/délier un compte utilisateur (`POST /api/admin/hunter-profiles/:id/link|unlink`), créer un accès compte (`POST /api/admin/hunter-profiles/:id/create-access`), rechercher par CNI/nom/téléphone.
- **Règles métier** : Unicité du numéro de pièce d'identité/CNI vérifiée (`GET /api/hunters/check-id/:id`) ; verrouillage optimiste HTTP 409 (`version`) lors des mises à jour concurrentes ; filtrage territorial automatique pour les agents régionaux et secteurs.
- **Données manipulées** : Tables `hunters`, `users`, `history`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CHASSE')` ; création publique contrôlée lors de l'auto-inscription si `allow_self_registration = true` sur le domaine Chasse ; opérations d'administration réservées à `isAdminAgentOrSubAgent`.
- **Résultats attendus** : Fiche chasseur persistée, journalisée dans `history`, synchronisée avec le compte utilisateur lié.
- **Cas d'erreur** : `400` validation Zod, `403` hors périmètre régional, `404` chasseur introuvable, `409 VERSION_CONFLICT` ou doublon d'identifiant.

#### F-CHA-02 : Vérification des dossiers chasseurs et règles d'auto-validation
- **État d'implémentation** : **Existante**
- **Description** : Contrôle pièce par pièce des 7 justificatifs réglementaires du dossier chasseur et moteur de règles d'auto-validation par campagne, territoire ou agent.
- **Objectif métier** : Garantir la conformité documentaire avant délivrance d'un permis tout en accélérant le traitement récurrent.
- **Utilisateurs concernés** : Administrateur, Agent Régional, Agent Secteur, Chasseur (consultation de l'état de son dossier via `/api/hunters/me/dossier-status`).
- **Actions possibles** : Valider un dossier ou une pièce (`/api/admin/hunter-profiles/:id/validate`), invalider avec motif (`/invalidate`), re-soumettre une pièce invalidée, configurer les modes `manual`, `rules` ou `all` (`/api/admin/autovalidation-rules/*`).
- **Règles métier** : Verrouillage des pièces validées pour la campagne active ; déverrouillage ciblé lors d'une invalidation motivée ; réinitialisation possible à l'ouverture d'une nouvelle campagne cynégétique.
- **Données manipulées** : Tables `hunter_dossier_verifications`, `hunter_autovalidation_rules`, `hunter_attachments`, `hunting_campaigns`.
- **Permissions nécessaires** : `isAuthenticated` + `isAdminAgentOrSubAgent` + `checkDomain('CHASSE')` (lecture personnelle chasseur sur `/me/dossier-status`).
- **Résultats attendus** : Statut documentaire calculé par pièce et globalement pour la campagne courante.
- **Cas d'erreur** : `400` motif d'invalidation manquant, `403` pièce déjà validée non modifiable par le chasseur, `404` profil inexistant.

#### F-CHA-03 : Téléversement et stockage des pièces justificatives chasseurs
- **État d'implémentation** : **Défectueuse** *(double pipeline concurrent et faille IDOR)*
- **Description** : Téléversement, aperçu et suppression des pièces du dossier chasseur (photo d'identité, CNI/passeport, permis de port d'arme, assurance, quittance, certificat médical, etc.) avec support d'envoi par blocs (chunked upload) hors-ligne.
- **Objectif métier** : Dématérialiser les justificatifs KYC et armes des chasseurs avec résilience réseau mobile.
- **Utilisateurs concernés** : Chasseur, Administrateur, Agent Régional, Agent Secteur.
- **Actions possibles** : Upload standard ou par chunks SHA-256 (`POST /api/attachments/chunk`, `GET /api/attachments/chunk/status`), lecture/suppression via `/api/attachments/:hunterId/:documentType` **et** via le pipeline legacy `/api/hunter-documents/:hunterId/:documentType`.
- **Règles métier** : Compression WebP côté client (`shared/imageCompression.ts`) ; stockage hybride S3 (`s3://`) avec repli PostgreSQL `BYTEA` sur `hunter_attachments` ; photo portrait modifiable uniquement par le personnel habilité (`hunter_photo`).
- **Données manipulées** : Tables `hunter_attachments` (pipeline principal S3/BYTEA) **et** `hunter_documents` (pipeline parallèle Base64).
- **Permissions nécessaires** : Actuellement `isAuthenticated` uniquement sur les deux routes (**anomalie critique** : absence de vérification d'appartenance `req.user.hunterId === hunterId` ou rôle staff -> vulnérabilité IDOR/BOLA documentée dans `SECURITY_AUDIT.md`).
- **Résultats attendus** : Pièce stockée et rattachée au dossier chasseur.
- **Cas d'erreur et défauts constatés** :
  1. **Split-brain fonctionnel** : `HunterForm.tsx` et `HunterDetails.tsx` utilisent `/api/attachments/*`, tandis que `DemandePermisChasse.tsx`, `PermitRequestReception.tsx` et `Hunter/Dashboard.tsx` appellent encore `/api/hunter-documents/*`.
  2. **IDOR critique** sur la lecture/écriture/suppression des documents d'autrui.
  3. **Risque XSS** si un fichier déclaré avec un MIME HTML/SVG est servi en `inline=1`.

#### F-CHA-04 : Catégories de permis et grille tarifaire
- **État d'implémentation** : **Existante**
- **Description** : Référentiel des catégories de permis (petite chasse, grande chasse, gibier d'eau, touriste, coutumier) et tarifs associés en FCFA.
- **Objectif métier** : Paramétrer les droits et redevances applicables par type de chasseur et par campagne.
- **Utilisateurs concernés** : Administrateur Chasse (écriture), tous rôles Chasse (lecture).
- **Actions possibles** : Lister, créer, modifier, supprimer des catégories et leurs prix (`/api/permit-categories`, `/api/permit-categories/prices`).
- **Règles métier** : Vérification `role === 'admin'` sur les écritures (note : bloque un SuperAdmin dont la colonne `users.role` ne vaut pas `'admin'`).
- **Données manipulées** : Tables `permit_categories`, `permit_category_prices`.
- **Permissions nécessaires** : `isAuthenticated` (lecture), rôle `admin` (écriture).
- **Résultats attendus** : Tarifs appliqués automatiquement lors des demandes et délivrances de permis.
- **Cas d'erreur** : `403` rôle non admin, `400` montant invalide.

#### F-CHA-05 : Demandes de permis de chasse et instruction
- **État d'implémentation** : **Défectueuse** *(absence de garde RBAC sur l'approbation et stub de validation)*
- **Description** : Soumission d'une demande de permis par un chasseur ou un agent, réception en file d'instruction, approbation, rejet, réexamen, délivrance et traitement par lot.
- **Objectif métier** : Encadrer le circuit administratif avant émission officielle du permis de chasse.
- **Utilisateurs concernés** : Chasseur (dépôt et suivi), Agent Secteur, Agent Régional, Administrateur (instruction et décision).
- **Actions possibles** : Soumettre (`POST /api/permit-requests`), instruire (`POST /:requestId/process`, `approve`, `reject`, `reexamine`, `deliver`, `bulk-approve`, `bulk-reject`), supprimer (`DELETE /:requestId`).
- **Règles métier prévues** : Vérification préalable de complétude du dossier chasseur et validation réservée aux agents/administrateurs.
- **Données manipulées** : Tables `permit_requests`, `permits`, `hunters`.
- **Permissions nécessaires** : Actuellement seulement `isAuthenticated` + `checkDomain('CHASSE')` sur `server/routes/permit-requests.routes.ts`.
- **Résultats attendus** : Transition d'état contrôlée et création du permis à l'approbation/délivrance.
- **Cas d'erreur et défauts constatés** :
  1. **Faille RBAC critique** : `approve`, `reject`, `process`, `reexamine`, `deliver`, `bulk-approve`, `bulk-reject` et `DELETE /:requestId` ne vérifient aucun rôle (`isAdmin` / `isAdminAgentOrSubAgent` absent).
  2. **Validation stubbée** : `validateHunterForPermitRequest` (`permit-requests.routes.ts:8-20`) retourne systématiquement `canCreatePermit: true, completionPercentage: 100`.
  3. **Endpoint non implémenté** : `GET /api/permit-requests/documents/:hunterId/:documentType` renvoie `501 Not Implemented`.
  4. **Exposition route publique** : `/permit-simple` est monté hors `ProtectedRoute` dans `client/src/App.tsx:394`, et `server/routes/permit-requests-simple.routes.ts` est un fichier mort non monté.

#### F-CHA-06 : Validation pré-permis dédiée (`permit-validation`)
- **État d'implémentation** : **Partielle** *(service backend orphelin)*
- **Description** : API dédiée vérifiant l'éligibilité et le taux de complétude d'un chasseur avant création de permis (`/api/permit-validation/hunter/:hunterId/*`).
- **Objectif métier** : Bloquer la création de permis si les pièces obligatoires manquent.
- **Utilisateurs concernés** : Agents et Administrateurs.
- **Actions possibles** : `GET /validation`, `GET /validate-permit-creation`, `GET /completeness`.
- **Règles métier** : Calcul des pièces présentes dans `server/utils/permitValidation.js`.
- **Données manipulées** : Tables `hunters`, `hunter_documents`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CHASSE')`.
- **Résultats attendus / Constat** : Monté côté serveur mais **aucun composant de `client/src/` ne l'appelle** (remplacé fonctionnellement par `hunterDossierVerification.ts`).

#### F-CHA-07 : Délivrance, gestion, renouvellement, suspension et carte QR des permis
- **État d'implémentation** : **Existante** *(vérification publique du QR permis chasse **Absente**)*
- **Description** : Cycle de vie complet des permis délivrés, génération PDF/carte permis avec QR Code, renouvellement, suspension individuelle ou groupée, synchronisation de statut d'expiration.
- **Objectif métier** : Émettre les titres officiels de chasse et contrôler leur validité temporelle et territoriale.
- **Utilisateurs concernés** : Administrateur, Agent Régional, Agent Secteur, Chasseur (consultation et téléchargement PDF de ses permis).
- **Actions possibles** : CRUD `/api/permits`, `POST /:id/renew`, `PATCH /:id/suspend` (avec verrouillage optimiste), `DELETE /suspended/all`, `POST /batch/delete`, `POST /sync-status`, export PDF (`PermitCard.tsx`, `permitPdfDownload.ts`).
- **Règles métier** : Calcul d'expiration selon la campagne cynégétique et la catégorie ; interdiction de suppression simple d'un permis lié à des taxes actives (avec trigger SQL `trg_mark_tax_permit_deleted_at` sur suppression par lot).
- **Données manipulées** : Tables `permits`, `hunters`, `taxes`, `hunting_campaigns`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CHASSE')` + filtrage par rôle/territoire dans `permits.routes.ts`.
- **Résultats attendus** : Permis actif numéroté, PDF imprimable avec QR Code.
- **Cas d'erreur et limites** : `409 VERSION_CONFLICT` sur édition concurrente ; route debug `GET /api/permits/debug/count` exposée par erreur à tout utilisateur authentifié du domaine Chasse ; absence d'endpoint public `/verify/permit/:token` pour vérifier un QR de permis de chasse sans connexion (contrairement à e-CITES).

#### F-CHA-08 : Carnet de chasse hors-ligne, activités, déclarations et rapports d'abattage
- **État d'implémentation** : **Existante** *(tâche cron d'auto-validation **Défectueuse**)*
- **Description** : Saisie terrain en ligne et hors-ligne des sorties et prélèvements fauniques (espèce, sexe, quantité, coordonnées GPS, photo compressée WebP, arme/munitions), synchronisation différée bidirectionnelle et validation par les agents.
- **Objectif métier** : Assurer le suivi des quotas d'abattage même en zone blanche sans couverture réseau (ZIC, zones amodiées).
- **Utilisateurs concernés** : Chasseur, Guide de chasse, Amodiataire, Agent Secteur, Agent Régional, Administrateur.
- **Actions possibles** : Bootstrap et delta-sync ETag (`GET /api/carnet/bootstrap`, `GET /api/carnet/sync`), envoi outbox 2 étapes (`POST /api/attachments/chunk` puis `POST /api/hunting-reports` avec `X-Idempotency-Key`), revue des déclarations guide (`POST /api/declaration-especes/:declarationId/review`), administration des prélèvements (`/api/hunting-activities/admin/prelevements/*`), batch sync (`POST /api/sync/batch`).
- **Règles métier** : Idempotence serveur 72h (`idempotency_keys`) ; vérification d'intégrité SHA-256 des chunks (`422` si corrompu) ; repli photo par défaut de l'espèce (`resolveSpeciesDefaultPhoto`) lorsqu'aucune photo terrain n'est fournie ; effacement local des données sensibles du carnet à la déconnexion (`wipeCarnetOfflineData`) avec alerte si des envois sont en attente (`LogoutPendingGuardDialog`).
- **Données manipulées** : Tables PostgreSQL `hunting_reports`, `hunted_species`, `hunting_activities`, `declaration_especes`, `especes`, `idempotency_keys`, `client_mutations` + IndexedDB v7 (`carnet_cache`, `harvest_outbox`, `harvest_photos`).
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CHASSE')`.
- **Résultats attendus** : Synchronisation sans doublon dès le retour réseau et mise à jour des compteurs de prélèvements.
- **Cas d'erreur et défaut constaté** : Le cron toutes les 30 minutes dans `server/index.ts:840-866` tente d'importer `scripts/auto-approve-declarations.ts`, fichier **absent du dépôt**, provoquant un échec silencieux de l'auto-approbation périodique.

#### F-CHA-09 : Gestion des guides de chasse et associations Guide-Chasseur
- **État d'implémentation** : **Existante**
- **Description** : Enregistrement des guides de chasse agréés, affectation aux zones, photo professionnelle, association aux chasseurs encadrés (y compris par scan QR) et déclaration d'abattage pour le compte d'un chasseur accompagné.
- **Objectif métier** : Encadrer l'accompagnement obligatoire des chasseurs touristes et le suivi des guides par zone.
- **Utilisateurs concernés** : Guide de chasse, Chasseur, Administrateur, Agent Régional, Agent Secteur.
- **Actions possibles** : CRUD `/api/guides/*`, upload/lecture photo, rattachement/détachement chasseur (`/api/guide-hunter-associations/*`), tableau de bord guide (`GuideDashboard.tsx`).
- **Règles métier** : Filtrage régional/secteur pour les agents ; un guide ne voit et ne déclare que pour les chasseurs qui lui sont activement associés.
- **Données manipulées** : Tables `hunting_guides`, `guide_hunter_associations`, `zone_guides`, `users`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CHASSE')`.
- **Résultats attendus** : Association active permettant les déclarations conjointes dans le carnet.
- **Cas d'erreur** : `403` chasseur non associé, `404` guide introuvable.

#### F-CHA-10 : Gestion des zones amodiées, amodiataires et messagerie dédiée
- **État d'implémentation** : **Existante**
- **Description** : Espace complet pour les concessionnaires de zones amodiées : licences d'amodiation, suivi des redevances/paiements, registre des pisteurs, activités d'aménagement de l'habitat, investissements socio-économiques locaux (avec validation administrative), carte dédiée et messagerie directe/groupe avec pièces jointes.
- **Objectif métier** : Piloter les cahiers des charges contractuels des zones amodiées et leurs retombées écologiques et communautaires.
- **Utilisateurs concernés** : Amodiataire, Administrateur, Agent Régional, Agent Secteur.
- **Actions possibles** : 25 endpoints sous `/api/amodiataires/*` + 6 endpoints sous `/api/amodiataires/chat/*` (`AmodiatairesPage.tsx`, `AmodiataireNavBar.tsx`, `AmodiataireWhatsAppChat.tsx`).
- **Règles métier** : Soumission des bilans habitat et investissements socio-économiques par l'amodiataire, revue/approbation par l'administration ; isolation par concession pour le rôle `amodiataire`.
- **Données manipulées** : Tables `amodiataires`, `amodiataire_licences`, `zone_amodiation_payments`, `zone_pisteurs`, `amodiataire_habitat_activities`, `amodiataire_socio_investments`, `amodiataire_group_messages`, `amodiataire_group_reads`.
- **Permissions nécessaires** : `isAuthenticated` + contrôle du rôle `amodiataire` ou staff Chasse.
- **Résultats attendus** : Tableaux de bord financiers/écologiques consolidés et communication tracée.
- **Cas d'erreur** : `403` accès à une autre concession, `400` pièce justificative invalide.

#### F-CHA-11 : Référentiel des espèces fauniques, campagnes, taxes d'abattage et armes
- **État d'implémentation** : **Existante** *(1 route secondaire `/api/taxes/usage` **Défectueuse**)*
- **Description** : Gestion du catalogue des espèces (statut de protection, annexe CITES, quota, photo par défaut, caractère chassable/taxable), ouverture/fermeture des campagnes cynégétiques par catégorie, émission des quittances de taxes d'abattage et référentiel des types/marques/calibres d'armes.
- **Objectif métier** : Appliquer la réglementation faunique et tracer les recettes fiscales d'abattage.
- **Utilisateurs concernés** : Administrateur (paramétrage espèces/campagnes/armes), Agents et Administrateurs (émission taxes), Chasseurs/Guides (lecture référentiels et taxes personnelles).
- **Actions possibles** : `/api/settings/species/*`, `/api/settings/campaign*`, `/api/species/*`, `/api/taxes/*`, `/api/weapons/*`.
- **Règles métier** : Numérotation des taxes et registre des quittances (`receipt_registry`) ; périodes d'ouverture distinctes par catégorie de gibier.
- **Données manipulées** : Tables `especes`, `authorized_species`, `taxe_especes`, `taxes`, `receipt_registry`, `hunting_campaigns`, `hunting_campaign_category_periods`, `weapon_types`, `weapon_brands`, `weapon_calibers`.
- **Permissions nécessaires** : Lecture publique/authentifiée sur armes et espèces ; écriture `isAdmin` sur `weapons` et `settings`, **mais absence de `isAdmin` sur `POST/PUT/DELETE /api/species`** (anomalie RBAC à corriger).
- **Cas d'erreur et défaut constaté** : Dans `server/routes/taxes.routes.ts`, `GET /usage` (ligne 831) est déclaré après `GET /:id` (ligne 250) : Express interprète `"usage"` comme un `:id` et masque la route.

#### F-CHA-12 : Contentieux, procès-verbaux et infractions forestières/fauniques
- **État d'implémentation** : **Existante**
- **Description** : Saisie et suivi des infractions, contrevenants, agents verbalisateurs, procès-verbaux, saisies (groupes, articles, unités), barèmes du code forestier/chasse, quittances de transaction/amende et photos de constat.
- **Objectif métier** : Digitaliser la police forestière et cynégétique du terrain (brigades, triages, postes de contrôle, secteurs) jusqu'au niveau national.
- **Utilisateurs concernés** : Administrateur, Agent Régional, Agent Secteur, Sous-Secteur, Brigade, Triage, Poste de contrôle.
- **Actions possibles** : 48+ routes sous `/api/infractions/*` (`Infractions.tsx` et vues sous-agents), import de codes d'infraction, verrouillage optimiste sur `PUT /api/infractions/infractions/:id`.
- **Règles métier** : Statut payé/en cours selon présence de quittance ; cloisonnement hiérarchique et territorial ; verrouillage optimiste HTTP 409.
- **Données manipulées** : Tables `infractions`, `contrevenants`, `contrevenants_infractions`, `proces_verbaux`, `agents_verbalisateurs`, `code_infractions`, `code_infraction_items`, `code_infraction_documents`, `code_item_units_config`, `units`, `saisie_groups`, `saisie_items`, `lieux`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain` + `isAdminOrAgent` / `isAdmin`.
- **Résultats attendus** : PV numéroté, saisies inventoriées, statistiques contentieuses consolidées.
- **Cas d'erreur** : `409 VERSION_CONFLICT`, `403` rôle chasseur non autorisé (note : supprimer la route de test `GET /api/infractions/test-resolve` laissée en production).

#### F-CHA-13 : Statistiques nationales, archives historiques et pilotage territorial KPI
- **État d'implémentation** : **Existante** *(1 route d'historique `/api/history/user/:userId` **Défectueuse**)*
- **Description** : Tableaux de bord analytiques multi-échelles (national, régional, secteur), matrices de recettes, archives historiques pluriannuelles de chasse et de pression régionale (import/seed officiel), et vue dédiée d'observateur de pilotage territorial (`/pilotage`).
- **Objectif métier** : Fournir aux décideurs (DEFCCS, Ministère, IREF) des indicateurs temps réel et historiques consolidés.
- **Utilisateurs concernés** : Administrateur, SuperAdmin, Observateur KPI (`territorialScope`), Agent Régional, Agent Secteur.
- **Actions possibles** : 33 endpoints `/api/stats/*`, 10 endpoints `/api/archives/*`, `GET /api/territorial-kpi/overview`, 7 endpoints `/api/history/*`, exports CSV/impression gouvernés par `export_action_rules`.
- **Règles métier** : Un compte doté d'un `territorialScope` est confiné en lecture seule à `/pilotage` et `/profile` (`ProtectedRoute.tsx:121-127`).
- **Données manipulées** : Tables `chasse_archives_historiques`, `chasse_archives_pression_regionale`, `history` + agrégations sur `permits`, `taxes`, `hunters`, `hunting_activities`, `infractions`, `alerts`.
- **Permissions nécessaires** : `isAuthenticated` + filtrage territorial + `isAdmin` sur les écritures d'archives.
- **Défaut constaté** : Dans `server/routes/history.routes.ts`, `GET /user/:userId` (protégé par `isAdmin`, ligne 772) est placé après `GET /:entityType/:entityId` (sans `isAdmin`, ligne 746), ce qui masque la route et contourne la garde `isAdmin`.

#### F-CHA-14 : Gestion dédiée des tuteurs et chasseurs mineurs (`guardians`)
- **État d'implémentation** : **Absente** *(code mort résiduel)*
- **Description** : Pages `Hunter/Guardians.tsx`, `Hunter/MinorHunters.tsx` et hook `useGuardians.ts` appelant `/api/guardians/*`.
- **Constat vérifié** : Bien que la table `guardians` existe dans `shared/schema.ts` et que l'inscription (`RegisterForm.tsx`) gère les champs mineur/tuteur en formulaire, **aucune route `/api/guardians` n'existe côté serveur** et les pages ne sont pas montées dans `App.tsx`.

---

### 3.2 Domaine 2 - Alerte (`ALERTE` - EF Alerte)

#### F-ALE-01 : Signalement, qualification et traitement des alertes terrain
- **État d'implémentation** : **Existante**
- **Description** : Création et suivi d'alertes géolocalisées (braconnage, trafic de bois, feux de brousse, autre) avec photo compressée WebP, mémo vocal audio, détection automatique de localité/zone PostGIS et workflow de traitement (`nouvelle` -> `en_cours` -> `resolue`).
- **Objectif métier** : Permettre la remontée immédiate des incidents environnementaux et coordonner l'intervention des brigades des Eaux et Forêts.
- **Utilisateurs concernés** : Agent terrain Alerte, Superviseur Alerte, Agents/Admins Chasse et Reboisement, Chasseurs/Guides, SuperAdmin.
- **Actions possibles** : `POST /api/alerts` (multipart image + audio), `GET /api/alerts/map`, `GET /received/:userId`, `GET /sent/:userId`, `PATCH /:alertId/read`, `PATCH /:alertId/status`, `DELETE /:alertId`.
- **Règles métier** : Anti-doublon temporel et spatial ; traçabilité de l'agent traitant (`treated_by_user_id`, `treated_at`) ; résolution automatique région/département/commune/arrondissement par coordonnées GPS (`resolveAdminAreas.ts`).
- **Données manipulées** : Tables `alerts`, `notifications`, `regions`, `departements`, `communes`, `arrondissements`, `zones`, `protected_zones`.
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain` multi-domaines autorisés.
- **Résultats attendus** : Alerte enregistrée, diffusée instantanément aux agents compétents et positionnée sur la carte SIG (avec halo sonar rouge sur APK mobile).
- **Cas d'erreur** : `400` coordonnées/nature invalides, `403` hors zone superviseur, `409` doublon récent. *(Faille critique : `GET /api/alerts/attachment/:key` est vulnérable au Path Traversal - voir `SECURITY_AUDIT.md`).*

#### F-ALE-02 : Géo-affectation automatique et périmètre Superviseur
- **État d'implémentation** : **Existante**
- **Description** : Ciblage automatique des destinataires d'une alerte selon l'intersection spatiale avec les régions, départements et zones de compétence des agents et superviseurs.
- **Objectif métier** : Diriger chaque alerte uniquement vers les unités territorialement compétentes.
- **Utilisateurs concernés** : Superviseurs et Agents régionaux/secteurs.
- **Actions possibles** : Filtrage automatique serveur (`server/lib/alertZoneScope.ts`, `geoAgentLookup.ts`) et tableau de bord `SupervisorPage.tsx`.
- **Données manipulées** : Tables `users`, `affectations`, `alerts`, `notifications`.

#### F-ALE-03 : Notifications temps réel Socket.IO, Web Push VAPID et FCM natif
- **État d'implémentation** : **Existante**
- **Description** : Diffusion hybride temps réel via WebSockets (`user:<id>` avec adaptateur Redis), notifications navigateur Web Push (VAPID) et notifications natives Android/iOS Firebase Cloud Messaging avec deep-linking à froid (`cold start`).
- **Objectif métier** : Alerter les agents même lorsque l'application mobile est en arrière-plan ou fermée.
- **Utilisateurs concernés** : Tous les utilisateurs authentifiés sur Web et APK (`EF Alerte`, `SN Chasse`, `SN e-CITES`).
- **Actions possibles** : `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, `GET /api/push/key`, réception deep-link `/alerts?alertId=...`.
- **Règles métier** : Nettoyage automatique des jetons expirés (`404`/`410` ou `registration-token-not-registered`) ; bannière non intrusive au premier plan.
- **Données manipulées** : Table `push_subscriptions`.

#### F-ALE-04 : Escalade automatique hiérarchique par délai (SLA)
- **État d'implémentation** : **Absente**
- **Constat vérifié** : Aucune tâche planifiée ni règle de réaffectation automatique n'existe lorsqu'une alerte reste au statut `nouvelle` au-delà d'un délai défini.

---

### 3.3 Domaine 3 - Permis Internationaux e-CITES (`CITES`)

#### F-CIT-01 : Instruction complète et délivrance des permis CITES (CoP19)
- **État d'implémentation** : **Existante**
- **Description** : Dématérialisation intégrale du cycle CITES (exportation, importation, réexportation, certificat) : brouillon, dépôt avec spécimens multi-blocs (A/B/C/D) et pièces jointes, recevabilité/instruction, demande de compléments, avis de l'Autorité Scientifique, mise en signature, signature/émission avec sceau cryptographique, rejet/annulation et enregistrement d'imports externes.
- **Objectif métier** : Assurer la conformité internationale du Sénégal à la Convention CITES (Résolution Conf. 12.3 Rév. CoP19) et lutter contre la fraude documentaire.
- **Utilisateurs concernés** : Requérant/Opérateur (`cites-applicant`), Agent instructeur, Autorité Scientifique, Signataire/Autorité de Gestion, Inspecteur frontalier, Administrateur e-CITES, SuperAdmin.
- **Actions possibles** : 84 routes sous `/api/cites/*` (`CitesWorkspacePage.tsx`, `CitesPermitFormDialog.tsx`).
- **Règles métier** : Contrôle bloquant automatique des quotas annuels nationaux d'exportation (`senegal_quota_annual`, Case 11a) ; séparation stricte des rôles métier CITES (`cites_agent_roles`) ; journalisation immuable de chaque événement dans `cites_events`.
- **Données manipulées** : 19 tables `cites_*` (migration `0094_cites_permits_module.sql` + `citesBootstrap.ts`).
- **Permissions nécessaires** : `isAuthenticated` + `checkDomain('CITES')` + habilitations fines `cites_agent_roles`.

#### F-CIT-02 : Visa douanier et imputation aux postes frontaliers (Case 14)
- **État d'implémentation** : **Existante**
- **Description** : Contrôle aux frontières (AIBD, Port de Dakar, postes terrestres), saisie des quantités réellement exportées/importées (`actual_quantity`), connaissement/LTA, cachet et signature de l'agent frontalier (Case 14).
- **Objectif métier** : Empêcher la réutilisation frauduleuse d'un permis CITES déjà utilisé au passage frontière et comptabiliser les flux réels.
- **Utilisateurs concernés** : Agents des postes frontaliers CITES, Autorité de Gestion.
- **Actions possibles** : Recherche/scan QR, visa `POST /api/cites/permits/:id/endorse` (`CitesBorderVisaTab.tsx`).
- **Données manipulées** : Tables `cites_permits`, `cites_permit_items`, `cites_border_posts`, `cites_events`.

#### F-CIT-03 : Génération PDF officielle A4 Recto/Verso et Designer de gabarit
- **État d'implémentation** : **Existante**
- **Description** : Moteur unifié client/serveur (`shared/citesPdfRenderer.ts` + `server/lib/citesOfficialPdfServer.ts`) produisant le formulaire officiel CITES filigrané avec QR de vérification, signatures et cachets PNG normalisés (Cases 13 et 14), complété par un éditeur visuel de mise en page (`CitesPdfTemplateDesigner.tsx`).
- **Objectif métier** : Garantir un rendu 100 % identique entre le PDF téléchargé par l'opérateur et le PDF officiel affiché lors d'un contrôle QR international.
- **Données manipulées** : Tables `cites_permits`, `cites_signatories`, `cites_settings`.

#### F-CIT-04 : Vérification publique internationale par QR Code et auto-inscription OTP
- **État d'implémentation** : **Existante**
- **Description** : Page publique bilingue FR/EN (`/verify/cites/:token`, `CitesPublicVerifyPage.tsx`) affichant le verdict d'authenticité, l'état de validité/imputation frontalière et le PDF officiel signé ; auto-inscription opérateur et récupération de mot de passe par code OTP à 6 chiffres (`HMAC-SHA256`, `timingSafeEqual`, zéro lien cliquable).
- **Objectif métier** : Permettre aux douanes étrangères et au Secrétariat CITES de vérifier instantanément un permis sénégalais sans compte SYSCoDi.
- **Actions possibles** : `GET /api/public/cites/verify/:token`, `GET /api/public/cites/verify/:token/pdf`, `POST /api/public/cites/register/*`, `POST /api/public/cites/password-reset/*`.
- **Permissions nécessaires** : Public, protégé par `authLimiter` et `checkDistributedRateLimit` anti-énumération (plancher 180 ms).

#### F-CIT-05 : Taxonomie CITES, synchronisation Species+, export XML et rapport annuel
- **État d'implémentation** : **Existante**
- **Description** : Gestion du référentiel taxonomique CITES, quotas annuels, synchronisation avec l'API internationale Species+ (`/api/cites/species/sync-speciesplus`), export XML standardisé d'un permis et génération du rapport annuel CITES (`/api/cites/reports/annual`).
- **Données manipulées** : Tables `cites_species`, `cites_products`, `cites_reference_items`, `cites_purpose_codes`, `cites_permit_types`.

---

### 3.4 Domaine 4 - Reboisement (`REBOISEMENT`) et Produits Forestiers

#### F-REB-01 : Rapports périodiques CNR et consolidation hiérarchique
- **État d'implémentation** : **Existante**
- **Description** : Saisie des rapports de quinzaine/campagne (production de plants, pépinières, espèces, réalisations terrain en hectares), validation avec verrouillage optimiste et consolidation Secteur -> Région -> National.
- **Utilisateurs concernés** : Agent Départemental/Secteur, Agent Régional, Administrateur Reboisement.
- **Actions possibles** : 28 routes `/api/reboisement/*`, pages `ReforestationReports.tsx`, `ReforestationDepartementReports.tsx`, `ReforestationRegionalReports.tsx`, `ReforestationNationalReports.tsx`.
- **Données manipulées** : Tables `reforestation_reports`, `reforestation_production_data`, `reforestation_plants_data`, `reforestation_species_data`, `reforestation_field_data`.

#### F-REB-02 : Cartographie des pépinières/parcelles et catalogue d'essences forestières
- **État d'implémentation** : **Existante**
- **Description** : Référentiel des essences, catégories d'espèces, types de pépinières, localités de reboisement, carte interactive (`Localisation.tsx`) et messagerie du domaine (`ReforestationSMSPage.tsx`).
- **Données manipulées** : Tables `pepinieres`, `reforestation_zones`, `reforestation_localites`, `reforestation_species_catalog`, `reforestation_species_categories`, `reforestation_nursery_types`.

#### F-REB-03 : Demandes de plants, calendrier de suivi des plantations et communautés
- **État d'implémentation** : **Absente** *(écrans stubs)*
- **Constat vérifié** : Les pages `Reboisement/Demandes.tsx`, `Reboisement/Suivi.tsx` et `Reboisement/Communautes.tsx` affichent uniquement des textes provisoires (« Contenu à venir... ») sans table dédiée ni endpoint API. Le tableau de bord départemental (`ReforestationDepartementDashboard.tsx`) pointe uniquement vers ces 3 stubs.

#### F-PFO-01 : Module Produits Forestiers (`PRODUITS FORESTIERS`)
- **État d'implémentation** : **Absente** *(planifiée)*
- **Constat vérifié** : Seule existe la page vitrine publique `ProduitsForestiers.tsx` mentionnant « Module en cours de développement ». Aucune route métier ni table SQL dédiée n'est implémentée.

---

### 3.5 Domaine 5 - SIG, Cartographie et Découpage Territorial

#### F-SIG-01 : Carte interactive multi-couches et SIG Workbench
- **État d'implémentation** : **Existante**
- **Description** : Visualisation cartographique Leaflet / MapLibre GL des zones protégées, ZIC, zones amodiées, régions, départements, communes, localités, prélèvements, infractions, alertes et positions GPS agents ; atelier SIG (`SigWorkbenchBar.tsx`, `/api/sig-workbench/*`) permettant l'aperçu, l'import de 18 formats géospatiaux (Shapefile, KML/KMZ, GeoJSON, GPX, GML, DXF, GPKG, DWG via pont GDAL), la fusion, l'analyse spatiale, le recalcul de surfaces et la composition de cartes imprimables (`MapComposerDialog.tsx`).
- **Objectif métier** : Offrir un SIG métier souverain directement intégré au contrôle forestier et cynégétique.
- **Utilisateurs concernés** : SuperAdmin, Administrateur, Agents, Superviseurs, Amodiataires.
- **Données manipulées** : Tables PostGIS `regions`, `departements`, `communes`, `arrondissements`, `localites`, `zones`, `protected_zones`, `sig_work_layers`.

#### F-SIG-02 : Import Shapefile et éditeur de tables attributaires SIG
- **État d'implémentation** : **Existante**
- **Description** : Détection automatique d'encodage `.dbf` (UTF-8 / Windows-1252 sans mojibake) et de projection (`EPSG:32628` UTM 28N -> `EPSG:4326`), import contrôlé (`/api/shapefile/*`) et édition directe des tables attributaires par le SuperAdmin (`/api/settings/layer-tables/*`).

#### F-SIG-03 : Gestion des zones cynégétiques, zones protégées, éco-zones et statuts d'ouverture
- **État d'implémentation** : **Défectueuse** *(2 failles RBAC critiques et 1 route masquée)*
- **Description** : CRUD des ZIC/zones amodiées (`/api/zones`), zones protégées (`/api/protected-zones`), zones éco-géographiques (`/api/eco-zones`) et ouverture/fermeture territoriale de la chasse (`/api/statuses/*`).
- **Défauts critiques constatés** :
  1. `DELETE /api/zones/:id` (`zones.routes.ts:439` / `zones.controller.ts:826`) et les routes d'écriture `/api/zones` ne vérifient pas le rôle `isAdmin`.
  2. Les 5 routes `PUT /api/statuses/*` et `PUT /api/regions/statuses` (`server/routes/index.ts:195-199`) n'ont aucun contrôle de rôle `isAdmin` : tout utilisateur authentifié peut modifier le statut d'ouverture des régions/départements/communes.
  3. `GET /api/eco-zones` dans `regions.routes.ts:89` (authentifié) masque intégralement `ecoZones.routes.ts` monté plus bas dans `server/routes/index.ts:203`.

---

### 3.6 Domaine 6 - Administration, RH Agents, Messagerie et Plateforme Multi-Domaines

#### F-ADM-01 : Authentification multi-domaines, session active unique et sécurité OTP
- **État d'implémentation** : **Existante** *(route legacy `/api/users/login` et `GET /api/auth/active-sessions` **Défectueuses**)*
- **Description** : Connexion dédiée par domaine (`Login`, `AlerteLogin`, `CitesLogin`, `ReboisementLogin`, `SystemLogin` furtif `Ctrl+Shift+G`), fil d'Ariane Web `LoginDomainsBreadcrumb`, unicité de session active par compte (`singleSession.ts` + révocation WebSocket temps réel), verrouillage d'inactivité Web uniquement (`SessionLockOverlay`, désactivé sur APK et Desktop Electron), réinitialisation de mot de passe et changement d'e-mail par OTP 6 chiffres (`HMAC-SHA256`, `timingSafeEqual`).
- **Défauts critiques constatés** :
  1. `GET /api/auth/active-sessions` (`auth.routes.ts:27`) n'a pas de garde `isAdmin`/`isSuperAdmin` et expose les jetons de session et coordonnées GPS de tous les comptes connectés.
  2. `POST /api/users/login` (`users.routes.ts:1437`) duplique la connexion hors `authLimiter`, hors session unique et sans `token_version`.
  3. `PUT /api/users/:id` (`users.routes.ts:1526`) permet une escalade de privilèges par Mass Assignment (`isSuperAdmin`, `hunterId`).
  4. Le décodage global `Bearer` dans `server/index.ts:492-506` court-circuite la vérification de `token_version` dans `auth.middleware.ts:22-74`.

#### F-ADM-02 : Registre RH des agents, grades, affectations, rôles métier et domaines
- **État d'implémentation** : **Existante** *(2 routes secondaires masquées)*
- **Description** : Gestion centralisée des agents des Eaux et Forêts, grades (`agent_grades`), affectations territoriales et par domaine (`affectations`), rôles métier (`roles_metier`), activation des domaines/canaux Web-Desktop-APK (`domaines`), visibilité dynamique des menus (`nav_menu_rules`) et gouvernance des exports CSV/impression (`export_action_rules`).
- **Défauts de routage constatés** : `GET /api/roles-metier/default` est masqué par `GET /api/roles-metier/:id` ; `GET /api/users/regions-zones` est masqué par `GET /api/users/:id`. Côté frontend, `Sidebar.tsx:960` affiche un double menu aux sous-rôles `sous-secteur`, `brigade`, `triage` et `poste-control`.

#### F-ADM-03 : Personnalisation d'apparence et thèmes institutionnels
- **État d'implémentation** : **Existante** *(garde RBAC manquante sur `/api/themes`)*
- **Description** : Thèmes globaux et par domaine (`theme_systeme`, mode clair/sombre SuperAdmin « The Silent Sentinel ») et outil personnel `AppearanceDialog` (échelle `rem` de 85 % à 115 % avec verrouillage du zoom navigateur, densité, contraste).
- **Défaut constaté** : `POST /api/themes` et `DELETE /api/themes/:id` (`themes.routes.ts`) n'ont que `isAuthenticated` sans `isSuperAdmin`/`isAdmin`.

#### F-ADM-04 : Messagerie interne multi-domaines
- **État d'implémentation** : **Existante** *(2 failles sécurité sur pièces jointes à corriger)*
- **Description** : Messagerie interne 1-à-1 et de groupe par rôle/région/domaine, pièces jointes S3/BYTEA, transfert, édition avec verrouillage optimiste et accusés de lecture.
- **Défauts sécurité constatés** : `offlineAttachment.attachId` vulnérable au Path Traversal et absence de vérification d'appartenance au groupe sur `GET /api/messages/group/:id/attachment`.

---

### 3.7 Domaine 7 - Outils SuperAdmin et Plateforme API Multi-Partenaires

#### F-SUP-01 : Passerelle et Gouvernance API Multi-Partenaires (`/api/partner/v1/*`)
- **État d'implémentation** : **Existante** *(à renforcer sur l'authentification par contact et la révocation JWT)*
- **Description** : Plateforme complète permettant d'exposer en lecture gouvernée des modules et tables PostgreSQL à des organisations partenaires :
  - Gestion des applications clientes (`api_partner_apps`) et gouvernance à **3 niveaux** (Niveau 1 Domaine -> Niveau 2 Module/Table dynamique -> Niveau 3 Champs autorisés, avec modèle d'intersection `App ∩ User ∩ SuperAdminRestrictions`).
  - Génération de clés `scodi_live_<24_bytes_base64url>` stockées en `SHA-256` (`key_hash`) + coffre AES-256-GCM (`key_encrypted`) + export `.json` chiffré PBKDF2-SHA256 par code PIN.
  - Association de contacts autorisés par téléphone ou e-mail (`allowed_contacts` / `allowed_phones`), session active unique par identifiant (`api_partner_sessions`) et approbation optionnelle des appareils (`api_partner_devices`).
  - Facturation d'abonnements en FCFA (`api_partner_plans`, modes `exempt` / `paid`), moyens de paiement Wave, Orange Money, Tigo/Yas et PI-SPI UEMOA (liens marchands, alias, cartes QR), soumission et validation atomique des preuves de paiement (`approvePartnerPaymentAndExtendKey` avec `SELECT ... FOR UPDATE`) prolongeant la même clé API.
  - Messagerie support Partenaire <-> SuperAdmin et télécommande privée Telegram (`partnerTelegram.ts`) permettant de valider/rejeter un paiement ou d'autoriser/bloquer un appareil en 1 clic et de répondre aux messages partenaires.
  - Journal d'audit dédié (`api_partner_access_logs`) et annuaire temps réel de présence (`PartnerApiAccountsTab.tsx`).
- **Points à renforcer** : Absence d'OTP/secret individuel lorsqu'une même clé est partagée entre plusieurs contacts ; absence de vérification de `verifyActiveSessionForUser` / `token_version` / suspension sur le Bearer JWT optionnel ; absence de boîtes de confirmation `AlertDialog` avant suppression d'application ou révocation de clé dans l'UI SuperAdmin.

#### F-SUP-02 : Centre de gestion des API, télémétrie et santé des sessions
- **État d'implémentation** : **Existante**
- **Description** : Supervision temps réel des latences (moyenne, p50, p95), codes HTTP, adoption `/api/v1` vs `/api`, catalogue OpenAPI, clés d'idempotence, conflits 409, mutations offline et nettoyage gouverné des sessions PostgreSQL/actives (`ApiCenterPage.tsx`, `superadmin-api-center.routes.ts`).

#### F-SUP-03 : Sécurité des terminaux, builds officiels SHA-256 et anti-capture
- **État d'implémentation** : **Existante** *(plugin natif iOS Swift manquant)*
- **Description** : Politiques d'accès par canal (`WEB_BROWSER`, `DESKTOP_APP`, `ANDROID_APK`, `IOS_IPA`), liaison matérielle (`strict_device_binding` sur Widevine DRM / `ANDROID_ID` / `MACHINE_ID`), registre des empreintes SHA-256 des builds officiels (modes `LOG_ONLY` / `WARN` / `ENFORCE`), blocage natif des captures d'écran (`FLAG_SECURE` Android via `ScodiSecureBridgeActivity`, `setContentProtection(true)` Electron) et garde-fous anti-lockout SuperAdmin (`DevicesPage.tsx`, `deviceSecurity.ts`).

#### F-SUP-04 : Journal SOC / WAF, Diagnostics APK, Explorateur PostgreSQL et Hub VPS
- **État d'implémentation** : **Existante**
- **Description** :
  - **SOC / Événements sécurité** (`SecurityEventsJournal.tsx`, `securityMonitor.ts`) : détection non bloquante SQLi, XSS, Path Traversal, scanners, échecs auth, JWT invalides et pics 5xx avec qualification MITRE ATT&CK.
  - **Sessions Clients et Crashs/Diagnostics** (`ApkHistoryPage.tsx`, `ApkDiagnosticsTab.tsx`) : remontée automatique des crashs JS/promesses/5xx identifiés par `CLIENT_APP_REGISTRY`.
  - **Explorateur PostgreSQL** (`DatabaseExplorerPage.tsx`) : navigation schéma, consultation paginée, exports SQL/CSV/JSON et vidage transactionnel protégé.
  - **Hub Infrastructure VPS** (`VpsInfraSection.tsx`, `superadmin-vps.routes.ts`) : métriques CPU/RAM/disque, snapshots historiques, coffre chiffré AES-256-GCM des accès OVH/VPS et console d'exécution sur liste blanche stricte.
