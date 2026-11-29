# Catalogue des erreurs et conflits API SCODI

## Récapitulatif des codes HTTP

| Code HTTP | Code applicatif / Cas | Description |
| --- | --- | --- |
| `400` | `INVALID_EXPECTED_VERSION` / Validation | Paramètre ou version attendue invalide (`If-Match`, `X-Resource-Version`, `expectedVersion`, `version`). |
| `401` | Non authentifié | Session `connect.sid` absente/expirée ou jeton JWT invalide/absent (`Authorization: Bearer` ou `?token=`). |
| `403` | Accès refusé / Domaine non autorisé | Rôle insuffisant ou domaine non autorisé dans `user_domains` (`X-Domain` ne donne jamais de droits). |
| `404` | Ressource introuvable | Enregistrement ou route inexistant(e). |
| `409` | `VERSION_CONFLICT` | Conflit de verrouillage optimiste sur l'une des 8 routes couvertes. Inclut `ETag` et `serverRecord`. |
| `409` | `IDEMPOTENCY_CONCURRENT_IN_PROGRESS` | Une requête identique avec le même `X-Idempotency-Key` est en cours de traitement. |
| `422` | `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD` | La même clé `X-Idempotency-Key` a été réutilisée avec une charge utile différente. |
| `429` | Trop de requêtes | Limite atteinte : `authLimiter` (20 req / 15 min) ou `apiLimiter` (300 req / 1 min). |
| `500` | Erreur interne serveur | Erreur inattendue côté serveur. |

## Détail : `409 VERSION_CONFLICT`

Lorsqu'une mutation sur l'une des 8 routes protégées par verrouillage optimiste détecte une divergence entre la version attendue et la version actuelle en base :

- La réponse retourne le statut **`409 Conflict`**.
- L'en-tête **`ETag`** contient la version courante côté serveur.
- Le corps JSON inclut le code `VERSION_CONFLICT`, la version courante et **`serverRecord`** afin de permettre au client de résoudre le conflit ou de rafraîchir son état local.

## Détail : Erreurs d'idempotence (`409` et `422`)

- **`409 IDEMPOTENCY_CONCURRENT_IN_PROGRESS`** : deux requêtes simultanées utilisent la même clé `X-Idempotency-Key` alors que la première détient encore le bail actif (`lease_expires_at`, 15 s renouvelées toutes les 5 s). Le client peut réessayer brièvement avec la même clé.
- **`422 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`** : le `request_hash` ne correspond pas à celui enregistré pour cette clé (isolée par utilisateur, méthode et chemin). Le client doit générer une nouvelle clé UUID pour une nouvelle opération.
