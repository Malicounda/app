-- Rollback Lot 2 — Étape 5 : Suppression séquence & index curseur
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_guide_created_id;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_hunter_status_created_id;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_hunting_activities_hunter_created_id;
DROP SEQUENCE IF EXISTS public.hunting_activities_seq;
