-- Correctif trigger check_rang_unique() :
-- En production, affectations.niveau_hierarchique est de type ENUM niveau_hierarchique,
-- alors que existing_niveau était déclaré TEXT sans cast explicite (operator does not exist: text <> niveau_hierarchique).

CREATE OR REPLACE FUNCTION public.check_rang_unique()
RETURNS TRIGGER AS $$
DECLARE
  existing_niveau TEXT;
BEGIN
  SELECT niveau_hierarchique::text INTO existing_niveau
  FROM affectations
  WHERE agent_id = NEW.agent_id
    AND (NEW.id IS NULL OR id != NEW.id)
  LIMIT 1;

  IF existing_niveau IS NOT NULL AND existing_niveau != NEW.niveau_hierarchique::text THEN
    RAISE EXCEPTION 'Règle de Rang Unique violée: L''agent % a déjà le niveau %, impossible d''attribuer le niveau %',
      NEW.agent_id, existing_niveau, NEW.niveau_hierarchique::text;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
