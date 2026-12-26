-- =============================================================================
-- SYSCoDi - Migration 09 : Alignement idempotent des 10 colonnes users récentes
-- (déjà présentes dans scodi_prod, nécessaires pour Staging scodi_bench et
-- tout environnement local aligné sur shared/schema.ts).
-- =============================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_reset_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS password_change_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS allowed_devices jsonb NOT NULL DEFAULT '["WEB_BROWSER", "PHONE", "TABLET"]'::jsonb,
  ADD COLUMN IF NOT EXISTS allow_screenshots boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS strict_device_binding boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bound_device_uuid character varying,
  ADD COLUMN IF NOT EXISTS last_device_info jsonb,
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS allowed_apps jsonb;
