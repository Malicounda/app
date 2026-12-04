-- ============================================================================
-- Migration 0085 : Correction encodage UTF-8 (mojibake) & nettoyage libellés
--                  géographiques (regions, departements, arrondissements,
--                  communes, localites, hunting_activities)
-- ============================================================================
-- Idempotente et transactionnelle (BEGIN ... COMMIT).
-- Corrige notamment :
--   - 12 départements en mojibake UTF-8/Latin-1 (ThiÃ¨s -> Thiès, KÃ©dougou -> Kédougou, etc.)
--   - 6 communes corrompues (TAÃ<0x8F>F -> TAÏF, PATTE Dâ€™OIE -> PATTE D'OIE,
--     COM. Mâ€™BACKE -> COM. M'BACKE, TAÃ<0x8F>BA NIASSENE -> TAÏBA NIASSENE,
--     THIAMENE PASSE\r\n08220404 -> THIAMENE PASSE, THIARNY\r\n08220103 -> THIARNY)
--   - Les activités déjà enregistrées ayant hérité de ces libellés + backfill
--     de hunting_activities.region via regions.geom quand region est vide.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.fix_geo_mojibake(input_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  s text := input_text;
BEGIN
  IF s IS NULL THEN
    RETURN NULL;
  END IF;

  -- 1) Supprimer les retours à la ligne suivis d'un code numérique/alphanumérique collé (ex: THIAMENE PASSE\r\n08220404)
  s := regexp_replace(s, E'[\\r\\n]+[0-9A-Za-z_-]*\\s*$', '', 'g');
  s := regexp_replace(s, E'[\\r\\n]+', ' ', 'g');

  -- 2) Apostrophes et guillemets typographiques mal décodés (UTF-8 -> Windows-1252)
  s := replace(s, 'â€™', '''');
  s := replace(s, 'â€˜', '''');
  s := replace(s, 'â€œ', '"');
  s := replace(s, 'â€' || chr(157), '"');
  s := replace(s, 'â€“', '-');
  s := replace(s, 'â€”', '-');

  -- 3) Lettres accentuées majuscules mal décodées (inclut U+008F pour Ï dans TAÏF / TAÏBA)
  s := replace(s, 'Ã' || chr(128), 'À');
  s := replace(s, 'Ã' || chr(130), 'Â');
  s := replace(s, 'Ã' || chr(135), 'Ç');
  s := replace(s, 'Ã' || chr(136), 'È');
  s := replace(s, 'Ã' || chr(137), 'É');
  s := replace(s, 'Ã' || chr(138), 'Ê');
  s := replace(s, 'Ã' || chr(139), 'Ë');
  s := replace(s, 'Ã' || chr(142), 'Î');
  s := replace(s, 'Ã' || chr(143), 'Ï');
  s := replace(s, 'Ã' || chr(148), 'Ô');
  s := replace(s, 'Ã' || chr(153), 'Ù');
  s := replace(s, 'Ã' || chr(155), 'Û');
  s := replace(s, 'Ã‰', 'É');
  s := replace(s, 'Ãˆ', 'È');
  s := replace(s, 'ÃŠ', 'Ê');
  s := replace(s, 'Ã€', 'À');
  s := replace(s, 'Ã‡', 'Ç');

  -- 4) Lettres accentuées minuscules mal décodées
  s := replace(s, 'Ã©', 'é');
  s := replace(s, 'Ã¨', 'è');
  s := replace(s, 'Ãª', 'ê');
  s := replace(s, 'Ã«', 'ë');
  s := replace(s, 'Ã ', 'à');
  s := replace(s, 'Ã' || chr(160), 'à');
  s := replace(s, 'Ã¢', 'â');
  s := replace(s, 'Ã¤', 'ä');
  s := replace(s, 'Ã®', 'î');
  s := replace(s, 'Ã¯', 'ï');
  s := replace(s, 'Ã´', 'ô');
  s := replace(s, 'Ã¶', 'ö');
  s := replace(s, 'Ã¹', 'ù');
  s := replace(s, 'Ã»', 'û');
  s := replace(s, 'Ã¼', 'ü');
  s := replace(s, 'Ã§', 'ç');

  RETURN btrim(s);
END;
$$;

-- Correction préventive + effective sur les 5 référentiels géographiques
UPDATE public.regions
SET nom = pg_temp.fix_geo_mojibake(nom)
WHERE nom IS DISTINCT FROM pg_temp.fix_geo_mojibake(nom);

UPDATE public.departements
SET nom = pg_temp.fix_geo_mojibake(nom)
WHERE nom IS DISTINCT FROM pg_temp.fix_geo_mojibake(nom);

UPDATE public.arrondissements
SET nom = pg_temp.fix_geo_mojibake(nom)
WHERE nom IS DISTINCT FROM pg_temp.fix_geo_mojibake(nom);

UPDATE public.communes
SET nom = pg_temp.fix_geo_mojibake(nom)
WHERE nom IS DISTINCT FROM pg_temp.fix_geo_mojibake(nom);

UPDATE public.localites
SET
  nom = pg_temp.fix_geo_mojibake(nom),
  region = pg_temp.fix_geo_mojibake(region),
  departement = pg_temp.fix_geo_mojibake(departement),
  arrondissement = pg_temp.fix_geo_mojibake(arrondissement),
  commune = pg_temp.fix_geo_mojibake(commune)
WHERE
  nom IS DISTINCT FROM pg_temp.fix_geo_mojibake(nom)
  OR region IS DISTINCT FROM pg_temp.fix_geo_mojibake(region)
  OR departement IS DISTINCT FROM pg_temp.fix_geo_mojibake(departement)
  OR arrondissement IS DISTINCT FROM pg_temp.fix_geo_mojibake(arrondissement)
  OR commune IS DISTINCT FROM pg_temp.fix_geo_mojibake(commune);

-- Correction des activités de chasse déjà enregistrées
UPDATE public.hunting_activities
SET
  region = pg_temp.fix_geo_mojibake(region),
  departement = pg_temp.fix_geo_mojibake(departement),
  arrondissement = pg_temp.fix_geo_mojibake(arrondissement),
  commune = pg_temp.fix_geo_mojibake(commune)
WHERE
  region IS DISTINCT FROM pg_temp.fix_geo_mojibake(region)
  OR departement IS DISTINCT FROM pg_temp.fix_geo_mojibake(departement)
  OR arrondissement IS DISTINCT FROM pg_temp.fix_geo_mojibake(arrondissement)
  OR commune IS DISTINCT FROM pg_temp.fix_geo_mojibake(commune);

-- Backfill de hunting_activities.region via regions.geom pour les lignes ayant lat/lon mais region vide
UPDATE public.hunting_activities ha
SET region = sub.region_nom
FROM (
  SELECT ha2.id, r.nom AS region_nom
  FROM public.hunting_activities ha2
  JOIN public.regions r
    ON r.geom IS NOT NULL
   AND ST_Contains(r.geom, ST_Transform(ST_SetSRID(ST_MakePoint(ha2.lon::double precision, ha2.lat::double precision), 4326), ST_SRID(r.geom)))
  WHERE (ha2.region IS NULL OR btrim(ha2.region) = '')
    AND ha2.lat IS NOT NULL
    AND ha2.lon IS NOT NULL
) sub
WHERE ha.id = sub.id;

COMMIT;
