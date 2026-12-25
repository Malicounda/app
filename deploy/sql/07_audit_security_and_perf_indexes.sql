-- =============================================================================
-- SYSCoDi - Migration 07 : Index FK manquants, anti-doublon paiement partenaire
-- et verrouillage SQL anti-escalation is_super_admin.
-- Exécution sûre et idempotente sans blocage (CONCURRENTLY sur les index).
-- =============================================================================

-- 1. Index manquants sur clés étrangères et colonnes chaudes
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_parent_message_id
  ON messages (parent_message_id)
  WHERE parent_message_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_group_message_reads_message_id
  ON group_message_reads (message_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_alert_id
  ON notifications (alert_id)
  WHERE alert_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_permits_category_id
  ON permits (category_id)
  WHERE category_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_history_entity_type_id
  ON history (entity_type, entity_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_hunter_id
  ON users (hunter_id)
  WHERE hunter_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agents_user_id
  ON agents (user_id)
  WHERE user_id IS NOT NULL;

-- 2. Index unique partiel anti-race-condition sur paiements partenaires en attente
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_api_partner_payments_one_pending_per_key
  ON api_partner_payments (key_id)
  WHERE status = 'pending_review';

-- 3. Durcissement du trigger prevent_update_protected_users() :
--    interdit toute transition is_super_admin FALSE -> TRUE hors session SuperAdmin explicite
CREATE OR REPLACE FUNCTION public.prevent_update_protected_users()
RETURNS TRIGGER AS $$
DECLARE
  is_sa BOOLEAN := EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = OLD.id) OR COALESCE(OLD.is_super_admin, FALSE);
  allow_sa_role_change BOOLEAN := current_setting('scodi.allow_superadmin_role_change', true) = 'on';
BEGIN
  IF COALESCE(NEW.is_super_admin, FALSE) IS DISTINCT FROM COALESCE(OLD.is_super_admin, FALSE) THEN
    IF NOT allow_sa_role_change THEN
      RAISE EXCEPTION 'Mise à jour interdite: modification de is_super_admin refusée';
    END IF;
  END IF;

  IF is_sa OR OLD.role = 'admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      IF is_sa OR NOT allow_sa_role_change THEN
        RAISE EXCEPTION 'Mise à jour interdite: changement de rôle interdit pour un compte protégé';
      END IF;
    END IF;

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

-- Recréer le trigger pour couvrir aussi la colonne is_super_admin (sinon UPDATE users SET is_super_admin=TRUE ne le déclencherait pas)
DROP TRIGGER IF EXISTS trg_prevent_update_protected_users ON users;
CREATE TRIGGER trg_prevent_update_protected_users
  BEFORE UPDATE OF role, is_active, active, is_suspended, is_super_admin
  ON users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_update_protected_users();
