-- ============================================================================
-- Rollback Migration 0084 : Suppression sans blocage de idx_localites_geom
-- ============================================================================
-- ⚠️ EXPLICITLY NON-TRANSACTIONAL — NE PAS EXÉCUTER DANS BEGIN...COMMIT
--    ni avec `psql --single-transaction` (`-1`), car PostgreSQL interdit
--    DROP INDEX CONCURRENTLY dans un bloc de transaction.
--
-- Commande d'exécution :
--   psql -d scodi_prod -v ON_ERROR_STOP=1 -f migrations/0084_add_localites_geom_gist_index_rollback.sql
-- ============================================================================

DROP INDEX CONCURRENTLY IF EXISTS public.idx_localites_geom;
