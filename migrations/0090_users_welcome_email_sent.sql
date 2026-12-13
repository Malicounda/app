-- ============================================================================
-- Migration 0090 : Suivi de l'envoi effectif de l'e-mail de bienvenue
-- ============================================================================
-- Permet de renvoyer automatiquement l'e-mail de bienvenue lorsqu'un admin
-- corrige l'adresse e-mail d'un compte qui ne l'avait jamais reçu.
-- ============================================================================

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS welcome_email_sent_at TIMESTAMPTZ;

COMMIT;
