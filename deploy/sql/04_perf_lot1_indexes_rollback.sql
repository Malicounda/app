-- ==============================================================================
-- SCODI Lot 1 (P0-4) — Rollback des index CONCURRENTLY
-- Exécuter hors transaction : psql -v ON_ERROR_STOP=1 -d scodi_prod -f ...
-- ==============================================================================

DROP INDEX CONCURRENTLY IF EXISTS public.idx_user_domains_user_id;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_hunting_activities_hunter_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_hunting_activities_permit_species;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_hunter_status_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_permit_espece;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_permits_hunter_status_expiry;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_session_expire;
