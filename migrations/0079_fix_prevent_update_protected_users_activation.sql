-- Correctif trigger prevent_update_protected_users() :
-- 1) L'activation (FALSE -> TRUE sur active / is_active) d'un compte admin promu ou réactivé doit être autorisée
--    (seule la désactivation TRUE -> FALSE est interdite sur un compte protégé).
-- 2) Un Super-Admin peut modifier le rôle d'un administrateur de domaine via la variable transactionnelle
--    SET LOCAL scodi.allow_superadmin_role_change = 'on', tout en gardant les Super-Admins strictement verrouillés.

CREATE OR REPLACE FUNCTION public.prevent_update_protected_users()
RETURNS TRIGGER AS $$
DECLARE
  is_sa BOOLEAN := EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = OLD.id) OR COALESCE(OLD.is_super_admin, FALSE);
  allow_sa_role_change BOOLEAN := current_setting('scodi.allow_superadmin_role_change', true) = 'on';
BEGIN
  IF is_sa OR OLD.role = 'admin' THEN
    -- Interdire le changement de rôle sur un Super-Admin ; pour un admin de domaine, autoriser uniquement via session Super-Admin explicite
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

    -- Interdire la suspension (FALSE -> TRUE)
    IF COALESCE(OLD.is_suspended, FALSE) = FALSE AND COALESCE(NEW.is_suspended, FALSE) = TRUE THEN
      RAISE EXCEPTION 'Mise à jour interdite: suspension interdite pour un compte protégé';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
