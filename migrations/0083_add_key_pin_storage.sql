-- Migration 0083: Enregistrement chiffré optionnel du code PIN et gestion de son état activé/désactivé

ALTER TABLE api_partner_keys
  ADD COLUMN IF NOT EXISTS pin_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS pin_enabled BOOLEAN NOT NULL DEFAULT FALSE;
