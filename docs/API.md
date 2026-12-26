# Guide d'utilisation de l'API SCODI

La spécification formelle de l'API est disponible dans [`docs/openapi.yaml`](./openapi.yaml) au format **OpenAPI 3.1.0**.

## 1. Points d'entrée

| Préfixe | Statut | En-tête de réponse |
| --- | --- | --- |
| `/api/v1` | Version principale | `X-API-Version: v1` |
| `/api` | Compatibilité legacy | `X-API-Version: legacy` |

Les deux préfixes montent le même routeur applicatif (`createApiRouter()`). Les nouveaux clients doivent utiliser `/api/v1`.

## 2. Authentification

Le middleware `isAuthenticated` accepte trois mécanismes :

1. **Cookie de session** : `connect.sid` (session Express).
2. **En-tête Bearer JWT** : `Authorization: Bearer <jwt>`.
3. **Paramètre de requête** : `?token=<jwt>`.

### Limitation de débit (Rate Limiting)

- Endpoints d'authentification (`/auth/login`, `/auth/register`, `/users/register`) : **20 requêtes / 15 minutes** (`authLimiter`).
- Routes `/api` (et `/api/v1` normalisées) : **300 requêtes / 1 minute** (`apiLimiter`).

## 3. Multi-domaines et en-tête `X-Domain`

> **Important :** L'en-tête `X-Domain` est un **indicateur de contexte uniquement** et ne constitue **jamais** une autorisation.

- L'autorisation d'accès à un domaine est vérifiée côté serveur via le middleware `checkDomain`, qui contrôle les affectations enregistrées dans la table `user_domains` (`domain` fixe ou `allowedDomains`).
- Seul le rôle `SuperAdmin` contourne cette vérification de domaine.
- Une requête présentant un `X-Domain` falsifié ou non autorisé pour l'utilisateur authentifié est rejetée (`403 Forbidden`).

## 4. Idempotence (`X-Idempotency-Key`)

Les requêtes mutantes peuvent inclure l'en-tête optionnel `X-Idempotency-Key` (longueur maximale : **255 caractères**).

- **TTL** : **72 heures**.
- **Unicité** : isolée par utilisateur, méthode HTTP, chemin et clé.
- **Rejeu** : si la même clé et le même `request_hash` sont soumis après complétion, la réponse mémorisée est rejouée avec l'en-tête `X-Idempotency-Replayed: true`.
- **Verrouillage concurrent** : bail initial de **15 secondes** renouvelé toutes les **5 secondes** avec jeton de fencing (`lock_token`). Une requête concurrente pendant le traitement reçoit `409 IDEMPOTENCY_CONCURRENT_IN_PROGRESS`.
- **Conflit de contenu** : même clé avec un corps différent → `422 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.
- **Exclusions** : `multipart/form-data`, `/api/attachments/chunk`, `/api/shapefile/upload`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/register`.

## 5. Verrouillage optimiste (`409 VERSION_CONFLICT`)

Plusieurs routes de mutation vérifient la version de la ressource avant mise à jour (de manière rétrocompatible : un client qui ne fournit pas de version reste accepté). L'extraction de la version attendue suit cet ordre de priorité :

1. En-tête `If-Match`
2. En-tête `X-Resource-Version`
3. Champ JSON `body.expectedVersion`
4. Champ JSON `body.version`

### Routes couvertes

1. `PUT /hunters/:id`
2. `PUT /hunters/:id/activate`
3. `PUT /hunters/:id/suspend`
4. `PUT /permits/:id`
5. `PATCH /permits/:id/suspend`
6. `PATCH /reboisement/reports/:id/status`
7. `PUT /infractions/infractions/:id`
8. `PATCH /messages/:id/content`
9. `POST /permit-requests/:requestId/{process,approve,reject,reexamine,deliver}`
10. `PATCH /alerts/:alertId/status`
11. `POST /declaration-especes/:declarationId/review`
12. `PATCH /hunting-activities/admin/prelevements/declaration/:id`

Les lectures (`GET`) ne déclenchent jamais `409 VERSION_CONFLICT`.

## 6. Conformité RGPD / CDP (Droit d'accès et portabilité)

- **Export personnel** : `GET /api/v1/auth/me/export` (ou `/api/auth/me/export`) retourne une archive JSON des données du compte authentifié (profil, domaines, profil chasseur, permis, demandes, rapports et historique récent), sans mot de passe, jeton ni secret. Ajouter `?download=1` pour forcer le téléchargement en pièce jointe (`Content-Disposition: attachment`).

## 7. Synchronisation offline et pièces jointes

- **Synchronisation par lot** : `POST /api/v1/sync/batch` (opérations `create` uniquement).
- **Téléversement fragmenté** : `POST /api/v1/attachments/chunk` (exclu du middleware d'idempotence).

## 8. Validation locale de la spécification

```bash
npm run openapi:validate
```
