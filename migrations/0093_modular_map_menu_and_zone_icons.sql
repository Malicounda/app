-- 0093_modular_map_menu_and_zone_icons.sql
-- Enrichit zone_types et protected_zone_types (icônes intégrées/téléversées, couleurs, ordre, emplacement carte)
-- 100% additif et idempotent, sans perte de données.

ALTER TABLE zone_types
  ADD COLUMN IF NOT EXISTS icon_type TEXT NOT NULL DEFAULT 'builtin',
  ADD COLUMN IF NOT EXISTS icon_value TEXT,
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS show_in_map_menu BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE zone_types SET icon_type = 'builtin', icon_value = 'crosshairs', sort_order = 1 WHERE LOWER(key) = 'zic' AND icon_value IS NULL;
UPDATE zone_types SET icon_type = 'builtin', icon_value = 'crosshairs', sort_order = 2 WHERE LOWER(key) = 'amodiee' AND icon_value IS NULL;
UPDATE zone_types SET icon_type = 'builtin', icon_value = 'paw', sort_order = 3 WHERE LOWER(key) = 'parc_visite' AND icon_value IS NULL;
UPDATE zone_types SET icon_type = 'builtin', icon_value = 'bullseye', sort_order = 4 WHERE LOWER(key) = 'regulation' AND icon_value IS NULL;

ALTER TABLE protected_zone_types
  ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#065f46',
  ADD COLUMN IF NOT EXISTS icon_type TEXT NOT NULL DEFAULT 'builtin',
  ADD COLUMN IF NOT EXISTS icon_value TEXT,
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS show_in_map_menu BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS placement TEXT NOT NULL DEFAULT 'submenu';
