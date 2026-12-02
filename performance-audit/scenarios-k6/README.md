# Suite de tests de charge k6 — SYSCoDi

> **RÈGLE ABSOLUE :** Ces scripts disposent d'un garde-fou natif (`lib/config.js`) qui **bloque automatiquement** toute exécution ciblant `syscodi.org`, `51.161.161.181`, `malicounda-api.onrender.com` ou `eforets.pages.dev`. Exécutez-les **exclusivement** contre un environnement de **préproduction isolé** représentatif de la production.

## Prérequis

1. Installer **k6** (`v0.50+`) sur la machine injectrice (distincte du serveur applicatif testé).
2. Disposer d'un environnement de préproduction clone de la production (base restaurée depuis dump anonymisé + comptes de test dédiés).
3. En préproduction uniquement, adapter temporairement `authLimiter` (20 req/15 min/IP) et `apiLimiter` (300 req/min/IP) pour l'IP de la machine injectrice k6 afin d'éviter un faux blocage HTTP 429 lors des paliers > 50 VUs.
4. Démarrer en parallèle le script de collecte serveur `../scripts-monitoring/monitor-load-test.sh`.

## Scénarios disponibles

| Fichier | Scénario | Authentification | Écriture DB |
| --- | --- | --- | --- |
| `scenario-a-public.js` | A — Consultation publique (vitrine, statiques, API publiques) | Non | Non |
| `scenario-b-auth.js` | B — Utilisateurs authentifiés (`/auth/me`, `/heartbeat`, badges, navigation) | Comptes de test | Session/heartbeat uniquement |
| `scenario-c-metier.js` | C — Consultation métier (alertes, produits forestiers, chasse/permis, reboisement) | Comptes de test | Non |
| `scenario-d-geolocalisation.js` | D — Géolocalisation & PostGIS (`zones`, `protected-zones`, `detect-from-point`, `alerts/map`) | Comptes de test | Non |
| `scenario-e-sync-mobile.js` | E — Synchronisation mobile (OTA + polling fond + `/sync/batch` optionnel) | Comptes de test | Uniquement si `ALLOW_WRITE_TESTS=true` |
| `scenario-f-socketio.js` | F — Socket.IO WebSocket (connexions simultanées, auth, ping/pong, déconnexion propre) | Comptes de test | Non |

## Paliers progressifs (Phase 4)

| Palier (`STAGE`) | Utilisateurs virtuels (VUs) | Montée | Maintien | Descente |
| --- | --- | --- | --- | --- |
| 1 | 10 VUs | 30s + 30s | 2m | 30s |
| 2 | 50 VUs | 1m + 30s | 3m | 30s |
| 3 | 100 VUs | 1m + 30s | 4m | 1m |
| 4 | 200 VUs | 2m + 30s | 5m | 1m |
| 5 | 500 VUs | 3m + 30s | 5m | 1m |
| 6 | 1 000 VUs | 4m + 30s | 5m | 2m |
| 7 | 2 000 VUs | 5m + 30s | 5m | 2m |

## Exemple d'exécution sur préproduction

```bash
# 1. Consultation publique — paliers 1 à 4 (10 -> 200 VUs)
BASE_URL="https://preprod.syscodi.local" \
  ./run-progressive-stages.sh scenario-a-public.js 4

# 2. Consultation métier authentifiée — avec un pool de comptes de test
export BASE_URL="https://preprod.syscodi.local"
export TEST_USERS_JSON='[
  {"identifier":"test_chasse_01","password":"<TEST_PWD>","domain":"CHASSE"},
  {"identifier":"test_reboisement_01","password":"<TEST_PWD>","domain":"REBOISEMENT"},
  {"identifier":"test_alerte_01","password":"<TEST_PWD>","domain":"ALERTE"}
]'
./run-progressive-stages.sh scenario-c-metier.js 4

# 3. Socket.IO — palier 3 (100 connexions simultanées)
STAGE=3 k6 run --summary-export=../resultats-tests/socketio-stage3.json scenario-f-socketio.js
```

## Critères d'arrêt immédiat

Ne jamais passer au palier suivant si l'une des conditions suivantes apparaît :
- Taux d'erreur HTTP > 1 % (`abortOnFail: true` intégré sur `http_req_failed`).
- Saturation CPU durable > 85 % ou load average > 2 × vCPU.
- Consommation RAM > 85 % ou utilisation du swap en hausse.
- Saturation du pool PostgreSQL ou temps d'attente de connexion en hausse.
- Erreurs 502 / 503 / 504 côté Nginx ou redémarrage du processus `scodi-api`.
