# Scripts de monitoring et d'audit passif - SYSCoDi

Ces scripts sont conçus pour **protéger la production** : les 3 scripts d'audit (`audit-vps-passif.sh`, `audit-postgres-passif.sql`, `audit-nginx-passif.sh`) sont **strictement en lecture seule** (aucun redémarrage, aucune modification de fichier ou de paramètre, aucun secret affiché).

## 1. Collecte passive sur le VPS de production (Phase 1)

À exécuter depuis une session SSH autorisée sur le VPS `51.161.161.181` :

```bash
# Audit système + Node.js + services + intégrité sauvegardes
sudo bash audit-vps-passif.sh > ../resultats-tests/vps-audit-$(date -u +%Y%m%d).txt

# Audit Nginx (workers, keep-alive, gzip, erreurs 4xx/5xx)
sudo bash audit-nginx-passif.sh > ../resultats-tests/nginx-audit-$(date -u +%Y%m%d).txt

# Audit PostgreSQL 16 / PostGIS (connexions, cache hit, verrous, tailles, index)
sudo -u postgres psql -d scodi_prod -f audit-postgres-passif.sql > ../resultats-tests/pg-audit-$(date -u +%Y%m%d).txt
```

## 2. Monitoring temps réel pendant les tests k6 (Préproduction uniquement)

```bash
# Terminal 1 (serveur préproduction) : collecte CPU/RAM/Disque/TCP/Node/PG toutes les 5s
./monitor-load-test.sh ../resultats-tests/metrics-stage1.csv 5 scodi_preprod

# Optionnel en préproduction : activer la sonde Event Loop Lag sans modifier le code source
ENABLE_EVENT_LOOP_PROBE=true NODE_OPTIONS="--import $(pwd)/event-loop-probe.mjs" node /opt/scodi/current/dist/server/index.js
```
