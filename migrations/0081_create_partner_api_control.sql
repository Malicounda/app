-- Migration 0081: Centre de contrôle API Partenaires (applications, clés SHA-256, permissions à 3 niveaux et journal des accès)

CREATE TABLE IF NOT EXISTS api_partner_apps (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  client_type TEXT NOT NULL DEFAULT 'partner',
  organization TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  require_user_context BOOLEAN NOT NULL DEFAULT FALSE,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  allowed_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  superadmin_restrictions JSONB NOT NULL DEFAULT '{"blockedFields": ["idNumber", "phone", "email", "address", "password"], "readOnly": true}'::jsonb,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_partner_keys (
  id SERIAL PRIMARY KEY,
  app_id INTEGER NOT NULL REFERENCES api_partner_apps(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_used_ip TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_partner_access_logs (
  id BIGSERIAL PRIMARY KEY,
  app_id INTEGER,
  app_name TEXT,
  key_id INTEGER,
  key_prefix TEXT,
  user_id INTEGER,
  user_role TEXT,
  domain TEXT,
  module_key TEXT,
  operation TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  allowed BOOLEAN NOT NULL DEFAULT FALSE,
  denial_reason TEXT,
  exposed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocked_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  ip_address TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_partner_keys_hash ON api_partner_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_api_partner_keys_app_id ON api_partner_keys(app_id);
CREATE INDEX IF NOT EXISTS idx_api_partner_logs_created_at ON api_partner_access_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_partner_logs_app_id ON api_partner_access_logs(app_id);
