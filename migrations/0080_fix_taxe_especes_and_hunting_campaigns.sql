-- 0080_fix_taxe_especes_and_hunting_campaigns.sql
-- Objectif :
-- 1. Assurer la contrainte unique sur hunting_campaigns(year) requise par ON CONFLICT (year)
--    et initialiser la campagne active 2026-2027 si la table est vide.
-- 2. Standardiser taxe_especes pour exposer espece_id, prix_xof et taxable sans casser
--    d'éventuelles colonnes héritées (species_id, name, price, code).
-- 3. Ajouter les index manquants sur les tables très sollicitées (permits, hunters, taxes, messages, notifications).

BEGIN;

-- 1) hunting_campaigns : dédupliquer puis garantir l'index unique sur year
DELETE FROM hunting_campaigns a
USING hunting_campaigns b
WHERE a.id < b.id
  AND a.year = b.year;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hc_unique_year ON hunting_campaigns(year);
CREATE INDEX IF NOT EXISTS idx_hc_is_active ON hunting_campaigns(is_active);

INSERT INTO hunting_campaigns (start_date, end_date, year, is_active, notes)
SELECT '2026-11-15', '2027-04-30', '2026-2027', TRUE, 'Campagne cynégétique 2026-2027'
WHERE NOT EXISTS (SELECT 1 FROM hunting_campaigns);

-- 2) taxe_especes : colonnes attendues par /api/settings/hunting-taxes et /api/settings/species
ALTER TABLE taxe_especes ADD COLUMN IF NOT EXISTS espece_id INTEGER;
ALTER TABLE taxe_especes ADD COLUMN IF NOT EXISTS prix_xof INTEGER;
ALTER TABLE taxe_especes ADD COLUMN IF NOT EXISTS taxable BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE taxe_especes ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE taxe_especes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
DECLARE col TEXT;
BEGIN
  FOREACH col IN ARRAY ARRAY['species_id', 'name', 'price', 'code']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'taxe_especes' AND column_name = col
    ) THEN
      EXECUTE format('ALTER TABLE taxe_especes ALTER COLUMN %I DROP NOT NULL', col);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'taxe_especes' AND column_name = 'price'
  ) THEN
    EXECUTE 'UPDATE taxe_especes SET prix_xof = price WHERE prix_xof IS NULL AND price IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'taxe_especes' AND column_name = 'name'
  ) THEN
    EXECUTE '
      UPDATE taxe_especes te
      SET espece_id = e.id
      FROM especes e
      WHERE te.espece_id IS NULL AND te.name IS NOT NULL AND LOWER(TRIM(e.nom)) = LOWER(TRIM(te.name))
    ';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_taxe_especes_espece_id_unique
  ON taxe_especes(espece_id)
  WHERE espece_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_taxe_especes_taxable ON taxe_especes(taxable);

-- Initialiser taxe_especes depuis especes uniquement si taxe_especes est vide
INSERT INTO taxe_especes (espece_id, prix_xof, taxable)
SELECT
  e.id,
  CASE LOWER(TRIM(e.nom))
    WHEN 'phacochère (1)' THEN 15000
    WHEN 'phacochère (2)' THEN 20000
    WHEN 'phacochère (3)' THEN 25000
    WHEN 'céphalophe' THEN 40000
    WHEN 'ourébi' THEN 40000
    WHEN 'gazelle à front roux' THEN 50000
    WHEN 'guib harnaché' THEN 60000
    WHEN 'cobe de buffon' THEN 100000
    WHEN 'bubale (major)' THEN 100000
    WHEN 'buffle d’afrique' THEN 200000
    WHEN 'buffle d''afrique' THEN 200000
    WHEN 'hippotrague rouan' THEN 200000
    ELSE 0
  END AS prix_xof,
  COALESCE(e.taxable, TRUE)
FROM especes e
WHERE NOT EXISTS (SELECT 1 FROM taxe_especes)
ORDER BY e.id ASC;

-- 3) Index de performance manquants sur les requêtes fréquentes
CREATE INDEX IF NOT EXISTS idx_permits_hunter_id ON permits(hunter_id);
CREATE INDEX IF NOT EXISTS idx_permits_status_expiry ON permits(status, expiry_date);
CREATE INDEX IF NOT EXISTS idx_permits_created_by ON permits(created_by);
CREATE INDEX IF NOT EXISTS idx_hunters_region_dept ON hunters(region, departement);
CREATE INDEX IF NOT EXISTS idx_taxes_hunter_id ON taxes(hunter_id);
CREATE INDEX IF NOT EXISTS idx_taxes_permit_id ON taxes(permit_id);
CREATE INDEX IF NOT EXISTS idx_taxes_created_by ON taxes(created_by);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_read ON messages(recipient_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);

COMMIT;
