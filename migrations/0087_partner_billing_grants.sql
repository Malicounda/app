-- ============================================================================
-- Migration 0087 : Alignement propriétaire / droits sur les tables API Partenaires
--                  et Facturation (Wave & PI-SPI) avec le rôle applicatif DB
--                  (scodi_app en Production, scodi_bench_app en Staging)
-- ============================================================================
-- Idempotente et transactionnelle (BEGIN ... COMMIT).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  app_role TEXT;
  tbl TEXT;
  seq_name TEXT;
BEGIN
  SELECT tableowner
    INTO app_role
  FROM pg_tables
  WHERE schemaname = 'public' AND tablename = 'users'
  LIMIT 1;

  IF app_role IS NULL OR app_role = '' OR app_role = 'postgres' THEN
    RAISE NOTICE 'Aucun rôle applicatif distinct détecté pour public.users (owner=%).', COALESCE(app_role, 'null');
    RETURN;
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'api_partner_apps',
    'api_partner_keys',
    'api_partner_plans',
    'api_payment_methods',
    'api_partner_payments'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO %I', tbl, app_role);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', tbl, app_role);
      seq_name := pg_get_serial_sequence('public.' || tbl, 'id');
      IF seq_name IS NOT NULL THEN
        EXECUTE format('ALTER SEQUENCE %s OWNER TO %I', seq_name, app_role);
        EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %s TO %I', seq_name, app_role);
      END IF;
    END IF;
  END LOOP;
END
$$;

COMMIT;
