-- Création de la table localites
CREATE TABLE IF NOT EXISTS localites (
    id SERIAL PRIMARY KEY,
    nom VARCHAR(255) NOT NULL,
    region VARCHAR(100),
    departement VARCHAR(100),
    commune VARCHAR(100),
    arrondissement VARCHAR(100),
    latitude NUMERIC(9, 6),
    longitude NUMERIC(9, 6),
    geom geometry(Geometry, 4326),
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Index spatial GIST sur la colonne geom
CREATE INDEX IF NOT EXISTS idx_localites_geom ON localites USING GIST(geom);

-- Contrainte d'unicité désactivée pour permettre l'importation de localités proches / homonymes conformes à QGIS
-- ALTER TABLE localites ADD CONSTRAINT unique_localite_nom_commune_arrondissement UNIQUE (nom, commune, arrondissement);

-- Fonction trigger pour la synchronisation spatiale et l'enrichissement administratif automatique
CREATE OR REPLACE FUNCTION populate_localite_spatial_fields()
RETURNS TRIGGER AS $$
DECLARE
    point_utm GEOMETRY;
    arr_id INT;
    arr_nom VARCHAR;
    dept_id INT;
    dept_nom VARCHAR;
    reg_nom VARCHAR;
    com_nom VARCHAR;
BEGIN
    -- 1. Synchronisation lat/lon <-> geom (WGS 84 / SRID 4326)
    IF NEW.geom IS NOT NULL THEN
        -- Si geom est fourni, on met à jour les coordonnées lat/lon à partir du centroïde
        NEW.longitude := ST_X(ST_Centroid(NEW.geom))::numeric(9,6);
        NEW.latitude := ST_Y(ST_Centroid(NEW.geom))::numeric(9,6);
    ELSIF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
        -- Si lat/lon sont fournis, on génère le point géométrique correspondant en 4326
        NEW.geom := ST_SetSRID(ST_MakePoint(NEW.longitude::double precision, NEW.latitude::double precision), 4326);
    END IF;

    -- 2. Déduction automatique des niveaux administratifs si la géométrie est définie
    IF NEW.geom IS NOT NULL THEN
        -- Transformation de la géométrie vers UTM Zone 28N (32628) pour croiser avec les tables administratives
        point_utm := ST_Transform(NEW.geom, 32628);

        -- Recherche de l'arrondissement contenant la géométrie
        SELECT id, nom, departement_id INTO arr_id, arr_nom, dept_id
        FROM public.arrondissements
        WHERE geom IS NOT NULL AND ST_Contains(geom, point_utm)
        LIMIT 1;

        -- Fallback si aucun arrondissement trouvé directement (zone tampon de 5000m)
        IF arr_id IS NULL THEN
            SELECT id, nom, departement_id INTO arr_id, arr_nom, dept_id
            FROM public.arrondissements
            WHERE geom IS NOT NULL AND ST_DWithin(geom, point_utm, 5000)
            ORDER BY ST_Distance(geom, point_utm) ASC
            LIMIT 1;
        END IF;

        IF arr_nom IS NOT NULL THEN
            NEW.arrondissement := arr_nom;
        END IF;

        -- Recherche du département et de la région associés
        IF dept_id IS NOT NULL THEN
            SELECT d.nom, r.nom INTO dept_nom, reg_nom
            FROM public.departements d
            LEFT JOIN public.regions r ON r.id = d.region_id
            WHERE d.id = dept_id
            LIMIT 1;
        ELSE
            -- Recherche spatiale directe sur les départements si non trouvé via arrondissement
            SELECT d.id, d.nom, r.nom INTO dept_id, dept_nom, reg_nom
            FROM public.departements d
            LEFT JOIN public.regions r ON r.id = d.region_id
            WHERE d.geom IS NOT NULL AND ST_Contains(d.geom, point_utm)
            LIMIT 1;
        END IF;

        IF dept_nom IS NOT NULL THEN
            NEW.departement := dept_nom;
        END IF;
        IF reg_nom IS NOT NULL THEN
            NEW.region := reg_nom;
        END IF;

        -- Recherche de la commune la plus proche
        IF dept_id IS NOT NULL THEN
            -- Priorité aux communes du même département
            SELECT nom INTO com_nom
            FROM public.communes
            WHERE geom IS NOT NULL AND departement_id = dept_id
            ORDER BY ST_Distance(geom, point_utm) ASC
            LIMIT 1;
        END IF;

        -- Fallback si aucune commune trouvée dans le même département
        IF com_nom IS NULL THEN
            SELECT nom INTO com_nom
            FROM public.communes
            WHERE geom IS NOT NULL
            ORDER BY ST_Distance(geom, point_utm) ASC
            LIMIT 1;
        END IF;

        IF com_nom IS NOT NULL THEN
            NEW.commune := com_nom;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Création du trigger BEFORE INSERT OR UPDATE
DROP TRIGGER IF EXISTS trg_localites_spatial_enrich ON localites;
CREATE TRIGGER trg_localites_spatial_enrich
BEFORE INSERT OR UPDATE ON localites
FOR EACH ROW
EXECUTE FUNCTION populate_localite_spatial_fields();
