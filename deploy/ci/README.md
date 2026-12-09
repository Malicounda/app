# Pipeline CI/CD SCoDi - Modèles prêts (VOLONTAIREMENT INACTIFS)

> **Statut actuel :** Les fichiers workflows sont stockés dans `deploy/ci/workflows/` afin de **ne pas être déclenchés automatiquement** par GitHub Actions avant votre approbation explicite.

## 1. Contenu préparé

| Fichier | Rôle | État |
|---|---|---|
| `deploy/ci/workflows/ci.yml` | TypeScript (`check` + `client/type-check`), OpenAPI, Jest, Vitest, builds (`shared`, `server`, `client`), `npm audit`, Gitleaks | Prêt (inactif tant que non copié dans `.github/workflows/`) |
| `deploy/ci/workflows/deploy.yml` | Artefact déterministe + staging auto (`scodi-bench`) après fusion `main` + production avec approbation manuelle, sauvegarde PG pré-déploiement, switch atomique, health + 5xx > 2 % -> rollback auto, notifications | Prêt (inactif) |
| `deploy/ci/workflows/db-migrate.yml` | Migrations SQL manuelles (`workflow_dispatch`) avec liste blanche de chemins, sauvegarde PG préalable, approbation manuelle environnement et `02_verify_schema.sql` | Prêt (inactif) |
| `deploy/scripts/deploy-ci-release.sh` | Runner VPS avec `flock`, vérification SHA-256, sauvegarde, bascule symlink atomique, readiness (`/api/v1/health/ready`), surveillance 5xx et rollback | Prêt |
| `deploy/scripts/check-5xx-and-rollback.sh` | Surveillance fenêtre 60s (`MIN_REQUESTS=20`, `MAX_5XX_PERCENT=2.0`) | Prêt |
| `deploy/scripts/run-sql-migration.sh` | Exécuteur SQL verrouillé + backup préalable + vérification schéma | Prêt |
| `deploy/scripts/setup-ci-deploy-user.sh` | Provisionnement SSH `scodi-deploy` à droits restreints + sudoers limité | Prêt |

## 2. Secrets & Variables GitHub requis (noms uniquement - ne jamais stocker de valeurs dans Git)

### Secrets Repository / Environnements (`Staging`, `Production`)
- `VPS_HOST` : IP ou nom d'hôte du VPS OVHcloud
- `VPS_PORT` / `VPS_SSH_PORT` : port SSH (défaut `22`)
- `VPS_DEPLOY_USER` : utilisateur dédié à droits minimaux (`scodi-deploy`)
- `VPS_SSH_PRIVATE_KEY` : clé privée Ed25519 dédiée CI/CD (distincte de la clé opérateur personnelle)
- `VPS_SSH_KNOWN_HOSTS` : sortie vérifiée de `ssh-keyscan -H <VPS_HOST>`
- `DEPLOY_NOTIFY_WEBHOOK_URL` : webhook Slack/Discord/Teams optionnel pour notifications succès / échec / rollback

### Variables d'environnement GitHub (`Staging` / `Production`)
- `STAGING_HEALTH_URL` : URL publique ou interne de santé staging

## 3. Protections GitHub requises avant activation CD
1. Dépôt `Malicounda/app` privé (déjà vérifié).
2. Protection sur `main` : PR obligatoire, ≥ 1 approbation humaine, pas de push direct, pas de force-push, status checks CI requis après déplacement des workflows vers `.github/workflows/`.
3. Environnement GitHub **`Production`** : ajouter *Required reviewers* (approbation manuelle obligatoire).
4. Environnement GitHub **`Staging`** : déploiement automatique autorisé uniquement depuis `main`.

## 4. Activation (UNIQUEMENT après validation explicite)
1. Provisionner `scodi-deploy` et installer les scripts dans `/opt/scodi/ops/`.
2. Créer les secrets GitHub listés ci-dessus et configurer `Required reviewers` sur l'environnement `Production`.
3. Copier les workflows de `deploy/ci/workflows/*.yml` vers `.github/workflows/`.
