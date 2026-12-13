-- Contrôle des canaux de connexion par domaine (Web, Desktop Electron, APK Capacitor)
-- + préparation non-bloquante de la double authentification (2FA TOTP) sur users.
-- Migration 100 % idempotente et rétrocompatible (tous les canaux actifs par défaut).

ALTER TABLE domaines
  ADD COLUMN IF NOT EXISTS allow_web BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_desktop BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_apk BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS totp_verified_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS totp_recovery_codes_hash TEXT;
