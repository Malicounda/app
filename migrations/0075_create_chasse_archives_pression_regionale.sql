-- Table isolée d'archives historiques de pression cynégétique par région et espèce (Tableau 3 DEFCCS)
-- Totalement indépendante des tables opérationnelles (hunting_activities, permits, hunters).

CREATE TABLE IF NOT EXISTS chasse_archives_pression_regionale (
  id SERIAL PRIMARY KEY,
  year INTEGER NOT NULL,
  campaign_label TEXT NOT NULL,
  region TEXT NOT NULL,
  species_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'petite_chasse',
  quantity INTEGER NOT NULL DEFAULT 0,
  source TEXT DEFAULT 'DEFCCS',
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (year, region, species_name)
);

CREATE INDEX IF NOT EXISTS idx_chasse_archives_pression_year_region
  ON chasse_archives_pression_regionale (year, region);
