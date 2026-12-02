# Cartographie Exhaustive des Endpoints Réels — SYSCoDi

**Date de l'extraction :** 2026-12-01  
**Source vérifiée :** Code source réel (`server/index.ts`, `server/routes/index.ts`, et l'ensemble des 44 routeurs dans `server/routes/*.ts`).  
**Convention de montage :** Toutes les routes API ci-dessous sont exposées en double montage sous `/api/v1/...` (recommandé) et `/api/...` (rétrocompatibilité Web/Android/iOS).  
**Règle respectée :** Aucun endpoint inventé ; les routes administratives, destructives ou sensibles sont explicitement marquées **`EXCLU DES TESTS DE CHARGE`**.

> **Légende Coût estimé :** `Faible` (< 10 ms, 1–2 requêtes indexées) · `Moyen` (10–80 ms, jointures/agrégations) · `Élevé` (80–500 ms, PostGIS, N+1, bcryptjs, scans) · `Critique` (> 500 ms ou saturation pool `max=10`).

---

## 1. Authentification & Sessions (`/api/v1/auth/*`, `/api/v1/users/login`)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/api/v1/auth/login` | Public (rate-limit 20/15m/IP) | JSON (credentials → JWT + session) | **Élevé** | **Critique** : `bcryptjs` JS pur bloque l'Event Loop (~60–120 ms) + ~10 requêtes SQL + `authLimiter` bloque les IP NAT partagées. Cible Scénario B (setup / préprod). |
| `POST` | `/api/v1/auth/register` | Public (rate-limit 20/15m/IP) | JSON (création compte) | **Élevé** | **EXCLU** (mutation comptes utilisateurs). |
| `POST` | `/api/v1/auth/logout` | Session/JWT | JSON | Faible | Écriture `session`/`active_sessions`. Préprod uniquement. |
| `GET` | `/api/v1/auth/heartbeat` | Authentifié | JSON (`active`, `expiresAt`) | **Moyen** | **Élevé** : exécuté toutes les 60s/utilisateur + `UPDATE active_sessions` + réécriture `session` (`rolling:true`). Cible Scénarios B & E. |
| `GET` | `/api/v1/auth/me` | Authentifié | JSON (profil + agent + rôle métier) | **Moyen** | Moyen : jointures `users/agents/roles_metier` + `ensureRolesMetierPilotageColumns`. Cible Scénario B. |
| `GET` | `/api/v1/auth/check-username` | Public | JSON (disponibilité) | Faible | Risque énumération + scans si non indexé. |
| `GET` | `/api/v1/auth/check-email` | Public | JSON (disponibilité) | Faible | Risque énumération. |
| `POST` | `/api/v1/auth/verify-password` | Authentifié | JSON (`bcryptjs.compare`) | **Élevé** | Bloque l'Event Loop (`bcryptjs`). **EXCLU**. |
| `GET` | `/api/v1/auth/active-sessions` | Authentifié | JSON (liste sessions actives) | Moyen | Consultation admin/supervision. |
| `POST` | `/api/v1/auth/active-sessions/bulk-delete` | Authentifié (Admin) | JSON (révocation masse) | Moyen | **EXCLU** (destructif / sessions). |
| `DELETE` | `/api/v1/auth/active-sessions/:id` | Authentifié | JSON | Faible | **EXCLU** (destructif). |
| `POST` | `/api/v1/users/login` | Public | JSON (legacy login) | **Élevé** | Doublon legacy. **EXCLU**. |

---

## 2. Consultation des données (Santé, Référentiels, Statistiques, Messagerie, Historique)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Public | JSON (`status`, `uptime`) | Faible | Aucun appel DB. Cible Scénario A. |
| `GET` | `/api/v1/domaines/public/active` | Public | JSON (liste domaines actifs) | Faible | Sans cache (`no-store`). Cible Scénario A. |
| `GET` | `/api/v1/domaines/action-policies/me` | Authentifié | JSON (règles d'actions) | Faible | Cible Scénario B. |
| `GET` | `/api/v1/themes/active` | Public | JSON (thème actif) | Faible | Sans cache (`no-store`). Cible Scénario A. |
| `POST` | `/api/v1/public/support-contact` | Public | JSON (création message support + email) | Moyen | **EXCLU** (spam / envoi email). |
| `GET` | `/api/v1/weapons/types`, `/brands`, `/calibers` | Public | JSON (référentiels armes) | Faible | Sans cache. Cible Scénario A. |
| `GET` | `/api/v1/settings/campaign`, `/campaign-periods`, `/species`, `/species/huntable`, `/weapon-*`, `/zone-types`, `/zone-statuses`, `/protected-zone-types`, `/national-override`, `/agent-permit-access`, `/regional-filter-protected-zones` | Authentifié (certains publics) | JSON (paramètres référentiels) | Faible–Moyen | Sans cache HTTP/Redis, requêtes répétitives. Cible Scénario B. |
| `GET` | `/api/v1/species`, `/api/v1/species/:id` | Authentifié | JSON (espèces taxables) | **Élevé (concurrence)** | **Critique** : utilise un pool séparé **`max: 1`** (`species.routes.ts:9`) sérialisant toutes les requêtes ! Cible Scénario B. |
| `GET` | `/api/v1/messages/inbox` | Authentifié | JSON (boîte de réception enrichie) | **Élevé** | **Critique** : appelé toutes les 5s quand la messagerie est ouverte (`useInternalMessaging.ts`), sans pagination. Cible Scénario B. |
| `GET` | `/api/v1/messages/sent` | Authentifié | JSON (messages envoyés + fils) | **Critique** | **Critique (N+1)** : `Promise.all(getMessagesByParent)` sur tous les messages envoyés, appelé toutes les 5s ! |
| `GET` | `/api/v1/messages/group/inbox` | Authentifié | JSON (messages de groupe) | Moyen | Sans pagination. |
| `GET` | `/api/v1/messages/unread-count` | Authentifié | JSON (`individual`, `group`, `total`) | Moyen | **Élevé** : appelé toutes les 30s par **100 % des utilisateurs connectés** (`useLauncherBadge.ts`). Cible Scénarios B & E. |
| `GET` | `/api/v1/messages/agents` | Authentifié | JSON (annuaire destinataires) | Moyen | Charge la liste des agents autorisés. |
| `POST` | `/api/v1/messages`, `/group`, `/:id/forward` | Authentifié | Multipart / JSON | Élevé | **EXCLU** (écriture + upload BYTEA/disque + Socket.IO/FCM). |
| `PATCH`/`DELETE` | `/api/v1/messages/:id/*`, `/conversation/:id` | Authentifié | JSON | Faible | **EXCLU** (mutation/suppression). |
| `GET` | `/api/v1/stats`, `/stats/national/*`, `/stats/regional/*`, `/stats/region/:region`, `/stats/sector/revenue-by-month`, `/stats/admin/overview` (29 routes) | Authentifié | JSON (agrégats multi-tables) | **Critique** | **Critique** : multiples `Promise.all` parallèles sur `hunters`, `permits`, `taxes`, `infractions`, `history`, sans cache ni vue matérialisée. |
| `GET` | `/api/v1/territorial-kpi/overview` | Authentifié (rôle pilotage) | JSON (KPI multi-domaines) | **Critique** | **Critique** : charge 8+ tables complètes en parallèle (`Promise.all`) + filtrage territorial en JS (sature seul les 10 connexions DB). |
| `GET` | `/api/v1/history`, `/history/regional`, `/history/hunting-declarations`, `/history/:entityType/:entityId`, `/history/user/:userId` | Authentifié / Admin | JSON (journal d'audit) | **Élevé** | Scans de la table `history` volumineuse sans index composites complets. |
| `GET` | `/api/v1/infractions/*` (codes, items, units, saisie-items, agents, contrevenants, infractions, pv, stats — 24 routes GET) | Authentifié + `checkDomain` | JSON / fichiers | **Moyen–Élevé** | Amplifié par 7 requêtes SQL auth+domaine avant contrôleur. |
| `POST`/`PUT`/`PATCH`/`DELETE` | `/api/v1/infractions/*` (24 routes mutation) | Admin/Agent + `checkDomain` | Multipart / JSON | Élevé | **EXCLU** (opérations métier pénales / PV / quittances). |

---

## 3. Alertes & Notifications (`/api/v1/alerts/*`, `/api/v1/push/*`)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/alerts/unread-count` | Authentifié | JSON (`count`) | Faible | **Élevé (volume)** : appelé toutes les 30s par tous les clients (67 req/s à 2 000 VU). Cible Scénarios B, C, E. |
| `GET` | `/api/v1/alerts/map` | Authentifié | JSON (alertes géolocalisées) | **Élevé** | Appelé toutes les 60s par `MapPage.tsx`, jointures multi-tables, sans pagination. Cible Scénario D. |
| `GET` | `/api/v1/alerts/received/:userId` | Authentifié | JSON (boîte alertes + 4 LEFT JOIN) | **Élevé** | **Élevé** : aucune clause `LIMIT`/pagination (`alerts.controller.ts:1323-1337`). Cible Scénario C. |
| `GET` | `/api/v1/alerts/sent/:userId` | Authentifié | JSON (alertes envoyées) | Moyen | Sans pagination. Cible Scénario C. |
| `GET` | `/api/v1/alerts/recipients`, `/:alertId/recipients` | Authentifié | JSON (destinataires) | Moyen | Requêtes utilisateurs/rôles par zone. |
| `POST` | `/api/v1/alerts` | Authentifié | Multipart (audio/image + GPS) | **Critique** | **EXCLU en prod** : création alerte + fan-out notifications SQL + Socket.IO + FCM/WebPush + upload média. |
| `PATCH`/`DELETE` | `/api/v1/alerts/:alertId/read`, `/read-all`, `/user/:userId/read-all`, `/:alertId` | Authentifié | JSON | Faible–Moyen | **EXCLU** (mutation/suppression). |
| `GET` | `/api/v1/alerts/attachment/:key` | Authentifié | Binaire (audio/image) | Élevé | Lecture disque/PostgreSQL BYTEA via Node.js. |
| `GET` | `/api/v1/push/key` | Authentifié | JSON (clé publique VAPID) | Faible | Référentiel statique sans cache. |
| `POST` | `/api/v1/push/subscribe`, `/unsubscribe` | Authentifié | JSON (token FCM/WebPush) | Faible | **EXCLU** (mutation abonnements push). |

---

## 4. Produits forestiers

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/produits-forestiers` (page vitrine SPA) | Public | HTML/JS statique (Nginx) | Faible | **Constat vérifié :** aucun routeur backend dédié aux produits forestiers n'existe encore dans `server/routes/` (`client/src/pages/ProduitsForestiers.tsx` indique explicitement *"Module en cours de développement"*). Cible Scénarios A & C (consultation page vitrine). |

---

## 5. Chasse et permis (`/api/v1/permits/*`, `/hunters/*`, `/guides/*`, `/taxes/*`, `/permit-*`, `/hunting-*`, `/declaration-especes/*`)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/permits` | Authentifié + `checkDomain('CHASSE')` | JSON (liste permis) | **Critique** | **Critique (N+1 explosif)** : pas de `LIMIT` + `Promise.all(computeValidityAndExpiry)` lançant 2–3 requêtes SQL par permis ! |
| `GET` | `/api/v1/permits/search`, `/hunter/active`, `/hunter/my-permits`, `/hunter/:hunterId`, `/region/:region`, `/suspended`, `/:id`, `/:id/reactivation-eligibility` | Authentifié + `checkDomain('CHASSE')` | JSON | Moyen–Élevé | `search` limité à 10 ; `my-permits` et `hunter/active` adaptés aux tests de charge (Scénario C). |
| `GET` | `/api/v1/permits/debug/count` | `checkDomain('CHASSE')` | JSON | Faible | Endpoint de debug encore exposé. |
| `POST`/`PUT`/`PATCH`/`DELETE` | `/api/v1/permits` (`/` , `/:id`, `/:id/renew`, `/generate-number`, `/:id/suspend`, `/suspended/all`, `/batch/delete`, `/sync-status`) | Authentifié + `checkDomain('CHASSE')` | JSON | Élevé | **EXCLU** (émission/renouvellement/suspension de permis officiels + triggers `receipt_registry`). |
| `GET` | `/api/v1/permit-categories`, `/permit-categories/prices` | Authentifié | JSON | **Élevé (concurrence)** | **Critique** : pool dédié **`max: 1`** (`permitCategories.routes.ts:7`) ! Cible Scénario C. |
| `POST`/`PUT`/`DELETE` | `/api/v1/permit-categories/*` | Admin | JSON | Faible | **EXCLU** (tarification officielle). |
| `GET` | `/api/v1/hunters`, `/hunters/all`, `/hunters/region/:region`, `/hunters/departement/:departement` | Authentifié | JSON (liste chasseurs) | **Critique** | **Critique** : pas de pagination + sous-requête `IN (SELECT entity_id FROM history ...)` + `attachRegisteredBy`. |
| `GET` | `/api/v1/hunters/search`, `/me`, `/me/completion-status`, `/me/active-guide`, `/me/dossier-status`, `/my-documents`, `/me/permit-requests`, `/eligible-for-permit`, `/:id` | Authentifié | JSON | Faible–Moyen | `/hunters/search` limité à 25 ; `/hunters/me*` adaptés aux tests chasseurs. |
| `GET` | `/api/v1/hunters/check-id/:id` | Public | JSON | Faible | Utilisé à l'inscription. |
| `POST`/`PUT`/`DELETE` | `/api/v1/hunters/*` | Authentifié | JSON | Moyen | **EXCLU** (création/suspension/suppression dossiers chasseurs). |
| `GET` | `/api/v1/guides`, `/:id`, `/by-departement/:departement`, `/:id/hunters` | Authentifié | JSON | Moyen | Sans pagination sur la liste globale. |
| `POST`/`PUT`/`PATCH`/`DELETE` | `/api/v1/guides/*`, `/guide-hunter-associations/*` | Authentifié | JSON / photo | Moyen | **EXCLU** (opérations métier guides). |
| `GET` | `/api/v1/permit-requests`, `/hunting-permits`, `/permit-validation/hunter/:id/*` | Authentifié | JSON | Moyen | Consultation demandes de permis. |
| `POST`/`DELETE` | `/api/v1/permit-requests/*` (`/approve`, `/reject`, `/deliver`, `/bulk-approve`, `/bulk-reject`, `/request`, etc.) | Authentifié | JSON | Élevé | **EXCLU** (workflow officiel de délivrance). |
| `GET` | `/api/v1/taxes`, `/taxes/hunter/:id`, `/taxes/permit/:id`, `/taxes/:id`, `/taxes/usage` | Authentifié | JSON | Moyen | Cible Scénario C (lecture). |
| `POST`/`PUT`/`DELETE` | `/api/v1/taxes/*` | Authentifié | JSON | Élevé | **EXCLU** (quittances fiscales / `receipt_registry`). |
| `GET` | `/api/v1/hunting-activities`, `/hunter/:id`, `/guide/:id`, `/hunting-reports`, `/declaration-especes/guide-declarations/:hunterId` | Authentifié | JSON | Moyen | Cible Scénario C (lecture). |
| `POST`/`DELETE` | `/api/v1/hunting-reports`, `/declaration-especes/:id/review`, `/hunting-activities/:id` | Authentifié | Multipart / JSON | Moyen | **EXCLU** (déclarations officielles d'abattage). |

---

## 6. Reboisement et pépinières (`/api/v1/reboisement/*` — 27 routes)

> Toutes protégées par `isAuthenticated` + `checkDomain('REBOISEMENT')` (amplification : **7 à 9 requêtes SQL** par appel avant exécution du contrôleur).

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/reboisement/pepinieres/map`, `/zones/map` | Auth + `REBOISEMENT` | JSON (points/zones carte) | Moyen | Sans cache. Cible Scénarios C & D. |
| `GET` | `/api/v1/reboisement/stats/regional`, `/regional/my-sector-agents`, `/activities` | Auth + `REBOISEMENT` | JSON (agrégats régionaux) | Moyen–Élevé | Sans cache. Cible Scénario C. |
| `GET` | `/api/v1/reboisement/reports`, `/reports/consolidation`, `/reports/last`, `/reports/:id` | Auth + `REBOISEMENT` | JSON (rapports CNR quinzaine) | Moyen–Élevé | `/reports/consolidation` consolide production/plants/espèces/terrain. Cible Scénario C. |
| `GET` | `/api/v1/reboisement/localites`, `/species-catalog`, `/species-categories`, `/nursery-types` | Auth + `REBOISEMENT` | JSON (catalogues référentiels) | Faible | Sans cache. Cible Scénario C. |
| `POST`/`PUT`/`PATCH`/`DELETE` | `/api/v1/reboisement/reports*`, `/localites*`, `/species-catalog*`, `/species-categories*`, `/nursery-types*` (15 routes) | Auth + `REBOISEMENT` | JSON | Moyen | **EXCLU** (mutations rapports CNR et catalogues). |

---

## 7. Géolocalisation & PostGIS (`/api/v1/zones/*`, `/protected-zones/*`, `/eco-zones`, `/regions*`, `/departements*`, `/communes*`, `/arrondissements*`, `/statuses/*`, `/shapefile/*`)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/zones` (complet) & `/api/v1/zones?lite=1` | Public | GeoJSON FeatureCollection | **Critique** (complet) / **Faible** (`lite=1`) | **Critique** : complet calcule `ST_Area(Geography)`, `ST_Perimeter(Geography)` et `ST_SimplifyPreserveTopology` sur toutes les zones + filtrage JS + sans cache ! Cible Scénarios A (`lite=1`) & D (complet). |
| `GET` | `/api/v1/zones/counts`, `/api/v1/protected-zones/counts` | Public | JSON (compteurs) | Faible | Cible Scénario A. |
| `GET` | `/api/v1/protected-zones` (`?bbox=...&type=...`) | Authentifié | GeoJSON FeatureCollection | **Critique** | **Critique** : `information_schema.columns` + 2 `LEFT JOIN LATERAL ST_Intersects` + `ST_SimplifyPreserveTopology` + `ST_Transform` + `JSON.parse`/`stringify` sans cache ! Cible Scénario D. |
| `GET` | `/api/v1/regions`, `/departements`, `/communes`, `/arrondissements` | Authentifié | GeoJSON FeatureCollection | **Critique** | **Critique** : `information_schema.columns` à chaque appel + `ST_AsGeoJSON(ST_Transform(ST_Force2D))` **sans simplification** sur toutes les entités (+ `ST_Intersects` sur 550+ communes si `withArrondissement=true`). |
| `GET` | `/api/v1/regions/detect-from-point`, `/departements/detect-from-point` | Authentifié | JSON (point-in-polygon PostGIS) | Moyen | Utilise l'index GIST si `geom` aligné SRID. Cible Scénario D. |
| `GET` | `/api/v1/eco-zones` | Authentifié (masqué par `regions.routes.ts:79` avant `ecoZones.routes.ts`!) | GeoJSON FeatureCollection | **Élevé** | `ST_AsGeoJSON(ST_Transform(geometry, 4326))` sans simplification ni cache. |
| `GET` | `/api/v1/statuses/regions`, `/regions-geojson`, `/departements`, `/communes`, `/arrondissements` | Authentifié | JSON / GeoJSON | **Moyen–Élevé** | **Pollution logs** : `console.log('[DEBUG]...', JSON.stringify(...))` dans les boucles (`statuses.controller.ts:106-250`) ! Cible Scénario D. |
| `GET` | `/api/v1/infractions/resolve-areas` | Auth + `checkDomain` | JSON (résolution spatiale PostGIS) | Moyen | Point-in-polygon administratif. |
| `PUT` | `/api/v1/users/:id/location` | Authentifié | JSON (lat/lon agent) | Faible | **EXCLU** (mutation profil agent). |
| `POST`/`PUT`/`DELETE` | `/api/v1/zones/*`, `/protected-zones/:id`, `/statuses/*`, `/regions/:id`, `/departements/:id`, `/communes/:id`, `/arrondissements/:id`, `/eco-zones/:id`, `/shapefile/*` | Admin | Multipart (SHP/DBF) / JSON | **Critique** | **EXCLU** (CPU/RAM `proj4`/`shapefile` + modifications géométries de référence). |

---

## 8. Téléversement et téléchargement de fichiers

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/api/v1/attachments/chunk`, `/attachments/:hunterId`, `/hunter-documents/:hunterId` | Authentifié | Multipart (`multer`, jusqu'à 50 Mo) | **Critique** | **EXCLU** (règle absolue : jamais de téléversement massif ; saturation disque/RAM/Event Loop). |
| `GET` | `/api/v1/attachments/:hunterId`, `/:hunterId/:docType`, `/hunter-documents/:hunterId*`, `/permit-requests/documents/:hunterId/:docType` | Authentifié | Binaire / JSON | Élevé | Lecture disque / mémoire via processus unique Node.js. |
| `GET` | `/api/v1/messages/:id/attachment`, `/messages/group/:id/attachment`, `/alerts/attachment/:key` | Authentifié | Binaire (disque ou PostgreSQL `BYTEA`) | **Critique** | Charge des fichiers binaires complets en RAM (`Buffer`) depuis PostgreSQL `message_attachment_blobs` ! |
| `GET` | `/api/v1/hunters/:id/photo`, `/guides/:id/photo`, `/hunting-reports/:id/photo`, `/hunting-activities/:id/photo`, `/settings/species/:id/photo`, `/infractions/contrevenants/:id/photo`, `/infractions/pv/:id/file`, `/infractions/codes/documents/:docId/file`, `/uploads/*` | Authentifié (sauf `/uploads/*` direct!) | Binaire (images / PDF) | Élevé | Servi par Node.js au lieu d'un stockage objet S3 / X-Accel-Redirect Nginx. |
| `POST` | `/api/v1/zones/import`, `/zones/import-shapefile`, `/admin/localites/import`, `/shapefile/upload`, `/guides/:id/photo` | Admin / Auth | Multipart | **Critique** | **EXCLU** (import lourd bloquant l'Event Loop). |

---

## 9. Synchronisation mobile & OTA (`/api/v1/sync/*`, `/ota/*`)

| Méthode | URL | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/api/v1/sync/batch` | Authentifié (`isAuthenticated`) | JSON (`deviceId`, `items[]` + `X-Idempotency-Key`) | **Critique** | **Critique** : **aucune borne sur `items.length`**, boucle séquentielle avec appels contrôleurs + `client_mutations` + décodage `base64` photo en RAM. **Uniquement en préprod isolée** (`ALLOW_WRITE_TESTS=true`, Scénario E). |
| `GET` | `/ota/alerte/manifest.json`, `/ota/chasse/manifest.json` | Public (Nginx statique) | JSON (`no-store`) | Faible | Servi directement par Nginx. Cible Scénarios A & E. |
| `GET` | `/ota/bundles/*` | Public (Nginx statique) | Archives `.zip` (`immutable`, 1 an) | Moyen (bande passante) | **Risque saturation bande passante VPS** lors d'une publication OTA simultanée vers 2 000 téléphones (ex : 2 000 × 10 Mo = 20 Go !). |

---

## 10. Socket.IO (`/socket.io/`)

| Protocole | Endpoint / Événement | Auth requise | Type de données | Coût estimé | Risque forte charge / Cible k6 |
| --- | --- | --- | --- | --- | --- |
| `WS` / `Polling` | `/socket.io/?EIO=4&transport=websocket` | Handshake CORS + événement `authenticate` | Trames Engine.IO v4 | **Élevé (concurrence)** | `pingInterval: 10000` (200 pings/s à 2 000 connexions) + `Map` RAM mono-processus + limite `worker_connections` Nginx (défaut 768) + `ulimit -n`. Cible Scénario F. |
| Event C→S | `authenticate` (`userId`) | Aucune vérification JWT côté serveur (risque sécurité documenté) | Entier `userId` | Faible | Cible Scénario F (préprod). |
| Event S→C | `notification` | Émis par `NotificationService.sendToUser` | JSON (`title`, `body`, `data`, `timestamp`) | Faible–Moyen | Fan-out synchrone vers `userSockets` + appels réseau WebPush/FCM en parallèle. |

---

## 11. Administration & Supervision (`EXCLU DES TESTS DE CHARGE`)

> **RÈGLE ABSOLUE :** Tous les endpoints ci-dessous sont **strictement exclus** des tests de charge.

- **Administration chasseurs & dossiers (`/api/v1/admin/*`, 14 routes) :** `/hunter-profiles*`, `/link-hunter-profile`, `/unlink-hunter-profile`, `/toggle-access`, `/create-access`, `/autovalidation-rules*`.
- **Gestion utilisateurs (`/api/v1/users/*`, 16 routes) :** `GET /`, `POST /create-agent`, `PUT /:id`, `DELETE /:id`, `PUT /:id/activate`, `PUT /:id/suspend`, `GET /agents`, `GET /sector-subagents`.
- **Agents, Grades, Affectations, Rôles métier (`/api/v1/agents/*`, `/agent-grades/*`, `/affectations/*`, `/roles-metier/*`, 30 routes) :** CRUD complet des droits hiérarchiques et registres agents.
- **Domaines & Droits multi-domaines (`/api/v1/domaines/*`, `/user-domains/*`, 23 routes admin) :** création/suppression domaines, `POST /domaines/reset-stats` (**hautement destructif**), gestion `action-policies`, `user-domains`.
- **Localités de référence (`/api/v1/admin/localites/*`, 6 routes) :** CRUD + import shapefile/CSV.
- **SuperAdmin Communications (`/api/v1/superadmin/comms/*`, 4 routes) :** lecture et suppression globale d'alertes et messages.
- **SuperAdmin API Center (`/api/v1/superadmin/api-center/*`, 9 routes) :** `/overview`, `/endpoints`, `/auth-domains`, `/idempotency`, `/conflicts`, `/sync`, `/events`, `/openapi`, `/performance` (requêtes `PERCENTILE_CONT` lourdes sur `api_telemetry_events` — à ne jamais exposer en charge).
- **Thèmes & Paramètres système (`POST/PUT/DELETE /api/v1/themes*`, `/settings/*`, `/weapons/*`) :** modification des référentiels et campagnes de chasse.
