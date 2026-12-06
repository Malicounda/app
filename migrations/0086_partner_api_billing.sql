-- ============================================================================
-- Migration 0086 : Abonnements API Partenaires (Wave & PI-SPI par lien / alias / QR,
--                  file de validation manuelle prête pour webhooks API futurs)
-- ============================================================================
-- Idempotente et transactionnelle (BEGIN ... COMMIT).
-- Les clés existantes reçoivent billing_mode = 'exempt' par défaut afin de ne
-- provoquer aucune rupture sur les intégrations déjà en production.
-- ============================================================================

BEGIN;

-- 0. S'assurer que les tables socles api_partner_apps / api_partner_keys existent
--    (idempotent : sans effet si déjà initialisées par le serveur)
CREATE TABLE IF NOT EXISTS public.api_partner_apps (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  client_type TEXT NOT NULL DEFAULT 'partner',
  organization TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  require_user_context BOOLEAN NOT NULL DEFAULT FALSE,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  allowed_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  superadmin_restrictions JSONB NOT NULL DEFAULT '{"blockedFields": ["idNumber", "phone", "email", "address", "password"], "readOnly": true}'::jsonb,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.api_partner_keys (
  id SERIAL PRIMARY KEY,
  app_id INTEGER NOT NULL REFERENCES public.api_partner_apps(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_encrypted TEXT,
  pin_encrypted TEXT,
  pin_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_used_ip TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Extension de api_partner_keys : mode de facturation par clé + statut d'abonnement
ALTER TABLE public.api_partner_keys
  ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'exempt',
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS current_plan_code TEXT,
  ADD COLUMN IF NOT EXISTS last_paid_at TIMESTAMPTZ;

-- 2. Catalogue des formules d'abonnement (tarifs modifiables depuis le SuperAdmin)
CREATE TABLE IF NOT EXISTS public.api_partner_plans (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  duration_months INTEGER NOT NULL CHECK (duration_months > 0 AND duration_months <= 120),
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  currency TEXT NOT NULL DEFAULT 'XOF',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.api_partner_plans (code, name, description, duration_months, amount_xof, currency, is_active, sort_order)
VALUES
  ('quarterly_3m', 'Trimestriel (3 mois)', 'Accès API partenaire pour une durée de 3 mois', 3, 25000, 'XOF', TRUE, 1),
  ('annual_12m', 'Annuel (12 mois)', 'Accès API partenaire pour une durée de 12 mois', 12, 85000, 'XOF', TRUE, 2)
ON CONFLICT (code) DO NOTHING;

-- 3. Configuration des moyens de paiement (Wave & PI-SPI : lien générique, liens par formule, Alias PI-SPI, image QR)
CREATE TABLE IF NOT EXISTS public.api_payment_methods (
  id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  default_payment_url TEXT,
  plan_payment_urls JSONB NOT NULL DEFAULT '{}'::jsonb,
  payment_alias TEXT,
  alias_label TEXT,
  instructions TEXT,
  qr_image_data TEXT,
  qr_image_mime TEXT,
  qr_updated_at TIMESTAMPTZ,
  api_mode TEXT NOT NULL DEFAULT 'manual',
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.api_payment_methods (
  provider, display_name, is_enabled, default_payment_url, plan_payment_urls,
  payment_alias, alias_label, instructions, api_mode
)
VALUES
  (
    'wave',
    'Wave',
    TRUE,
    NULL,
    '{}'::jsonb,
    NULL,
    NULL,
    'Effectuez le paiement via le lien Wave ou en scannant la carte QR, puis renseignez votre référence de transaction (ID) et/ou une capture.',
    'manual'
  ),
  (
    'pispi',
    'PI-SPI (Paiement Instantané UEMOA)',
    TRUE,
    NULL,
    '{}'::jsonb,
    NULL,
    'Alias PI-SPI',
    'Effectuez le transfert instantané UEMOA vers l''alias PI-SPI ou en scannant le QR code, puis soumettez votre référence de transaction.',
    'manual'
  )
ON CONFLICT (provider) DO NOTHING;

-- 4. Historique et file de validation des paiements d'abonnement (prêt pour validation manuelle ET webhooks API)
CREATE TABLE IF NOT EXISTS public.api_partner_payments (
  id SERIAL PRIMARY KEY,
  key_id INTEGER NOT NULL REFERENCES public.api_partner_keys(id) ON DELETE CASCADE,
  app_id INTEGER NOT NULL REFERENCES public.api_partner_apps(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  provider TEXT NOT NULL,
  verification_mode TEXT NOT NULL DEFAULT 'manual_proof',
  expected_amount_xof INTEGER NOT NULL CHECK (expected_amount_xof >= 0),
  paid_amount_xof INTEGER,
  currency TEXT NOT NULL DEFAULT 'XOF',
  transaction_ref TEXT,
  sender_account TEXT,
  proof_image_data TEXT,
  proof_image_mime TEXT,
  partner_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review',
  raw_provider_payload JSONB,
  reviewed_by INTEGER,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  applied_expires_from TIMESTAMPTZ,
  applied_expires_to TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_partner_payments_status ON public.api_partner_payments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_partner_payments_key_id ON public.api_partner_payments(key_id, created_at DESC);

-- Empêcher la réutilisation d'une même référence de transaction Wave / PI-SPI déjà en attente ou validée
CREATE UNIQUE INDEX IF NOT EXISTS idx_api_partner_payments_unique_ref
  ON public.api_partner_payments (provider, LOWER(BTRIM(transaction_ref)))
  WHERE transaction_ref IS NOT NULL AND BTRIM(transaction_ref) <> '' AND status IN ('pending_review', 'approved');

COMMIT;
