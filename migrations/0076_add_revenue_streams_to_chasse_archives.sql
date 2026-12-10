-- Ajout de la décomposition hiérarchique par flux financiers (Grands titres + Sous-titres)
-- et des lignes de recettes dynamiques (JSONB) dans la table isolée chasse_archives_historiques.
-- 100% rétrocompatible : toutes les colonnes détaillées sont nullable pour les années anciennes.

ALTER TABLE chasse_archives_historiques
  ADD COLUMN IF NOT EXISTS recettes_permis_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_permis_petite_chasse_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_permis_gibier_eau_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_permis_grande_chasse_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_taxes_abattage_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_amodiation_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_licence_amodiation_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_taxe_amodiation_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_autres_redevances_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_contentieux_fcfa BIGINT,
  ADD COLUMN IF NOT EXISTS recettes_lignes_json JSONB NOT NULL DEFAULT '[]'::jsonb;
