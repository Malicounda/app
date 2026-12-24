-- Migration 0095 : Sécurité unifiée des terminaux, builds autorisés et protection anti-capture
-- Rétrocompatible 100 % : aucun blocage actif par défaut (ENFORCE_DEVICE_POLICY=false, EMULATOR_DETECTION_MODE=CALIBRATION)

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS allowed_devices JSONB NOT NULL DEFAULT '["WEB_BROWSER", "PHONE", "TABLET"]'::jsonb,
  ADD COLUMN IF NOT EXISTS allow_screenshots BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS strict_device_binding BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bound_device_uuid VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS last_device_info JSONB NULL,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

-- Attribuer DESKTOP_APP aux profils d'encadrement, administration, agents régionaux, amodiataires et demandeurs CITES
UPDATE users
SET allowed_devices = '["WEB_BROWSER", "DESKTOP_APP", "PHONE", "TABLET"]'::jsonb
WHERE (
    is_super_admin = TRUE
    OR role IN ('admin', 'agent', 'amodiataire', 'cites-applicant')
  )
  AND NOT (allowed_devices ? 'DESKTOP_APP');

CREATE INDEX IF NOT EXISTS idx_users_bound_device_uuid
  ON users (bound_device_uuid)
  WHERE bound_device_uuid IS NOT NULL;

CREATE TABLE IF NOT EXISTS allowed_client_builds (
  id SERIAL PRIMARY KEY,
  client_type VARCHAR(24) NOT NULL CHECK (client_type IN ('APK', 'DESKTOP')),
  app_channel VARCHAR(48) NOT NULL DEFAULT 'all',
  version_label VARCHAR(80) NOT NULL,
  signature_hash VARCHAR(128) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deprecated_at TIMESTAMP NULL,
  notes TEXT NULL,
  registered_by_user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_allowed_client_builds_type_hash UNIQUE (client_type, signature_hash)
);

CREATE INDEX IF NOT EXISTS idx_allowed_client_builds_lookup
  ON allowed_client_builds (client_type, signature_hash, is_active);

CREATE TABLE IF NOT EXISTS device_security_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enforce_device_policy BOOLEAN NOT NULL DEFAULT false,
  emulator_detection_mode VARCHAR(24) NOT NULL DEFAULT 'CALIBRATION' CHECK (emulator_detection_mode IN ('CALIBRATION', 'ENFORCE')),
  emulator_score_threshold INTEGER NOT NULL DEFAULT 60,
  calibration_started_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_by_user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO device_security_settings (id, enforce_device_policy, emulator_detection_mode, emulator_score_threshold)
VALUES (1, false, 'CALIBRATION', 60)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS device_security_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  username VARCHAR(120) NULL,
  action VARCHAR(80) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'info',
  client_type VARCHAR(24) NULL,
  device_type VARCHAR(32) NULL,
  device_uuid VARCHAR(255) NULL,
  uuid_source VARCHAR(32) NULL,
  ip_address VARCHAR(80) NULL,
  details JSONB NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_security_audit_created_at
  ON device_security_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_security_audit_action
  ON device_security_audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_security_audit_user
  ON device_security_audit_logs (user_id, created_at DESC);
