-- Migration: Création de la table theme_systeme
-- Cette table persiste les configurations de thème (couleurs, palettes, domaines)
-- pour que les modifications faites par le SuperAdmin soient conservées côté serveur.

CREATE TABLE IF NOT EXISTS theme_systeme (
  id SERIAL PRIMARY KEY,
  nom TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT false,
  config JSON NOT NULL,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Index pour récupérer rapidement le thème actif
CREATE INDEX IF NOT EXISTS idx_theme_systeme_active ON theme_systeme (is_active) WHERE is_active = true;
