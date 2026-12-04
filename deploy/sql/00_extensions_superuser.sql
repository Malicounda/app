-- ============================================================================
-- SCODI Lot 6D4 — Étape 1B : Extensions PostgreSQL & droits (superuser)
-- À exécuter EN TANT QUE superutilisateur PostgreSQL, CONNECTÉ À LA BASE CIBLE
-- (ex: sudo -u postgres psql -d scodi_prod -v ON_ERROR_STOP=1 -f ...)
--
-- Prérequis impératif (Étape 1A, exécutée au préalable sur la base 'postgres') :
--   1) Créer le rôle applicatif non-superuser avec un mot de passe fort :
--      CREATE ROLE scodi_app LOGIN PASSWORD '<MOT_DE_PASSE_FORT>'
--        NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
--   2) Créer la base cible vierge appartenant à scodi_app :
--      CREATE DATABASE scodi_prod OWNER scodi_app ENCODING 'UTF8' TEMPLATE template0;
--   3) Se connecter à la base cible (\c scodi_prod) avant d'exécuter ce script.
--
-- Ne jamais accorder le rôle SUPERUSER à scodi_app.
-- ============================================================================

-- Garde-fou : refuser l'installation des extensions dans une base système
DO $$
BEGIN
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'Exécution refusée sur la base système "%". Créez d''abord le rôle scodi_app et la base cible sur postgres, puis connectez-vous à la base cible (ex: \\c scodi_prod).', current_database();
  END IF;
END
$$;

-- Vérifier que le rôle non-superuser scodi_app existe (ou le créer de secours avec mot de passe à changer)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scodi_app') THEN
    CREATE ROLE scodi_app LOGIN PASSWORD 'CHANGE_ME_BEFORE_RUN' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    RAISE WARNING 'Le rôle scodi_app a été créé avec un mot de passe temporaire. Changez-le immédiatement via ALTER ROLE scodi_app WITH PASSWORD ...';
  END IF;
END
$$;

-- 1. Activer les extensions requises sur la base cible
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- 2. Accorder à scodi_app la propriété et les droits sur le schéma public
ALTER SCHEMA public OWNER TO scodi_app;
GRANT USAGE, CREATE ON SCHEMA public TO scodi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO scodi_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO scodi_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO scodi_app;

-- 3. Privilèges par défaut explicites par rôle créateur (FOR ROLE) :
--    couvrir aussi bien les objets créés par postgres que ceux créés par scodi_app.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO scodi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO scodi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO scodi_app;

ALTER DEFAULT PRIVILEGES FOR ROLE scodi_app IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO scodi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE scodi_app IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO scodi_app;
ALTER DEFAULT PRIVILEGES FOR ROLE scodi_app IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO scodi_app;

-- Contrôle immédiat des extensions installées et des attributs de scodi_app
SELECT current_database() AS target_db, extname, extversion
FROM pg_extension
WHERE extname IN ('postgis', 'unaccent');

SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolinherit
FROM pg_roles
WHERE rolname = 'scodi_app';
