-- ============================================================================
-- Migration 0085: Protection native PostgreSQL de la table super_admins
-- et des comptes Super Admin dans la table users.
--
-- Garanties au niveau moteur PostgreSQL :
--   1. TRUNCATE interdit sur public.super_admins (y compris via CASCADE).
--   2. DELETE interdit sur public.super_admins hors session de maintenance
--      explicitement autorisee (SET LOCAL scodi.allow_superadmin_maintenance = 'on').
--   3. TRUNCATE direct interdit sur public.users afin d'empecher l'effacement
--      accidentel des comptes Super Admin (le vidage de users doit utiliser
--      DELETE FROM public.users WHERE id NOT IN (SELECT user_id FROM public.super_admins)).
--   4. DELETE interdit sur toute ligne de public.users referencee dans
--      public.super_admins hors session de maintenance autorisee.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.scodi_guard_super_admins_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('scodi.allow_superadmin_maintenance', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'La table public.super_admins est verrouillee au niveau PostgreSQL (TRUNCATE interdit).'
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION public.scodi_guard_super_admins_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('scodi.allow_superadmin_maintenance', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'La table public.super_admins est protegee au niveau PostgreSQL : suppression du Super Admin (user_id=%) refusee.', OLD.user_id
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION public.scodi_guard_users_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('scodi.allow_superadmin_maintenance', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'TRUNCATE direct interdit sur public.users afin de preserver les comptes super_admins. Utilisez une purge selective (DELETE WHERE id NOT IN super_admins).'
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION public.scodi_guard_users_delete_superadmin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('scodi.allow_superadmin_maintenance', true) = 'on' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM public.super_admins sa WHERE sa.user_id = OLD.id) THEN
    RAISE EXCEPTION 'Suppression refusee au niveau PostgreSQL : l''utilisateur id=% est protege par public.super_admins.', OLD.id
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_scodi_protect_super_admins_truncate ON public.super_admins;
CREATE TRIGGER trg_scodi_protect_super_admins_truncate
  BEFORE TRUNCATE ON public.super_admins
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.scodi_guard_super_admins_truncate();

DROP TRIGGER IF EXISTS trg_scodi_protect_super_admins_delete ON public.super_admins;
CREATE TRIGGER trg_scodi_protect_super_admins_delete
  BEFORE DELETE ON public.super_admins
  FOR EACH ROW
  EXECUTE FUNCTION public.scodi_guard_super_admins_delete();

DROP TRIGGER IF EXISTS trg_scodi_protect_users_truncate ON public.users;
CREATE TRIGGER trg_scodi_protect_users_truncate
  BEFORE TRUNCATE ON public.users
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.scodi_guard_users_truncate();

DROP TRIGGER IF EXISTS trg_scodi_protect_users_delete_superadmin ON public.users;
CREATE TRIGGER trg_scodi_protect_users_delete_superadmin
  BEFORE DELETE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.scodi_guard_users_delete_superadmin();
