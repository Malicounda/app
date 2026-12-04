-- ============================================================================
-- Migration 0084 : Index spatial GIST sur public.localites(geom)
-- ============================================================================
-- ⚠️ EXPLICITLY NON-TRANSACTIONAL — NE PAS EXÉCUTER DANS BEGIN...COMMIT
--    ni avec `psql --single-transaction` (`-1`), car PostgreSQL interdit
--    CREATE INDEX CONCURRENTLY dans un bloc de transaction.
--
-- Prérequis vérifiés en lecture seule sur scodi_prod (2026-12-04) :
--   - Colonne public.localites.geom : type geometry (GEOMETRY, 2D, nullable)
--   - Lignes : 14 259 | NULL : 0 | invalides (ST_IsValid) : 0 | SRID données : 4326 (POINT)
--   - Taille table : 2 032 kB (heap 1 664 kB, index 328 kB)
--   - Index existants avant migration : uniquement localites_pkey (btree id)
--
-- Commande d'exécution (après sauvegarde préalable et approbation explicite) :
--   psql -d scodi_prod -v ON_ERROR_STOP=1 -f migrations/0084_add_localites_geom_gist_index.sql
--
-- Rollback associé (hors transaction) :
--   migrations/0084_add_localites_geom_gist_index_rollback.sql
-- ============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_localites_geom
  ON public.localites USING GIST (geom);
