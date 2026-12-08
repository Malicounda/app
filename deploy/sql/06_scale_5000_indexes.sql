-- ==============================================================================
-- SCODI Scale 5000+ — Index SQL CONCURRENTLY (zéro verrou bloquant en écriture)
-- Prérequis :
--   1. Exécuter une sauvegarde pg_dump complète (deploy/backup/scodi-pg-backup.sh)
--   2. Exécuter hors bloc BEGIN/COMMIT :
--      psql -v ON_ERROR_STOP=1 -d scodi_prod -f deploy/sql/06_scale_5000_indexes.sql
-- Rollback : deploy/sql/06_scale_5000_indexes_rollback.sql
-- ==============================================================================

-- Tableaux de bord régionaux / nationaux et suivi prélèvements (5 000+ chasseurs)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hunting_activities_region_date
  ON public.hunting_activities (region, hunting_date DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hunting_activities_species_date
  ON public.hunting_activities (species_id, hunting_date DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_guide_status_created
  ON public.declaration_especes (guide_id, status, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_region_created
  ON public.declaration_especes (region, created_at DESC);

-- Messagerie & notifications temps réel (évite les seq scans sur badges non-lus)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_recipient_read_created
  ON public.messages (recipient_id, is_read, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_sender_created
  ON public.messages (sender_id, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_user_read_created
  ON public.notifications (user_id, is_read, created_at DESC);

-- Alertes terrain géolocalisées par région et date
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_alerts_region_created
  ON public.alerts (region, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_alerts_sender_created
  ON public.alerts (sender_id, created_at DESC);

-- Contrôle session unique & filtrage utilisateurs par rôle/région/identifiant
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_role_region
  ON public.users (role, region);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_lower_username
  ON public.users (lower(username));

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_lower_email
  ON public.users (lower(email));

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_active_sessions_user_active
  ON public.active_sessions (user_id)
  WHERE is_active = true;

-- Journalisation & quotas API Partenaire
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_partner_access_logs_key_created
  ON public.api_partner_access_logs (key_id, created_at DESC);
