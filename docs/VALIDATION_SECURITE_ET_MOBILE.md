# SCODI - Plan de Validation Sécurité, API, PWA et Mobile (Post-Installation VPS)

> **Statut :** Lot 6D4 - Matrice de tests à exécuter après mise en ligne sur un environnement PostgreSQL + PostGIS réel (avant bascule DNS définitive, Lot 6D5+).

---

## 1. Validation Base de Données, Sécurité et Socle API

### 1.1 Validation PostgreSQL / PostGIS sur base réelle

> **Prérequis bloquant :** `deploy/sql/*` et `deploy/backup/*` ont été rédigés lors du Lot 6D4 mais **n'ont pas encore pu être exécutés contre un serveur PostgreSQL/PostGIS réel**.

Checklist à valider impérativement sur base temporaire puis sur la cible :
1. Exécution sans erreur de `00_extensions_superuser.sql`, du DDL Drizzle, de `01_post_drizzle_objects.sql`, des migrations `0075`-`0077` et de `03_seed_reference_data.sql`.
2. Succès complet de `deploy/sql/02_verify_schema.sql` (extensions, 9 colonnes `version`, vues `agents_regionaux` / `agents_secteurs` / `users_agents_labels`, triggers, index GIST, requête `PERCENTILE_CONT` sur `api_telemetry_events`).
3. Exécution réussie de `deploy/backup/scodi-pg-backup.sh` puis restauration isolée sur `scodi_restore_test` via `deploy/backup/scodi-pg-restore.sh`, y compris vérification du refus catégorique si `scodi_prod` est passé en argument.

### 1.2 Tests d'authentification, SuperAdmin et séparation de privilèges

| Cas de test | Attendu |
| --- | --- |
| Appel route protégée sans cookie ni token | `401 Unauthorized` |
| Appel route `/api/v1/admin/*` ou supervision API avec compte agent/admin non SuperAdmin | `403 Forbidden` |
| Connexion avec le SuperAdmin créé par `scripts/bootstrap-superadmin.ts` | Succès, session + JWT valides, accès supervision API OK |
| Seconde exécution de `scripts/bootstrap-superadmin.ts` | Refus explicite sans modification de base |
| Démarrage API avec `NODE_ENV=production` sans `DATABASE_URL` | Arrêt propre / refus de démarrage (aucun fallback `db-config.json`) |
| Vérification headers et logs | Aucun `Authorization`, cookie, `JWT_SECRET`, `SESSION_SECRET` ou `DATABASE_URL` dans `journald` / logs Nginx |

### 1.3 Tests Multi-domaines, CORS, Idempotence et Concurrence

1. **Multi-domaines (`user_domains` et `X-Domain`) :**
   - Vérifier qu'un utilisateur autorisé uniquement sur `CHASSE` ne peut pas opérer sur `PRODUITS FORESTIERS`, `REBOISEMENT` ou `ALERTE`.
   - Vérifier la bascule légitime de contexte via `X-Domain` pour un compte multi-domaines autorisé.
2. **CORS strict :**
   - Requête depuis `https://<DOMAINE_SCODI>` autorisée.
   - Requête depuis une origine non déclarée dans `CORS_ORIGIN` rejetée.
3. **Cookies HTTPS :**
   - Cookie de session émis avec attributs `HttpOnly`, `Secure`, `SameSite=Lax` (ou configuration choisie via `SESSION_COOKIE_SAMESITE`).
4. **Idempotence (Lot 2 / `0075`) :**
   - Rejeu d'une même `Idempotency-Key` : réponse dédupliquée conforme, ligne persistée dans `idempotency_keys`.
5. **Verrouillage optimiste (Lot 3 / `0076`) :**
   - Double mise à jour concurrente avec même `version` : la première réussit (`version` incrémentée), la seconde retourne `409 VERSION_CONFLICT`.
6. **Supervision API (Lot 6B / `0077`) :**
   - Vérification de l'enregistrement d'événements dans `api_telemetry_events` et affichage des métriques (p95, volume, statuts) côté SuperAdmin.

---

## 2. Matrices de validation PWA et Applications Mobiles Capacitor

Conformément à la décision du projet, la validation doit être réalisée séparément sur les 3 surfaces clients.

### 2.1 PWA Web (`https://<DOMAINE_SCODI>`)

| Scénario | Desktop | Tablette / Mobile navigateur | Attendu |
| --- | --- | --- | --- |
| Chargement initial & Service Worker | [ ] | [ ] | Chargement HTTPS mono-origine sans erreur mixed-content |
| Connexion cookie + JWT (`SameSite=lax`) | [ ] | [ ] | Authentification persistante après rechargement (F5) |
| Changement de domaine (`X-Domain`) | [ ] | [ ] | Permissions et données filtrées sur le domaine actif |
| Upload pièce jointe + téléchargement | [ ] | [ ] | Stockage `/var/lib/scodi/uploads` / `message_attachment_blobs` intact |
| Mode hors ligne puis reconnexion | [ ] | [ ] | File locale synchronisée sans doublon (idempotence) |
| Déconnexion | [ ] | [ ] | Invalidation session côté serveur et nettoyage client |

### 2.2 Application Android `EF Alerte` (`com.eforets.alerte`)

| Scénario | Émulateur / Appareil physique | Attendu |
| --- | --- | --- |
| Build pointant sur `https://<DOMAINE_SCODI>/api` | [ ] | Aucune requête vers `malicounda-api.onrender.com` sur le build cible |
| Authentification WebView (`capacitor://localhost` / origine configurée) | [ ] | JWT + gestion cookie/CORS fonctionnelle sans blocage |
| Géolocalisation + envoi signalement alerte avec média | [ ] | Upload accepté par Nginx (`50M`) et persisté côté VPS |
| Mode hors ligne puis reprise réseau | [ ] | Synchronisation fiable via `Idempotency-Key` |
| Vérification manifest OTA (`/ota/manifest.json`) | [ ] | Réponse `Cache-Control: no-store`, sans application involontaire |
| Non-régression APK migrés vers OVHcloud | [ ] | Toutes les requêtes ciblent `https://syscodi.org` (ancien backend Render décommissionné) |

### 2.3 Application Android/iOS `SN Chasse` (`com.eforets.chasse`)

| Scénario | Android | iOS (macOS + Xcode) | Attendu |
| --- | --- | --- | --- |
| Build pointant sur `https://<DOMAINE_SCODI>/api` | [ ] | [ ] | Appels API/TLS validés sur HTTPS cible |
| Parcours permis, taxes, quittances et chasseurs | [ ] | [ ] | Données cohérentes, `receipt_registry` respecté |
| Concurrence / double validation dossier (`0076`) | [ ] | [ ] | Gestion propre du `409 VERSION_CONFLICT` côté UI |
| Upload dossier / pièces jointes | [ ] | [ ] | Persistance vérifiée hors répertoire de release |
| Vérification OTA (`/ota/manifest.json` et `/ota/bundles/`) | [ ] | [ ] | En-têtes cache conformes (`no-store` vs `immutable`) |

---

## 3. Risques résiduels connus et reportés

Cette section consigne de manière transparente les risques identifiés durant les Lots 6D3/6D4 et non corrigés dans le présent lot conformément aux consignes :

1. **Authentification Socket.IO non durcie (`server/index.ts:502-511`) :**
   - Le gestionnaire `socket.on('authenticate', (userId: number) => ...)` accepte actuellement un `userId` fourni par le client sans vérification cryptographique d'un token JWT ou d'une session serveur authentifiée.
   - **Impact :** risque d'usurpation d'identité / d'abonnement à la room WebSocket d'un autre utilisateur.
   - **Statut :** documenté et **volontairement conservé intact dans le Lot 6D4** ; correction prévue dans un lot applicatif dédié avant exposition finale si requis par le niveau de risque accepté.
2. **Scripts SQL et backup non exécutés sur PostgreSQL/PostGIS réel :**
   - `deploy/sql/00`-`03` et `deploy/backup/scodi-pg-*.sh` n'ont pas pu être testés contre un moteur PostgreSQL réel faute d'instance locale disponible lors de la préparation.
3. **Historique de migrations hétérogène :**
   - `_journal.json` incomplet, doublons de préfixes (`0003`, `0046`), fichiers SQLite historiques (`0027`, `0028`, `0047`) et anciennes migrations de seed (`0053`, `0054`) - maîtrisés uniquement si la procédure hybride de `docs/POSTGRESQL_MIGRATIONS_RUNBOOK.md` est suivie strictement.
4. **Cookies et CORS en WebView Capacitor :**
   - Selon la configuration `server.androidScheme` / origine WebView (`http://localhost` ou `capacitor://localhost`), le partage de cookies avec `SameSite=Lax` peut varier ; le recours au Bearer JWT reste déterminant et `CORS_ORIGIN` doit inclure les origines WebView autorisées si les requêtes proviennent de la WebView native.
5. **Cohérence OTA et versions mobiles :**
   - L'ancien backend Render (`malicounda-api.onrender.com`) et l'ancienne base Supabase ayant été décommissionnés le `2026-12-04`, les terminaux doivent utiliser les versions pointant vers `https://syscodi.org` (`docs/MIGRATION_OVH_CONTINUITE_MOBILE.md`).
6. **Référence cron manquante (`scripts/auto-approve-declarations.ts`) :**
   - `server/index.ts` planifie une tâche cron référençant `scripts/auto-approve-declarations.ts`, fichier absent du dépôt actuel ; à vérifier dans les logs au démarrage et à corriger/nettoyer dans un lot applicatif ultérieur.
7. **Vulnérabilités npm reportées au suivi (Lot 6D2) :**
   - 2 vulnérabilités critiques et 5 hautes subsistent à la racine (liées à des montées majeures non autorisées) et 10 modérées / 1 faible dans `server/`.
