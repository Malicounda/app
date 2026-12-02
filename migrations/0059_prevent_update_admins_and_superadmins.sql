BEGIN;

-- Bloquer certaines mises à jour sur les comptes protégés (admins + super admins)
-- Objectif: empêcher la désactivation/suspension et le changement de rôle.
CREATE OR REPLACE FUNCTION prevent_update_protected_users()
RETURNS TRIGGER AS $$
DECLARE
  is_sa BOOLEAN := EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = OLD.id) OR COALESCE(OLD.is_super_admin, FALSE);
  allow_sa_role_change BOOLEAN := current_setting('scodi.allow_superadmin_role_change', true) = 'on';
BEGIN
  -- Comptes protégés: super admin (super_admins / is_super_admin) OU role=admin
  IF is_sa OR OLD.role = 'admin' THEN

    -- Interdire le changement de rôle (autorisé pour un admin de domaine uniquement sous contrôle Super-Admin)
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      IF is_sa OR NOT allow_sa_role_change THEN
        RAISE EXCEPTION 'Mise à jour interdite: changement de rôle interdit pour un compte protégé';
      END IF;
    END IF;

    -- Interdire la désactivation (TRUE -> FALSE) tout en autorisant l'activation (FALSE -> TRUE)
    IF COALESCE(OLD.is_active, FALSE) = TRUE AND COALESCE(NEW.is_active, FALSE) = FALSE THEN
      RAISE EXCEPTION 'Mise à jour interdite: désactivation interdite pour un compte protégé';
    END IF;

    IF COALESCE(OLD.active, FALSE) = TRUE AND COALESCE(NEW.active, FALSE) = FALSE THEN
      RAISE EXCEPTION 'Mise à jour interdite: désactivation (active) interdite pour un compte protégé';
    END IF;

    IF COALESCE(OLD.is_suspended, FALSE) = FALSE AND COALESCE(NEW.is_suspended, FALSE) = TRUE THEN
      RAISE EXCEPTION 'Mise à jour interdite: suspension interdite pour un compte protégé';
    END IF;

  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_update_protected_users ON users;
CREATE TRIGGER trg_prevent_update_protected_users
BEFORE UPDATE OF role, is_active, active, is_suspended ON users
FOR EACH ROW
EXECUTE FUNCTION prevent_update_protected_users();

COMMIT;
