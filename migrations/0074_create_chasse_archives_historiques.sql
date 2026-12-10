-- Table isolée d'archives historiques cynégétiques (DEFCCS)
-- Totalement indépendante des tables opérationnelles (permits, hunters, taxes, hunting_activities, infractions).
-- Permet de conserver et analyser l'historique pluriannuel (chasseurs, permis, prélèvements par famille,
-- plan de tir ZIC de la Falémé et recettes encaissées) sans perturber la campagne en cours.

CREATE TABLE IF NOT EXISTS chasse_archives_historiques (
  year INTEGER PRIMARY KEY,
  campaign_label TEXT NOT NULL,
  hunters_touristes INTEGER,
  hunters_residents_coutumiers INTEGER,
  hunters_total INTEGER,
  permits_touristes INTEGER,
  permits_residents INTEGER,
  permits_coutumiers INTEGER,
  permits_total INTEGER,
  prelev_canards INTEGER,
  prelev_columbides INTEGER,
  prelev_francolins INTEGER,
  prelev_gangas INTEGER,
  prelev_phacocheres INTEGER,
  prelev_pintades INTEGER,
  prelev_total INTEGER,
  faleme_quota INTEGER,
  faleme_execute INTEGER,
  faleme_taux_pct NUMERIC(6, 2),
  recettes_fcfa BIGINT,
  source TEXT DEFAULT 'DEFCCS',
  notes TEXT,
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chasse_archives_historiques_year
  ON chasse_archives_historiques (year);
