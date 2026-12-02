# SCODI — Runbook Sauvegardes, Comptes Utilisateurs, Déploiement et Retour Arrière

> **Statut :** Lot 6D4 — Procédures préparées, non exécutées sur un VPS réel.  
> **Décision confirmée :** Base métier neuve et recréation sécurisée des comptes utilisateurs (**Scénario 2**). Aucune migration depuis Render ni reprise des anciens comptes ou mots de passe par défaut.

---

## 1. Initialisation sécurisée des comptes utilisateurs (Scénario 2)

### 1.1 Premier SuperAdmin via `scripts/bootstrap-superadmin.ts`

Les anciennes migrations `0053_create_superadmins_and_seed_00491.sql` et `0054_update_superadmin_password.sql` (utilisant des identifiants connus `00491` / `1991A`) sont **strictement exclues**.

En production, le script `scripts/bootstrap-superadmin.ts` crée de manière interactive et transactionnelle le premier SuperAdmin :
- **Refuse** tout mot de passe passé en argument CLI (`--password`, etc.) ou via variable triviale exposée dans les logs.
- **Lit** le mot de passe en mode masqué depuis un terminal TTY interactif (minimum 12 caractères, confirmation obligatoire).
- **Refuse** de s'exécuter si un SuperAdmin existe déjà dans `super_admins` ou `users.is_super_admin` (protection contre une seconde initialisation non contrôlée).
- **Exécute** une transaction unique insérant l'utilisateur (`users`, hash `bcryptjs.genSalt(10)`, `role='admin'`, `is_super_admin=true`, `is_active=true`, `active=true`, `is_suspended=false`) et son enregistrement associé dans `super_admins`.
- **Vérifie** les permissions créées immédiatement après la transaction et n'affiche jamais de secret, hash ou token.

Exécution sur le serveur cible (après initialisation du schéma PostgreSQL et des référentiels) :

```bash
cd /opt/scodi/current
set -a && source /etc/scodi/scodi.env && set +a
npx tsx scripts/bootstrap-superadmin.ts
```

### 1.2 Vérification `SEED_REFOREST_ADMIN`

Dans `server/index.ts`, le seed automatique de développement lié au domaine reboisement (`SEED_REFOREST_ADMIN`) est inactif lorsque `NODE_ENV=production` et `SEED_REFOREST_ADMIN` n'est pas égal à `'true'`.
- **Obligation :** Ne **jamais** définir `SEED_REFOREST_ADMIN=true` dans `/etc/scodi/scodi.env` en production.

### 1.3 Création contrôlée des comptes métier et réinitialisation de mot de passe

Après connexion avec le premier SuperAdmin sur l'interface ou via l'API d'administration authentifiée :
1. Créer les comptes administrateurs, chefs de division, agents et usagers nécessaires avec des mots de passe temporaires aléatoires distincts.
2. Attribuer explicitement les domaines autorisés dans `user_domains` (`CHASSE`, `PRODUITS FORESTIERS`, `REBOISEMENT`, `ALERTE`) selon le périmètre réel de chaque compte.
3. Imposer le changement du mot de passe temporaire lors de la première connexion / remise du compte à son titulaire.
4. Contrôler les triggers de protection (`0058`, `0059`, `0060`) empêchant la suppression ou la rétrogradation accidentelle d'administrateurs/superadmins et de chasseurs/guides.

---

## 2. Sauvegardes automatiques PostgreSQL et fichiers

Le script `deploy/backup/scodi-pg-backup.sh` automatise la sauvegarde complète :
- **Base PostgreSQL :** `pg_dump --format=custom --no-owner --no-privileges` (fichier `.dump`).
- **Pièces jointes et uploads :** archive compressée `.tar.gz` de `/var/lib/scodi/uploads` (complémentaire aux blobs stockés en base dans `message_attachment_blobs`).
- **Configuration masquée :** copie de `/etc/scodi/scodi.env` avec **masquage automatique des valeurs sensibles** (`*SECRET*`, `*PASSWORD*`, `*TOKEN*`, `*KEY*`, `DATABASE_URL`) afin de documenter la topologie sans exposer les secrets dans les archives de backup.
- **Intégrité et vérifiabilité immédiate :** génération d'un fichier `.sha256` et contrôle `pg_restore --list` sur chaque dump généré.
- **Rétention :** 7 sauvegardes quotidiennes + 4 sauvegardes hebdomadaires (extension possible vers un stockage distant chiffré via `rclone` si configuré).

### Planification cron recommandée (exemple quotidien à 02h15)

```cron
15 2 * * * root /opt/scodi/current/deploy/backup/scodi-pg-backup.sh >> /var/log/scodi-backup.log 2>&1
```

---

## 3. Test de restauration isolé (protection stricte de `scodi_prod`)

Le script `deploy/backup/scodi-pg-restore.sh` permet de vérifier périodiquement la restaurabilité réelle d'une sauvegarde :
- **Garde-fou absolu :** le script **refuse catégoriquement** toute cible nommée `scodi_prod` et n'accepte que des bases de test respectant le motif `^scodi_.*restore_test$` (par défaut `scodi_restore_test`).
- **Étapes exécutées :**
  1. Vérification des sommes SHA-256 (`sha256sum -c`) et de la lisibilité `pg_restore --list`.
  2. Création/réinitialisation de la base isolée `scodi_restore_test` avec extensions `postgis` et `unaccent`.
  3. Restauration du dump avec `pg_restore --no-owner --no-privileges --exit-on-error`.
  4. Extraction des uploads dans un répertoire temporaire isolé `/tmp/...` pour vérifier l'intégrité de l'archive `.tar.gz`.
  5. Contrôles SQL de cohérence : présence des tables critiques (`users`, `super_admins`, `domaines`, `idempotency_keys`, `api_telemetry_events`, `message_attachment_blobs`), comptage de lignes et nettoyage du répertoire temporaire.

> **Fréquence recommandée :** exécuter un test de restauration complet sur `scodi_restore_test` avant la mise en production (Lot 6D5), puis au moins une fois par mois ou avant toute migration critique.

---

## 4. Déploiement par release et healthcheck

Le script `deploy/scripts/deploy-release.sh` orchestre le déploiement reproductible depuis `https://github.com/Malicounda/app.git` (branche `main`) :

1. Clone ou mise à jour dans `/opt/scodi/releases/<timestamp>-<sha>`.
2. Installation stricte des dépendances via `npm ci`.
3. Compilation séquentielle obligatoire (car le script `build` racine ne compile pas le frontend `client/`) :
   - `npm run build:shared`
   - `npm run build:server`
   - `cd client && npm run build`
4. Liaison des uploads externes `/var/lib/scodi/uploads` vers la release (sans jamais écraser les fichiers persistants).
5. Bascule atomique du lien symbolique `/opt/scodi/current` (`ln -sfn`).
6. Redémarrage du service `systemctl restart scodi-api`.
7. Vérification automatique de santé sur `http://127.0.0.1:3000/api/v1/health`.
8. Rétention des 2 dernières releases (`N` et `N-1`) pour rollback instantané.

> **Important :** Le script de déploiement ne lance **aucune** migration SQL automatique ; toute migration future doit être appliquée manuellement et validée selon le runbook PostgreSQL.

---

## 5. Surveillance, journalisation et sécurité des logs

- **Logs applicatifs API :** `journalctl -u scodi-api -f` (ou filtrage `--since "1 hour ago"`).
- **Logs Nginx :** `/var/log/nginx/access.log` et `/var/log/nginx/error.log`, soumis à `logrotate`.
- **Santé applicative :** sonde régulière sur `https://<DOMAINE_SCODI>/api/v1/health` (et localement `http://127.0.0.1:3000/api/v1/health`).
- **Ressources VPS :** surveillance espace disque (`/` et `/var/lib/scodi` et `/var/backups/scodi`), RAM/swap, charge CPU, et statut PostgreSQL (`pg_isready`).
- **Politique de confidentialité des logs :** ne jamais journaliser `Authorization`, tokens JWT, cookies de session, mots de passe, `DATABASE_URL` ou secrets applicatifs dans les logs Nginx, Node.js ou scripts d'exploitation.
- **Note cron interne (`server/index.ts`) :** au démarrage en production, `server/index.ts` exécute des tâches planifiées (`PgIdempotencyStore.purgeAllExpired` ainsi qu'un appel vers `scripts/auto-approve-declarations.ts`, actuellement absent du dépôt — voir section risques résiduels dans `docs/VALIDATION_SECURITE_ET_MOBILE.md`). Surveiller les logs `journalctl` après le premier démarrage.

---

## 6. Procédure de retour arrière (Rollback)

Il est impératif de distinguer deux niveaux de retour arrière :

### 6.1 Rollback applicatif rapide (sans modification de schéma DB)

Si la nouvelle release présente un défaut applicatif sans rupture de schéma PostgreSQL :

```bash
sudo /opt/scodi/current/deploy/scripts/deploy-release.sh rollback
```

Ce rollback rebascule atomiquement `/opt/scodi/current` vers la release `N-1`, redémarre `scodi-api` et revalide `/api/v1/health`.

### 6.2 Restauration PostgreSQL (uniquement en cas de corruption ou migration bloquante)

1. Arrêter le trafic applicatif (`sudo systemctl stop scodi-api`).
2. **Ne jamais** lancer `scodi-pg-restore.sh` sur `scodi_prod` (le script l'interdit par conception).
3. Vérifier d'abord le dump ciblé sur `scodi_restore_test` via `scodi-pg-restore.sh`.
4. Documenter la fenêtre de perte de données éventuelle (RPO depuis le dernier dump + WAL le cas échéant) et exécuter la restauration contrôlée sur une nouvelle base ou après maintenance administrateur PostgreSQL documentée.

### 6.3 Prérequis bascule DNS et retour arrière réseau (Lot 6D5+)

- Ne couper ni Render (`https://malicounda-api.onrender.com/api`) ni Cloudflare Pages (`https://eforets.pages.dev`) lors de la bascule.
- Abaisser le TTL DNS (ex. 300 s) au moins 24 h avant la bascule finale pour permettre un retour arrière rapide vers l'infrastructure précédente si nécessaire.
