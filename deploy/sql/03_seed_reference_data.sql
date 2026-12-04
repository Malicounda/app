-- ============================================================================
-- SCODI Lot 6D4 — Référentiels métier indispensables (idempotent)
-- Sources réelles exclusives du dépôt :
--   - domaines : server/controllers/domaines.controller.ts, shared/schema.ts, 0041
--   - zone_types / zone_statuses : shared/schema.ts & server/routes/settings.routes.ts
--   - roles_metier : migrations/0048 & 0051 (+ unicité vérifiée par 01_post_drizzle_objects.sql)
--   - permit_categories / permit_category_prices : migrations/0021, 0024, 0025
--   - especes : migrations/0035_seed_especes.sql & 0036_seed_especes_min.sql
--
-- Note explicite sur eco_geographie_zones :
--   Les 4 lignes historiques de migrations/0003_create_eco_zones_table.sql
--   (colonnes name, description, coords jsonb, color) ne sont PAS insérées ici :
--   le schéma actuel (shared/schema.ts & ecoZones.controller.ts) attend des
--   polygones SIG PostGIS (ogc_fid, area, perimeter, zone, nom, geometry SRID 32628)
--   sans correspondance démontrable avec ces anciennes zones JSON synthétiques.
--   Les données eco_geographie_zones doivent provenir d'un import shapefile réel.
--
-- Aucun compte utilisateur ni ancienne donnée métier n'est inséré ici.
-- ============================================================================

BEGIN;

-- 1. Domaines applicatifs canoniques
INSERT INTO domaines (nom_domaine, code_slug, is_active, is_visible, allow_self_registration)
SELECT v.nom_domaine, v.code_slug, TRUE, TRUE, v.allow_self
FROM (
  VALUES
    ('CHASSE', 'chasse', TRUE),
    ('PRODUITS FORESTIERS', 'produits_forestiers', FALSE),
    ('REBOISEMENT', 'reboisement', FALSE),
    ('ALERTE', 'alerte', FALSE)
) AS v(nom_domaine, code_slug, allow_self)
WHERE NOT EXISTS (
  SELECT 1 FROM domaines d WHERE d.nom_domaine = v.nom_domaine OR d.code_slug = v.code_slug
);

-- 2. Types et statuts de zones (alignés sur shared/schema.ts & settings.routes.ts)
INSERT INTO zone_types (key, label, color, is_active) VALUES
  ('zic', 'ZIC', '#0ea5e9', true),
  ('amodiee', 'Amodiée', '#8b5cf6', true),
  ('parc_visite', 'Parc de visite', '#f59e0b', true),
  ('regulation', 'Régulation', '#dc2626', true)
ON CONFLICT (key) DO NOTHING;

-- zone_statuses ne possède pas de colonne 'color' dans shared/schema.ts ni settings.routes.ts
INSERT INTO zone_statuses (key, label, is_active) VALUES
  ('active', 'Actif', true),
  ('inactive', 'Inactif', true),
  ('suspended', 'Suspendu', true),
  ('maintenance', 'En maintenance', true)
ON CONFLICT (key) DO NOTHING;

-- 3. Rôle métier minimal (0048 & 0051) — index unique roles_metier_code_unique posé par 01_post_drizzle_objects.sql
INSERT INTO roles_metier (code, label_fr, is_active)
VALUES ('CHEF_DIVISION', 'Chef de division', TRUE)
ON CONFLICT (code) DO NOTHING;

-- 4. Catégories de permis et tarifs de base (0021, 0024, 0025)
INSERT INTO permit_categories (key, label_fr, groupe, genre, sous_categorie, default_validity_days, max_renewals, is_active)
VALUES
  ('touriste-1-semaine-petite', 'Touriste (1 semaine) – Petite chasse', 'petite-chasse', 'touriste', NULL, 7, 0, TRUE),
  ('touriste-2-semaines-petite', 'Touriste (2 semaines) – Petite chasse', 'petite-chasse', 'touriste', NULL, 14, 0, TRUE),
  ('touriste-1-mois-petite', 'Touriste (1 mois) – Petite chasse', 'petite-chasse', 'touriste', NULL, 30, 0, TRUE),
  ('touriste-1-semaine-grande', 'Touriste (1 semaine) – Grande chasse', 'grande-chasse', 'touriste', NULL, 7, 0, TRUE),
  ('touriste-2-semaines-grande', 'Touriste (2 semaines) – Grande chasse', 'grande-chasse', 'touriste', NULL, 14, 0, TRUE),
  ('touriste-1-mois-grande', 'Touriste (1 mois) – Grande chasse', 'grande-chasse', 'touriste', NULL, 30, 0, TRUE),
  ('touriste-1-semaine-gibier-eau', 'Touriste (1 semaine) – Gibier d''eau', 'gibier-eau', 'touriste', NULL, 7, 2, TRUE),
  ('touriste-2-semaines-gibier-eau', 'Touriste (2 semaines) – Gibier d''eau', 'gibier-eau', 'touriste', '2-semaines', 14, 2, TRUE),
  ('touriste-1-mois-gibier-eau', 'Touriste (1 mois) – Gibier d''eau', 'gibier-eau', 'touriste', NULL, 30, 2, TRUE),
  ('coutumier-petite', 'Coutumier', 'petite-chasse', 'coutumier', NULL, NULL, 1, TRUE),
  ('resident-petite', 'Résident – Petite chasse', 'petite-chasse', 'resident', NULL, NULL, 0, TRUE),
  ('resident-grande', 'Résident – Grande chasse', 'grande-chasse', 'resident', NULL, NULL, 0, TRUE),
  ('resident-gibier-eau', 'Résident – Gibier d''eau', 'gibier-eau', 'resident', NULL, NULL, 2, TRUE),
  ('scientifique', 'Scientifique', 'autre', 'scientifique', NULL, NULL, 0, TRUE),
  ('commerciale-capture', 'Capture commerciale', 'autre', 'commercial', NULL, NULL, 0, TRUE),
  ('oisellerie', 'Oisellerie (Fauconnerie)', 'autre', 'oisellerie', NULL, NULL, 0, TRUE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO permit_category_prices (category_id, season_year, tarif_xof, is_active)
SELECT pc.id, '2025-2026', CASE WHEN pc.key = 'touriste-2-semaines-gibier-eau' THEN 25000 ELSE 0 END, TRUE
FROM permit_categories pc
WHERE pc.key IN (
  'touriste-2-semaines-gibier-eau', 'coutumier-petite',
  'resident-petite', 'resident-grande', 'resident-gibier-eau',
  'scientifique', 'commerciale-capture', 'oisellerie'
)
ON CONFLICT (category_id, season_year) DO NOTHING;

-- 6. Espèces fauniques de base (0035)
INSERT INTO especes (nom, nom_scientifique, cites_annexe, statut_protection, chassable, taxable, groupe)
SELECT v.nom, v.nom_scientifique, v.cites_annexe, v.statut_protection, v.chassable, v.taxable, 'autre'
FROM (
  VALUES
    ('Phacochère (1)',       'Phacochoerus africanus',      'Non CITES', 'Aucun',    TRUE,  TRUE),
    ('Céphalophe',           'Cephalophus rufilatus',       'Non CITES', 'Aucun',    TRUE,  TRUE),
    ('Phacochère (2)',       'Phacochoerus africanus',      'Non CITES', 'Aucun',    TRUE,  TRUE),
    ('Phacochère (3)',       'Phacochoerus africanus',      'Non CITES', 'Aucun',    TRUE,  TRUE),
    ('Gazelle à front roux', 'Eudorcas rufifrons',          'III',       'Intégral', FALSE, TRUE),
    ('Buffle d’Afrique',     'Syncerus caffer',             'Non CITES', 'Intégral', FALSE, TRUE),
    ('Cobe de Buffon',       'Kobus kob kob',               'Non CITES', 'Partiel',  TRUE,  TRUE),
    ('Ourébi',               'Ourebia ourebi',              'Non CITES', 'Partiel',  TRUE,  TRUE),
    ('Guib harnaché',        'Tragelaphus scriptus',        'Non CITES', 'Partiel',  TRUE,  TRUE),
    ('Hippotrague rouan',    'Hippotragus equinus',         'Non CITES', 'Intégral', FALSE, TRUE),
    ('Bubale (major)',       'Alcelaphus buselaphus major', 'Non CITES', 'Intégral', FALSE, TRUE)
) AS v(nom, nom_scientifique, cites_annexe, statut_protection, chassable, taxable)
WHERE NOT EXISTS (
  SELECT 1 FROM especes e WHERE e.nom = v.nom
);

COMMIT;
