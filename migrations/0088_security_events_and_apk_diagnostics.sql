-- Migration 0088: SOC Security & Overload Events Journal + APK Crash & Diagnostics Telemetry
-- Idempotent migration safe for re-execution on staging and production PostgreSQL.

CREATE TABLE IF NOT EXISTS system_security_events (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  category VARCHAR(32) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'info',
  risk_score SMALLINT NOT NULL DEFAULT 0,
  source_ip VARCHAR(64),
  method VARCHAR(10),
  path TEXT,
  status_code INTEGER,
  duration_ms INTEGER,
  user_id INTEGER,
  actor_username VARCHAR(128),
  actor_role VARCHAR(64),
  user_agent TEXT,
  rule_id VARCHAR(64),
  mitre_tactic VARCHAR(96),
  summary TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  fingerprint VARCHAR(64),
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  resolved_by INTEGER,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_created_at
  ON system_security_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_last_seen
  ON system_security_events (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_severity_status
  ON system_security_events (severity, status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_category
  ON system_security_events (category, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_source_ip
  ON system_security_events (source_ip, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_sec_events_fingerprint
  ON system_security_events (fingerprint, last_seen_at DESC);


CREATE TABLE IF NOT EXISTS apk_crash_reports (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  fingerprint VARCHAR(64) NOT NULL,
  app_name VARCHAR(64) NOT NULL,
  app_channel VARCHAR(32),
  platform VARCHAR(32) NOT NULL,
  app_version VARCHAR(64),
  ota_bundle_id VARCHAR(64),
  device_manufacturer VARCHAR(64),
  device_model VARCHAR(128),
  os_name VARCHAR(32),
  os_version VARCHAR(32),
  webview_version VARCHAR(64),
  screen_resolution VARCHAR(32),
  network_type VARCHAR(32),
  is_online BOOLEAN NOT NULL DEFAULT true,
  battery_level SMALLINT,
  memory_used_mb INTEGER,
  user_id INTEGER,
  username VARCHAR(128),
  user_full_name VARCHAR(160),
  user_matricule VARCHAR(64),
  user_role VARCHAR(64),
  user_region VARCHAR(64),
  user_departement VARCHAR(64),
  source_ip VARCHAR(64),
  error_type VARCHAR(48) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'error',
  is_fatal BOOLEAN NOT NULL DEFAULT false,
  error_name VARCHAR(128),
  error_message TEXT NOT NULL,
  stack_trace TEXT,
  component_stack TEXT,
  route TEXT,
  api_endpoint TEXT,
  http_status INTEGER,
  breadcrumbs JSONB NOT NULL DEFAULT '[]'::jsonb,
  extra_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_user_agent TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'new',
  resolved_by INTEGER,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_apk_crash_created_at
  ON apk_crash_reports (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_apk_crash_last_seen
  ON apk_crash_reports (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_apk_crash_app_status
  ON apk_crash_reports (app_name, status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_apk_crash_fingerprint
  ON apk_crash_reports (fingerprint, status);

CREATE INDEX IF NOT EXISTS idx_apk_crash_user_id
  ON apk_crash_reports (user_id, last_seen_at DESC);
