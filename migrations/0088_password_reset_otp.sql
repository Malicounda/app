-- ============================================================================
-- Migration 0088 : Réinitialisation de mot de passe par code OTP (6 chiffres)
--                  + contrôle par domaine (`domaines.allow_password_reset`)
-- ============================================================================
-- Idempotente et transactionnelle (BEGIN ... COMMIT).
-- ============================================================================

BEGIN;

ALTER TABLE public.domaines
  ADD COLUMN IF NOT EXISTS allow_password_reset BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT 'CHASSE',
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_active
  ON public.password_reset_tokens (user_id)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email_active
  ON public.password_reset_tokens (LOWER(email), created_at DESC)
  WHERE used_at IS NULL;

DO $$
DECLARE
  app_role TEXT;
  seq_name TEXT;
BEGIN
  SELECT tableowner
    INTO app_role
  FROM pg_tables
  WHERE schemaname = 'public' AND tablename = 'users'
  LIMIT 1;

  IF app_role IS NULL OR app_role = '' OR app_role = 'postgres' THEN
    RETURN;
  END IF;

  IF to_regclass('public.password_reset_tokens') IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.password_reset_tokens OWNER TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.password_reset_tokens TO %I', app_role);
    seq_name := pg_get_serial_sequence('public.password_reset_tokens', 'id');
    IF seq_name IS NOT NULL THEN
      EXECUTE format('ALTER SEQUENCE %s OWNER TO %I', seq_name, app_role);
      EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %s TO %I', seq_name, app_role);
    END IF;
  END IF;
END
$$;

COMMIT;
