# Archives de migrations SQL non alignées avec `scodi_prod` — NE PAS EXÉCUTER

> **AVERTISSEMENT CRITIQUE** : Les fichiers placés dans ce dossier sont conservés **uniquement à titre d'archive historique et d'audit**. Ils **ne doivent JAMAIS être exécutés** sur `scodi_prod` (ni sur staging). Le workflow `db-migrate.yml` rejette automatiquement tout chemin sous `migrations/_archive/`.

## Synthèse des écarts constatés lors de l'audit sur `scodi_prod` (2026-12-04)

### 1. `0071_create_active_sessions.sql`
- **Contenu archivé** : définit une colonne `description TEXT`, un `user_id` nullable (sans `NOT NULL`), `domain VARCHAR(100)`, `lat DECIMAL(10,8)` / `lon DECIMAL(11,8)` et 4 index `idx_active_sessions_*`.
- **État réel sur `scodi_prod` et `shared/schema.ts`** : la colonne `description` n'existe pas ; la table réelle possède `blocked_reason TEXT`, `route_map JSONB`, `user_id INTEGER NOT NULL`, et uniquement les index `active_sessions_pkey` et `active_sessions_session_token_key`.
- **Pourquoi ne pas l'exécuter** : schéma obsolète non conforme au code applicatif (`auth.controller.ts` utilise `blocked_reason` et `route_map`).

### 2. `0072_create_theme_systeme.sql`
- **Contenu archivé** : crée la table `theme_systeme` (5 colonnes) et l'index partiel `idx_theme_systeme_active ON theme_systeme (is_active) WHERE is_active = true`.
- **État réel sur `scodi_prod` et `shared/schema.ts`** : les 5 colonnes (`id`, `nom`, `is_active`, `config`, `updated_at`) sont déjà en place via Drizzle, avec `theme_systeme_pkey` et `theme_systeme_nom_unique`, mais `idx_theme_systeme_active` est absent en production.
- **Pourquoi ne pas l'exécuter** : divergence non validée par rapport au schéma Drizzle appliqué ; si l'index partiel est un jour souhaité, il devra faire l'objet d'une migration dédiée `CONCURRENTLY`.

### 3. `0073_create_localites_table.sql`
- **Contenu archivé** : crée `localites`, l'index GIST `idx_localites_geom`, la fonction PL/pgSQL `populate_localite_spatial_fields()` et le trigger `BEFORE INSERT OR UPDATE` `trg_localites_spatial_enrich`.
- **État réel sur `scodi_prod`** : la table `localites` contient déjà `14 259` points (SRID `4326`, `0` NULL, `0` géométrie invalide), mais `idx_localites_geom`, `populate_localite_spatial_fields()` et `trg_localites_spatial_enrich` sont **absents**. Par ailleurs, `public.arrondissements.geom` ne contient aucune géométrie non nulle en production (`none`).
- **Pourquoi ne pas l'exécuter** : installer le trigger `trg_localites_spatial_enrich` modifierait silencieusement le comportement d'insertion/mise à jour de `localites` et ferait des requêtes spatiales sur des géométries d'arrondissements absentes. Le seul besoin démontré — l'index spatial GIST sur `localites.geom` — est isolé proprement dans la migration non transactionnelle `migrations/0084_add_localites_geom_gist_index.sql`.
