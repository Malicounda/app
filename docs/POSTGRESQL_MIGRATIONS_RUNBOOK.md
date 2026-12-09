# SCODI - Runbook d'initialisation PostgreSQL, PostGIS et Migrations SQL

> **Statut :** Lot 6D4 - Procédure et scripts SQL validés en environnement isolé temporaire (`PostgreSQL 17.6` + `PostGIS 3.5.3` sur `scodi_dryrun_test` / `scodi_restore_test`). Aucune base réelle ni aucun VPS de production n'ont été touchés dans ce lot.

---

## 1. Synthèse de l'audit des migrations (Phase 1) et des essais isolés

L'audit du répertoire `migrations/`, de `shared/schema.ts` et du DDL généré par `drizzle-kit@0.24.2` a mis en évidence plusieurs écarts critiques interdisant d'exécuter aveuglément les fichiers SQL dans l'ordre numérique ou de lancer `db:push` sans filtrage :

1. **Journal Drizzle incomplet (`migrations/meta/_journal.json`) :** ne référence que `0000` et `0001_eager_blockbuster`, alors que plus de 70 fichiers SQL coexistent dans `migrations/`.
2. **Préfixes numériques dupliqués :** par exemple `0003_enforce_receipt_number_uniqueness.sql` et `0003_create_eco_zones_table.sql`, ou `0046_create_affectations_table.sql` et `0046_create_infractions_tables.sql`.
3. **Fichiers SQLite incompatibles PostgreSQL (EXCLUSION OBLIGATOIRE) :**
   - `migrations/0027_create_especes_table.sql`
   - `migrations/0028_alter_especes_and_taxe_especes.sql`
   - `migrations/0047_add_system_settings_table.sql`
4. **Seeds contenant des mots de passe connus / figés (EXCLUSION OBLIGATOIRE) :**
   - `migrations/0053_create_superadmins_and_seed_00491.sql` (`00491` / `1991A`)
   - `migrations/0054_update_superadmin_password.sql`
   - Remplacés par la procédure interactive `scripts/bootstrap-superadmin.ts` (Scénario 2).
5. **Spécificités `shared/schema.ts` dans le DDL généré par Drizzle Kit (`drizzle-kit@0.24.2`) :**
   - **3 objets système PostGIS** déclarés en `pgTable` : `spatial_ref_sys`, `geography_columns`, `geometry_columns` (déjà gérés par `CREATE EXTENSION postgis`).
   - **3 vues actives** déclarées en `pgTable` : `agents_regionaux`, `agents_secteurs`, `users_agents_labels` (à créer comme vues SQL via `01_post_drizzle_objects.sql`).
   - **3 vues legacy obsolètes** déclarées en `pgTable` : `regional_agents_view`, `sector_agents_view`, `all_agents_view` (issues de `0002`, référençant une colonne `users.zone` supprimée ; aucune référence applicative dans `server/` ou `client/`).
   - **2 index GIN syntaxiquement invalides** dans `shared/schema.ts:2241-2242` (`idx_code_items_article` et `idx_code_items_nature` sur `code_infraction_items`), générés avec l'expression tronquée `USING gin (to_tsvector('simple'::regconfig);` (sans parenthèse fermante ni colonne). **Ces deux index sont explicitement exclus du DDL de bootstrap dans le Lot 6D4** sans modifier `shared/schema.ts` ; leur correction durable devra faire l'objet d'un lot schéma distinct autorisé.
6. **Objets hors Drizzle :** fonctions PL/pgSQL, triggers métier (`0001`, `0007`, `0018`, `0019`, `0044`, `0058`, `0059`, `0060`), tables créées à la volée au runtime (`session`, `receipt_registry`, `hunter_dossier_verifications`, `hunter_autovalidation_rules`), index GIST et partiels.
7. **Données géographiques `eco_geographie_zones` :** les 4 lignes historiques JSON (`0003`) n'ayant aucune correspondance démontrable avec le schéma PostGIS `MultiPolygon` SRID `32628` actuel (`ogc_fid, area, perimeter, zone, nom, geometry`), la table reste vide à l'initialisation et doit être alimentée séparément par import shapefile officiel.

---

## 2. Procédure d'initialisation hybride (5 étapes contrôlées)

> **Règle impérative :** Tester d'abord l'intégralité de la séquence sur une base temporaire (ex. `scodi_dryrun_test`) avant de l'appliquer sur `scodi_prod`.

### Étape 1 - Préparation superuser PostgreSQL (`postgres`) en deux temps

#### Étape 1A - Sur la base système `postgres` : créer le rôle puis la base cible

Exécuter en tant que `postgres` connecté à la base `postgres` (le rôle `scodi_app` doit exister **avant** `CREATE DATABASE ... OWNER scodi_app`) :

```bash
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE scodi_app LOGIN PASSWORD '<MOT_DE_PASSE_FORT_GENERE>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE DATABASE scodi_prod OWNER scodi_app ENCODING 'UTF8' TEMPLATE template0;
SQL
```

#### Étape 1B - Connecté à la base cible (`scodi_prod`) : extensions, droits et privilèges par défaut

Exécuter `deploy/sql/00_extensions_superuser.sql` **en étant connecté à la base cible** (le script refuse toute exécution sur `postgres`, `template0` ou `template1`) :

```bash
sudo -u postgres psql -d scodi_prod -v ON_ERROR_STOP=1 -f deploy/sql/00_extensions_superuser.sql
```

Ce script :
- Active `postgis` et `unaccent` dans `scodi_prod`.
- Attribue la propriété du schéma `public` et les droits applicatifs à `scodi_app` (`NOSUPERUSER`).
- Configure explicitement `ALTER DEFAULT PRIVILEGES` **avec `FOR ROLE postgres` et `FOR ROLE scodi_app`** sur le schéma `public`, sans supposer que les privilèges par défaut d'un rôle couvrent les objets créés par un autre rôle.

### Étape 2 - Génération et filtrage explicite du DDL Drizzle (`shared/schema.ts`)

**Ne jamais lancer `npm run db:push` directement en aveugle.**  
La version installée dans le dépôt (`drizzle-kit@0.24.2`) utilise `drizzle-kit generate` (la sous-commande `export` n'existe pas dans cette version). Générer le DDL dans un dossier temporaire hors `migrations/` :

```bash
DATABASE_URL="postgresql://placeholder:placeholder@127.0.0.1:5432/scodi_prod" \
  npx drizzle-kit generate --dialect postgresql --schema ./shared/schema.ts --out /tmp/scodi_drizzle_out --name canonical_schema
```

Avant exécution sur la base cible, filtrer impérativement et de façon traçable les **11 instructions** suivantes du fichier généré (`0000_canonical_schema.sql`) :
1. **3 tables système PostGIS :** `spatial_ref_sys`, `geography_columns`, `geometry_columns`.
2. **3 vues legacy obsolètes (empêcher toute matérialisation physique) :** `regional_agents_view`, `sector_agents_view`, `all_agents_view`.
3. **3 vues actives (gérées en vraies vues SQL à l'étape 3) :** `agents_regionaux`, `agents_secteurs`, `users_agents_labels`.
4. **2 index GIN syntaxiquement cassés de `shared/schema.ts:2241-2242` :** `idx_code_items_article` et `idx_code_items_nature` (exclus uniquement du DDL de bootstrap en attendant la correction dédiée de `shared/schema.ts` dans un lot ultérieur).

Appliquer ensuite le DDL filtré en tant que `scodi_app` :

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /tmp/scodi_drizzle_out/0000_filtered.sql
```

### Étape 3 - Objets complémentaires post-Drizzle

Exécuter `deploy/sql/01_post_drizzle_objects.sql` sur la base cible (sous `scodi_app`) :
- **Section A - Tables runtime hors `shared/schema.ts` :** `session` (`IDX_session_expire`), `receipt_registry`, `hunter_dossier_verifications`, `hunter_autovalidation_rules`.
- **Section B - Gestion sécurisée des vues (`agents_regionaux`, `agents_secteurs`, `users_agents_labels`) et nettoyage des éventuelles tables-stubs legacy :** aucune instruction `DROP TABLE` générique ; chaque contrôle vérifie au préalable `pg_class.relkind = 'r'`, `count(*) = 0`, `pg_constraint` (FK entrantes) et l'ensemble des dépendances `pg_depend` avant conversion ou suppression. Les 3 vues legacy (`0002`) ne sont jamais recréées.
- **Section C - Fonctions PL/pgSQL métier** (triggers `updated_at`, protection rôles/admins, dissociation permis, synchronisation registre agents, métriques zones protégées).
- **Section D - Triggers applicatifs** (`0001`, `0007`, `0018`, `0019`, `0044`, `0058`, `0059`, `0060`).
- **Section E - Index spécifiques, GIST PostGIS et unicité métier vérifiée `roles_metier_code_unique`.**

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/sql/01_post_drizzle_objects.sql
```

### Étape 4 - Migrations contractuelles Lot 1 / Lot 3 / Lot 6 (`0075`, `0076`, `0077`)

Appliquer **explicitement et dans l'ordre** les 3 migrations de socle API conservées intactes :

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0075_create_idempotency_keys.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0076_add_optimistic_version_columns.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0077_create_api_telemetry_events.sql
```

Objets attendus :
- `0075` : table `idempotency_keys` (incluant `lock_token` et `lease_expires_at`).
- `0076` : colonnes `version` sur les 9 tables soumises au verrouillage optimiste (Lot 3).
- `0077` : table `api_telemetry_events` pour le centre de supervision API (Lot 6B).

### Étape 5 - Référentiels métier idempotents et vérification complète

1. Charger les référentiels strictement issus du dépôt :

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/sql/03_seed_reference_data.sql
```

Ce script charge de façon idempotente (`ON CONFLICT DO NOTHING` / garde-fous) uniquement les référentiels vérifiés du dépôt :
- `domaines` (`CHASSE`, `PRODUITS FORESTIERS`, `REBOISEMENT`, `ALERTE`)
- `zone_types` (`zic`, `amodiee`, `parc_visite`, `regulation`) et `zone_statuses` (`active`, `inactive`, `suspended`, `maintenance`, sans colonne `color`)
- `roles_metier` (`CHEF_DIVISION`)
- `permit_categories` (16) et `permit_category_prices` (8) issus de `0021`, `0024`, `0025`
- 11 espèces de faune de base (`especes`, issues de `0035`)
- Note : `eco_geographie_zones` reste volontairement vide à cette étape (import shapefile requis dans une opération distincte).

2. Exécuter ensuite les scripts d'import référentiel du dépôt si requis pour la production :
   - Géographie administrative : `npm run import:geo` (`scripts/import_communes_arrondissements.ts`)
   - Barèmes espèces produits forestiers : `cd server && npm run init-species` (`server/scripts/init-taxe-especes.js`)
   - Polygones écogéographiques : import shapefile dédié vers `eco_geographie_zones` (SRID `32628`).
3. Vérifier le schéma résultant via `deploy/sql/02_verify_schema.sql` :

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/sql/02_verify_schema.sql
```

Contrôles couverts par `02_verify_schema.sql` :
- Présence de `postgis` et `unaccent`.
- Présence des 22 tables critiques et des 9 colonnes `version` de la migration `0076`.
- Présence de `idempotency_keys` (`lock_token`, `lease_expires_at`), des 3 vues actives, des triggers et des 8 index critiques.
- Exécution d'une requête analytique représentative de la supervision Lot 6B (`PERCENTILE_CONT`, `date_trunc` sur `api_telemetry_events`).

---

## 3. Protection des données, exclusions et réserves techniques ouvertes

- **Ne jamais exécuter** `0027`, `0028`, `0047` (SQLite).
- **Ne jamais exécuter** `0053`, `0054` (comptes/mots de passe par défaut).
- **Ne jamais exécuter** de `DROP TABLE` générique sur une base contenant des données métier.
- Toujours lancer `scripts/bootstrap-superadmin.ts` **après** l'étape 5 pour créer l'unique premier SuperAdmin.
- **Réserves ouvertes à traiter / valider dans des lots ultérieurs autorisés :**
  1. Validation Linux réelle de `deploy/scripts/deploy-release.sh` (`ln -sfn`, `runuser`, `sudo -n`, permissions ext4).
  2. Durcissement de l'authentification Socket.IO (`server/index.ts:502-511`).
  3. Import shapefile séparé pour `eco_geographie_zones`.
  4. Maîtrise de l'historique `migrations/` et `_journal.json`.
  5. Correction durable des 2 index GIN (`idx_code_items_article`, `idx_code_items_nature`) dans `shared/schema.ts`.
