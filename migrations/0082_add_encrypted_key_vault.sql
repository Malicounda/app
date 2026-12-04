-- Migration 0082: Ajout du coffre chiffré AES-256-GCM pour permettre au SuperAdmin de recopier ou re-télécharger les clés actives

ALTER TABLE api_partner_keys
  ADD COLUMN IF NOT EXISTS key_encrypted TEXT;
