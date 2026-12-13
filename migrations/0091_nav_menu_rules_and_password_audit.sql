-- ============================================================================
-- Migration 0091 : Contrôle dynamique des menus/pages (`nav_menu_rules`)
--                  + compteurs d'audit mot de passe sur `users`
-- ============================================================================
-- Idempotente et transactionnelle (BEGIN ... COMMIT).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.nav_menu_rules (
  id SERIAL PRIMARY KEY,
  target_type TEXT NOT NULL DEFAULT 'ROLE',
  target_role TEXT,
  target_user_id INTEGER REFERENCES public.users(id) ON DELETE CASCADE,
  page_key TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by_user_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_nav_menu_rules_unique_target
  ON public.nav_menu_rules (target_type, COALESCE(target_role, ''), COALESCE(target_user_id, 0), page_key);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_reset_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS password_change_count INTEGER NOT NULL DEFAULT 0;

-- Rétro-remplissage léger du compteur de réinitialisations déjà effectuées par OTP
DO $$
BEGIN
  IF to_regclass('public.password_reset_tokens') IS NOT NULL THEN
    UPDATE public.users u
    SET password_reset_count = GREATEST(u.password_reset_count, sub.cnt)
    FROM (
      SELECT user_id, COUNT(*)::int AS cnt
      FROM public.password_reset_tokens
      WHERE used_at IS NOT NULL
      GROUP BY user_id
    ) sub
    WHERE u.id = sub.user_id AND u.password_reset_count = 0;
  END IF;
END
$$;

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

  IF to_regclass('public.nav_menu_rules') IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.nav_menu_rules OWNER TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.nav_menu_rules TO %I', app_role);
    seq_name := pg_get_serial_sequence('public.nav_menu_rules', 'id');
    IF seq_name IS NOT NULL THEN
      EXECUTE format('ALTER SEQUENCE %s OWNER TO %I', seq_name, app_role);
      EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %s TO %I', seq_name, app_role);
    END IF;
  END IF;
END
$$;

COMMIT;
