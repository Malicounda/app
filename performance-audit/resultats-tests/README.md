# Résultats des tests et audits — SYSCoDi

Ce dossier conserve les résultats bruts horodatés de l'audit passif et des campagnes de tests de charge k6 exécutées en préproduction.

## Journal des campagnes

| Date (UTC) | Type | Cible | Paliers | Statut | Fichiers bruts |
| --- | --- | --- | --- | --- | --- |
| `2026-12-01` | Audit passif statique (code source, SQL/PostGIS, Nginx, systemd, client polling) | Dépôt local (`syscodi-seo-mobile-step7` @ `d0b113d`) | N/A | **PASS** | `audit-statique-2026-12-01.json` |
| `2026-12-01` | Audit passif live VPS / PostgreSQL / Nginx (`51.161.161.181`) | Production OVHcloud | N/A | **BLOCKED** (accès SSH/réseau non ouvert dans la session d'audit ; scripts prêts dans `../scripts-monitoring/`) | En attente (`vps-audit-*.txt`, `pg-audit-*.txt`, `nginx-audit-*.txt`) |
| `2026-12-01` | Tests de charge actifs k6 (Scénarios A à F, Étapes 1 à 7 : 10 → 2 000 VUs) | Préproduction (absente) | Étapes 1–7 | **NOT TESTED** (aucun environnement de préproduction isolé ; tests actifs contre la production strictement interdits) | En attente (`<DATE>_<scenario>/stage-<N>-summary.json` + `metrics-stage<N>.csv`) |

## Convention de nommage des futurs résultats k6

Lors de chaque campagne sur préproduction via `../scenarios-k6/run-progressive-stages.sh`, les artefacts bruts sont automatiquement enregistrés sous :

```text
resultats-tests/
├── audit-statique-2026-12-01.json
├── vps-audit-YYYYMMDD.txt
├── pg-audit-YYYYMMDD.txt
├── nginx-audit-YYYYMMDD.txt
└── YYYYMMDDTHHMMSSZ_<scenario>/
    ├── stage-1-summary.json
    ├── stage-1.log
    ├── metrics-stage1.csv
    └── ...
```
