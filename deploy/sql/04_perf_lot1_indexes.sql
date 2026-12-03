-- ==============================================================================
-- SCODI Lot 1 (P0-4) — Index SQL CONCURRENTLY (sans verrou bloquant en écriture)
-- Prérequis :
--   1. Exécuter d'abord une sauvegarde pg_dump complète (ex: scodi-pg-backup.sh)
--   2. Exécuter hors bloc BEGIN/COMMIT (psql -v ON_ERROR_STOP=1 -d scodi_prod -f ...)
-- Rollback : deploy/sql/04_perf_lot1_indexes_rollback.sql
-- ==============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_user_domains_user_id
  ON public.user_domains (user_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hunting_activities_hunter_created
  ON public.hunting_activities (hunter_id, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hunting_activities_permit_species
  ON public.hunting_activities (permit_id, species_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_hunter_status_created
  ON public.declaration_especes (hunter_id, status, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_permit_espece
  ON public.declaration_especes (permit_id, espece_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_permits_hunter_status_expiry
  ON public.permits (hunter_id, status, expiry_date DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_session_expire
  ON public.session (expire);
