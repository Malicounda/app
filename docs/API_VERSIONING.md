# Stratégie de versionnement de l'API SCODI

## 1. Préfixes exposés

SCODI expose simultanément deux préfixes dans `server/routes/index.ts` :

- **`/api/v1`** : version principale recommandée pour tous les clients (Web/PWA, Android, iOS).
- **`/api`** : montage de compatibilité legacy conservé pour les clients existants.

Les deux préfixes pointent vers le même routeur `createApiRouter()`.

## 2. En-tête `X-API-Version`

Chaque réponse API inclut l'en-tête `X-API-Version` (exposé via CORS `exposedHeaders`) :

| Préfixe appelé | Valeur de `X-API-Version` |
| --- | --- |
| `/api/v1/*` | `v1` |
| `/api/*` | `legacy` |

## 3. Normalisation des routes publiques et limites de débit

Dans `server/index.ts`, la fonction `isPublicOrHasOwnAuth` normalise `/api/v1` vers `/api` afin d'appliquer exactement les mêmes règles d'exceptions publiques, de sécurité et de rate limiting (`authLimiter` et `apiLimiter`) aux deux préfixes.

## 4. Rétrocompatibilité

- Toutes les routes historiques `/api/*` restent actives sans rupture.
- Le verrouillage optimiste (Lot 3) reste compatible avec les clients legacy qui n'envoient pas encore de version attendue, tout en protégeant les clients qui fournissent `If-Match`, `X-Resource-Version`, `expectedVersion` ou `version`.
- Les futurs changements incompatibles devront être introduits sous `/api/v2` sans casser `/api/v1`.
