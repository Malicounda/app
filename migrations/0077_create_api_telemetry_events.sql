CREATE TABLE IF NOT EXISTS api_telemetry_events (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  api_version VARCHAR(16) NOT NULL,
  method VARCHAR(10) NOT NULL,
  path_pattern TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  error_code VARCHAR(80),
  duration_ms INTEGER NOT NULL,
  controlled_domain VARCHAR(64),
  x_domain_header VARCHAR(64),
  auth_mode VARCHAR(16) NOT NULL DEFAULT 'none',
  idempotency_status VARCHAR(32) NOT NULL DEFAULT 'none',
  user_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_api_telemetry_events_created_at
  ON api_telemetry_events (created_at);

CREATE INDEX IF NOT EXISTS idx_api_telemetry_events_status_created
  ON api_telemetry_events (status_code, created_at);

CREATE INDEX IF NOT EXISTS idx_api_telemetry_events_path_created
  ON api_telemetry_events (path_pattern, created_at);
