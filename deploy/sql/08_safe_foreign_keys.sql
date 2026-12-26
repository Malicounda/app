-- =============================================================================
-- SYSCoDi - Migration 08 : Contraintes FOREIGN KEY sûres (0 orphelin vérifié)
-- Utilise NOT VALID puis VALIDATE CONSTRAINT pour éviter tout verrou bloquant
-- prolongé sur les tables métier actives.
-- 100 % idempotente et compatible avec deleteUser / deleteHunter (force=true).
-- Exclut volontairement :
--   - messages.sender_id (contient sender_id=0 pour les messages système)
--   - messages.recipient_id (1 ligne historique orpheline)
--   - guide_hunter_associations.hunter_id (1 ligne historique orpheline)
--   - permits.hunter_id / hunting_activities.hunter_id (préservation historique)
--   - alerts.sender_id / group_messages.sender_id / hunting_reports.user_id /
--     declaration_especes.user_id (NOT NULL sans cascade automatique)
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.add_safe_fk(
  p_table TEXT,
  p_col TEXT,
  p_ref_table TEXT,
  p_ref_col TEXT,
  p_conname TEXT,
  p_on_delete TEXT
) RETURNS VOID AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = p_table AND column_name = p_col
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = p_ref_table AND column_name = p_ref_col
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = p_conname
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(%I) ON DELETE %s NOT VALID',
      p_table, p_conname, p_col, p_ref_table, p_ref_col, p_on_delete
    );
    EXECUTE format(
      'ALTER TABLE public.%I VALIDATE CONSTRAINT %I',
      p_table, p_conname
    );
  END IF;
END;
$$ LANGUAGE plpgsql;

-- 1. Contraintes ON DELETE SET NULL (colonnes nullables / pistes d'audit)
SELECT pg_temp.add_safe_fk('history', 'user_id', 'users', 'id', 'fk_history_user_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('alerts', 'treated_by_user_id', 'users', 'id', 'fk_alerts_treated_by_user_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('messages', 'parent_message_id', 'messages', 'id', 'fk_messages_parent_message_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('users', 'hunter_id', 'hunters', 'id', 'fk_users_hunter_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('taxes', 'permit_id', 'permits', 'id', 'fk_taxes_permit_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('hunting_activities', 'permit_id', 'permits', 'id', 'fk_hunting_activities_permit_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('declaration_especes', 'hunter_id', 'hunters', 'id', 'fk_declaration_especes_hunter_id', 'SET NULL');
SELECT pg_temp.add_safe_fk('declaration_especes', 'permit_id', 'permits', 'id', 'fk_declaration_especes_permit_id', 'SET NULL');

-- 2. Contraintes ON DELETE CASCADE (entités dépendantes sans orphelins)
SELECT pg_temp.add_safe_fk('notifications', 'alert_id', 'alerts', 'id', 'fk_notifications_alert_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('notifications', 'user_id', 'users', 'id', 'fk_notifications_user_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('group_message_reads', 'message_id', 'group_messages', 'id', 'fk_group_message_reads_message_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('group_message_reads', 'user_id', 'users', 'id', 'fk_group_message_reads_user_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('guide_hunter_associations', 'guide_id', 'hunting_guides', 'id', 'fk_guide_hunter_assoc_guide_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('taxes', 'hunter_id', 'hunters', 'id', 'fk_taxes_hunter_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('permit_requests', 'hunter_id', 'hunters', 'id', 'fk_permit_requests_hunter_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('permit_requests', 'user_id', 'users', 'id', 'fk_permit_requests_user_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('hunting_reports', 'hunter_id', 'hunters', 'id', 'fk_hunting_reports_hunter_id', 'CASCADE');
SELECT pg_temp.add_safe_fk('hunting_reports', 'permit_id', 'permits', 'id', 'fk_hunting_reports_permit_id', 'CASCADE');
