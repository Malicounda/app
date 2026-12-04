-- ============================================================================
-- SCODI Lot 6D4 — Étape 5 : Validation SQL complète du schéma PostgreSQL/PostGIS
-- À exécuter sur la base initialisée avant démarrage applicatif.
-- ============================================================================

-- 1. Extensions requises
SELECT extname, extversion
FROM pg_extension
WHERE extname IN ('postgis', 'unaccent')
ORDER BY extname;

-- 2. Vérification des tables critiques (Lots 1–6B + Socle SCODI)
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
  AND table_name IN (
    'users', 'super_admins', 'domaines', 'user_domains', 'roles_metier', 'affectations',
    'hunters', 'permits', 'permit_requests', 'alerts', 'hunting_reports',
    'declaration_especes', 'reforestation_reports', 'infractions', 'messages',
    'client_mutations', 'active_sessions', 'session', 'receipt_registry',
    'idempotency_keys', 'api_telemetry_events', 'message_attachment_blobs'
  )
ORDER BY table_name;

-- 3. Vérification des 9 colonnes 'version' (Lot 3 — Verrouillage optimiste)
SELECT table_name, column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND column_name = 'version'
  AND table_name IN (
    'hunters', 'permits', 'permit_requests', 'alerts', 'hunting_reports',
    'declaration_especes', 'reforestation_reports', 'infractions', 'messages'
  )
ORDER BY table_name;

-- 4. Vérification des colonnes critiques d'idempotence (Lot 2 — 0075)
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'idempotency_keys'
  AND column_name IN ('lock_token', 'lease_expires_at', 'request_hash', 'status', 'expires_at')
ORDER BY column_name;

-- 5. Vérification des vues, triggers et index critiques
SELECT table_name AS view_name
FROM information_schema.views
WHERE table_schema = 'public'
  AND table_name IN ('agents_regionaux', 'agents_secteurs', 'users_agents_labels')
ORDER BY table_name;

SELECT event_object_table, trigger_name
FROM information_schema.triggers
WHERE trigger_schema = 'public'
ORDER BY event_object_table, trigger_name;

SELECT tablename, indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'idempotency_keys_scope_uidx',
    'idx_idempotency_keys_expires_at',
    'idx_idempotency_keys_lease_expires_at',
    'idx_api_telemetry_events_created_at',
    'idx_api_telemetry_events_status_created',
    'idx_api_telemetry_events_path_created',
    'roles_metier_is_default_true',
    'IDX_session_expire'
  )
ORDER BY tablename, indexname;

-- 6. Validation des requêtes réelles du Centre de supervision API (Lot 6B)
SELECT
  COUNT(*)::int AS total_requests,
  COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duration_ms), 0)::numeric(10,2) AS p50_duration_ms,
  COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::numeric(10,2) AS p95_duration_ms
FROM api_telemetry_events
WHERE created_at >= NOW() - INTERVAL '24 hours';

SELECT
  date_trunc('hour', created_at) AS bucket,
  COUNT(*)::int AS requests
FROM api_telemetry_events
WHERE created_at >= NOW() - INTERVAL '24 hours'
GROUP BY date_trunc('hour', created_at)
ORDER BY bucket ASC;
