-- ==============================================================================
-- Rollback de deploy/sql/06_scale_5000_indexes.sql (sans verrou bloquant)
-- ==============================================================================

DROP INDEX CONCURRENTLY IF EXISTS public.idx_hunting_activities_region_date;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_hunting_activities_species_date;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_guide_status_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_declaration_especes_region_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_messages_recipient_read_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_messages_sender_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_notifications_user_read_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_alerts_region_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_alerts_sender_created;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_users_role_region;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_users_lower_username;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_users_lower_email;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_active_sessions_user_active;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_partner_access_logs_key_created;
