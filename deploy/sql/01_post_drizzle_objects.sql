-- ============================================================================
-- SCODI Lot 6D4 — Étape 3 : Objets SQL complémentaires hors Drizzle
-- Exclut explicitement les migrations SQLite (0027, 0028, 0047)
-- et les seeds à mot de passe connu (0053, 0054).
-- Interdiction des DROP TABLE génériques : toute conversion d'une éventuelle
-- table-stub en vue vérifie d'abord relkind = 'r', zéro dépendance, zéro donnée.
-- ============================================================================

BEGIN;

-- ============================================================================
-- SECTION A : TABLES RUNTIME (créées dynamiquement par le backend si absentes)
-- ============================================================================

CREATE TABLE IF NOT EXISTS session (
  sid varchar NOT NULL COLLATE "default",
  sess json NOT NULL,
  expire timestamp(6) NOT NULL,
  CONSTRAINT session_pkey PRIMARY KEY (sid)
);

CREATE TABLE IF NOT EXISTS receipt_registry (
  receipt_number text PRIMARY KEY,
  source text NOT NULL CHECK (source IN ('permit', 'tax', 'infraction')),
  source_id integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hunter_dossier_verifications (
  hunter_id INTEGER PRIMARY KEY,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  invalidated_docs JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason TEXT,
  reviewed_by INTEGER,
  reviewed_at TIMESTAMP,
  campaign_year VARCHAR(32),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hunter_autovalidation_rules (
  id SERIAL PRIMARY KEY,
  scope_type VARCHAR(24) NOT NULL,
  mode VARCHAR(24),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  region VARCHAR(120),
  departement VARCHAR(120),
  commune VARCHAR(120),
  user_id INTEGER,
  created_by INTEGER,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- SECTION B : GESTION SÉCURISÉE DES VUES ET TABLES-STUBS (0045, 0050, 0002)
-- 1) Vues actives conservées : agents_regionaux, agents_secteurs, users_agents_labels
-- 2) Vues legacy obsolètes (0002, référençant l'ancienne colonne users.zone) :
--    regional_agents_view, sector_agents_view, all_agents_view.
--    Décision : ne JAMAIS recréer ces 3 vues obsolètes. Lors de la préparation
--    DDL Drizzle via `drizzle-kit generate --out <dossier_temporaire>`
--    (drizzle-kit@0.24.2), les 3 objets PostGIS (spatial_ref_sys,
--    geography_columns, geometry_columns), les 3 vues actives, les 3 vues
--    legacy et les 2 index GIN cassés (idx_code_items_article,
--    idx_code_items_nature) doivent être filtrés avant exécution ; si des
--    tables-stubs vides sans dépendance ont tout de même été créées, elles sont
--    supprimées/converties après contrôle complet relkind / 0 ligne / pg_depend.
-- ============================================================================

DO $$
DECLARE
  v_name text;
  v_oid oid;
  v_relkind "char";
  v_rows bigint;
  v_fk_deps integer;
  v_pg_deps integer;
  v_dep_list text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'agents_regionaux',
    'agents_secteurs',
    'users_agents_labels',
    'regional_agents_view',
    'sector_agents_view',
    'all_agents_view'
  ] LOOP
    SELECT c.oid, c.relkind INTO v_oid, v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_name;

    IF v_relkind = 'r' THEN
      -- 1. Vérifier l'absence de données utiles
      EXECUTE format('SELECT count(*) FROM public.%I', v_name) INTO v_rows;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'Conversion/suppression refusée : la table public.% contient % ligne(s).', v_name, v_rows;
      END IF;

      -- 2. Vérifier les contraintes FK entrantes (autres tables pointant sur v_oid)
      SELECT count(*) INTO v_fk_deps
      FROM pg_constraint con
      WHERE con.confrelid = v_oid
        AND con.conrelid <> v_oid;

      IF v_fk_deps > 0 THEN
        RAISE EXCEPTION 'Conversion/suppression refusée : % contrainte(s) FK entrante(s) référencent public.%.', v_fk_deps, v_name;
      END IF;

      -- 3. Vérifier l'ensemble des dépendances PostgreSQL dans pg_depend
      --    (vues, règles, triggers externes, fonctions, index ou objets tiers),
      --    en excluant uniquement les types internes auto-générés de la table (pg_type/deptype='i')
      --    et les contraintes/index appartenant exclusivement à cette même table.
      SELECT count(*), string_agg(pg_describe_object(d.classid, d.objid, d.objsubid), '; ')
      INTO v_pg_deps, v_dep_list
      FROM pg_depend d
      WHERE d.refobjid = v_oid
        AND d.deptype IN ('n', 'a', 'i', 'e')
        AND NOT (d.deptype = 'i' AND d.classid = 'pg_type'::regclass)
        AND NOT (
          d.classid = 'pg_class'::regclass
          AND EXISTS (
            SELECT 1 FROM pg_class c2
            WHERE c2.oid = d.objid
              AND (
                c2.reltoastrelid = v_oid
                OR c2.oid = (SELECT reltoastrelid FROM pg_class WHERE oid = v_oid)
              )
          )
        )
        AND NOT (
          d.classid = 'pg_index'::regclass
          AND EXISTS (SELECT 1 FROM pg_index idx WHERE idx.indexrelid = d.objid AND idx.indrelid = v_oid)
        )
        AND NOT (
          d.classid = 'pg_constraint'::regclass
          AND EXISTS (SELECT 1 FROM pg_constraint con2 WHERE con2.oid = d.objid AND con2.conrelid = v_oid)
        );

      IF COALESCE(v_pg_deps, 0) > 0 THEN
        RAISE EXCEPTION 'Conversion/suppression refusée : % dépendance(s) pg_depend détectée(s) sur public.% (%).',
          v_pg_deps, v_name, COALESCE(v_dep_list, 'inconnues');
      END IF;

      EXECUTE format('DROP TABLE public.%I', v_name);
    END IF;
  END LOOP;
END
$$;

CREATE OR REPLACE VIEW public.agents_regionaux AS
SELECT
  u.id AS user_id,
  u.region AS region,
  COALESCE(u.is_active, true) AS is_active,
  u.created_at AS created_at,
  u.updated_at AS updated_at
FROM public.users u
WHERE u.role = 'agent'
  AND u.region IS NOT NULL;

CREATE OR REPLACE VIEW public.agents_secteurs AS
SELECT
  u.id AS user_id,
  u.region AS region,
  u.departement AS secteur,
  COALESCE(u.is_active, true) AS is_active,
  u.created_at AS created_at,
  u.updated_at AS updated_at
FROM public.users u
WHERE u.role = 'sub-agent'
  AND u.region IS NOT NULL
  AND u.departement IS NOT NULL;

CREATE OR REPLACE VIEW public.users_agents_labels AS
SELECT
  u.id,
  u.username,
  u.email,
  u.first_name,
  u.last_name,
  u.phone,
  u.matricule,
  u.service_location,
  u.region,
  u.departement,
  u.role,
  CASE
    WHEN u.role = 'agent' THEN 'AGENT_REGIONAL'
    WHEN u.role = 'sub-agent' THEN 'AGENT_SECTEUR'
    ELSE upper(u.role::text)
  END AS role_metier_code,
  CASE
    WHEN u.role = 'agent' THEN 'Agent régional'
    WHEN u.role = 'sub-agent' THEN 'Agent secteur'
    WHEN u.role = 'admin' THEN 'Administrateur'
    WHEN u.role = 'hunter' THEN 'Chasseur'
    WHEN u.role = 'hunting-guide' THEN 'Guide de chasse'
    ELSE u.role::text
  END AS role_metier_label,
  u.is_active,
  u.active,
  u.is_suspended,
  u.created_at,
  u.last_login,
  u.updated_at,
  u.hunter_id,
  u.agent_lat,
  u.agent_lon
FROM public.users u;

-- ============================================================================
-- SECTION C : FONCTIONS PL/pgSQL MÉTIER (0001 à 0065)
-- ============================================================================

CREATE OR REPLACE FUNCTION check_guide_role()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM users WHERE id = NEW.user_id AND role = 'hunting-guide'
    ) THEN
      RAISE EXCEPTION 'L''utilisateur associé doit avoir le rôle "hunting-guide"';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_user_to_guide()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    UPDATE users SET role = 'hunting-guide'
    WHERE id = NEW.user_id AND role != 'hunting-guide';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION raise_receipt_conflict(existing_source text, existing_id integer)
RETURNS void AS $$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = 'unique_violation',
    MESSAGE = format('N° de quittance déjà utilisé (%s id=%s).', existing_source, existing_id);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_permits_receipt_registry_upsert()
RETURNS trigger AS $$
DECLARE
  _src text := 'permit';
  _existing record;
BEGIN
  IF NEW.receipt_number IS NULL THEN RETURN NEW; END IF;
  INSERT INTO receipt_registry(receipt_number, source, source_id)
  VALUES (NEW.receipt_number, _src, NEW.id)
  ON CONFLICT (receipt_number) DO NOTHING;
  SELECT source, source_id INTO _existing FROM receipt_registry WHERE receipt_number = NEW.receipt_number;
  IF _existing.source <> _src OR _existing.source_id <> NEW.id THEN
    PERFORM raise_receipt_conflict(_existing.source, _existing.source_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_permits_receipt_registry_delete()
RETURNS trigger AS $$
BEGIN
  IF OLD.receipt_number IS NOT NULL THEN
    DELETE FROM receipt_registry WHERE receipt_number = OLD.receipt_number AND source = 'permit' AND source_id = OLD.id;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_taxes_receipt_registry_upsert()
RETURNS trigger AS $$
DECLARE
  _src text := 'tax';
  _existing record;
BEGIN
  IF NEW.receipt_number IS NULL THEN RETURN NEW; END IF;
  INSERT INTO receipt_registry(receipt_number, source, source_id)
  VALUES (NEW.receipt_number, _src, NEW.id)
  ON CONFLICT (receipt_number) DO NOTHING;
  SELECT source, source_id INTO _existing FROM receipt_registry WHERE receipt_number = NEW.receipt_number;
  IF _existing.source <> _src OR _existing.source_id <> NEW.id THEN
    PERFORM raise_receipt_conflict(_existing.source, _existing.source_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_taxes_receipt_registry_delete()
RETURNS trigger AS $$
BEGIN
  IF OLD.receipt_number IS NOT NULL THEN
    DELETE FROM receipt_registry WHERE receipt_number = OLD.receipt_number AND source = 'tax' AND source_id = OLD.id;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_infractions_receipt_registry_upsert()
RETURNS trigger AS $$
DECLARE
  _src text := 'infraction';
  _existing record;
BEGIN
  IF NEW.numero_quittance IS NULL THEN RETURN NEW; END IF;
  INSERT INTO receipt_registry(receipt_number, source, source_id)
  VALUES (NEW.numero_quittance, _src, NEW.id)
  ON CONFLICT (receipt_number) DO NOTHING;
  SELECT source, source_id INTO _existing FROM receipt_registry WHERE receipt_number = NEW.numero_quittance;
  IF _existing.source <> _src OR _existing.source_id <> NEW.id THEN
    PERFORM raise_receipt_conflict(_existing.source, _existing.source_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_infractions_receipt_registry_delete()
RETURNS trigger AS $$
BEGIN
  IF OLD.numero_quittance IS NOT NULL THEN
    DELETE FROM receipt_registry WHERE receipt_number = OLD.numero_quittance AND source = 'infraction' AND source_id = OLD.id;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION protected_zones_update_metrics()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.geom IS NULL THEN
    NEW.surface_ha := NULL;
    NEW.perimetre_m := NULL;
  ELSE
    NEW.surface_ha := ST_Area(ST_Force2D(NEW.geom)) / 10000.0;
    NEW.perimetre_m := ST_Perimeter(ST_Force2D(NEW.geom));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_tax_permit_change()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.permit_id IS DISTINCT FROM OLD.permit_id THEN
    RAISE EXCEPTION 'Modification de permit_id interdite pour une taxe existante';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION mark_tax_permit_deleted_at()
RETURNS trigger AS $$
BEGIN
  UPDATE taxes SET permit_deleted_at = NOW() WHERE permit_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION deactivate_associations_for_hunter(h_id integer)
RETURNS void AS $$
BEGIN
  UPDATE guide_hunter_associations
  SET is_active = false, dissociated_at = NOW()
  WHERE hunter_id = h_id AND is_active = true;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_permit_status_suspended()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = 'suspended' AND COALESCE(OLD.status, '') <> 'suspended' THEN
    PERFORM deactivate_associations_for_hunter(NEW.hunter_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_permit_deleted_dissociate()
RETURNS trigger AS $$
BEGIN
  PERFORM deactivate_associations_for_hunter(OLD.hunter_id);
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.sync_agents_registry()
RETURNS trigger AS $$
DECLARE
  v_matricule text;
BEGIN
  IF to_regclass('public.agents') IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.agents WHERE user_id = OLD.id;
    RETURN OLD;
  END IF;
  v_matricule := nullif(trim(coalesce(NEW.matricule, '')), '');
  IF v_matricule IS NULL THEN
    DELETE FROM public.agents WHERE user_id = NEW.id;
    RETURN NEW;
  END IF;
  INSERT INTO public.agents (user_id, matricule_sol, nom, prenom, contact)
  VALUES (
    NEW.id,
    upper(v_matricule),
    nullif(trim(coalesce(NEW.last_name, '')), ''),
    nullif(trim(coalesce(NEW.first_name, '')), ''),
    jsonb_build_object(
      'telephone', nullif(trim(coalesce(NEW.phone, '')), ''),
      'email', nullif(trim(coalesce(NEW.email, '')), '')
    )
  )
  ON CONFLICT (user_id) DO UPDATE
    SET matricule_sol = EXCLUDED.matricule_sol,
        nom = EXCLUDED.nom,
        prenom = EXCLUDED.prenom,
        contact = EXCLUDED.contact;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION check_rang_unique()
RETURNS TRIGGER AS $$
DECLARE
  existing_niveau TEXT;
BEGIN
  SELECT niveau_hierarchique INTO existing_niveau
  FROM affectations
  WHERE agent_id = NEW.agent_id AND id != NEW.id
  LIMIT 1;
  IF existing_niveau IS NOT NULL AND existing_niveau != NEW.niveau_hierarchique THEN
    RAISE EXCEPTION 'Règle de Rang Unique violée: L''agent % a déjà le niveau %, impossible d''attribuer le niveau %',
      NEW.agent_id, existing_niveau, NEW.niveau_hierarchique;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_affectations_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_roles_metier_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION nombre_en_lettres(nombre DECIMAL)
RETURNS TEXT AS $$
DECLARE
  unite TEXT[] := ARRAY[
    'zéro','un','deux','trois','quatre','cinq','six','sept','huit','neuf',
    'dix','onze','douze','treize','quatorze','quinze','seize','dix-sept','dix-huit','dix-neuf'
  ];
  dizaine TEXT[] := ARRAY[
    '','dix','vingt','trente','quarante','cinquante','soixante','soixante-dix','quatre-vingt','quatre-vingt-dix'
  ];
  entier INT;
  partie_entier INT;
  partie_decimal INT;
  resultat TEXT := '';
BEGIN
  entier := FLOOR(nombre);
  partie_entier := entier;
  partie_decimal := (nombre - partie_entier) * 100;
  IF partie_entier < 20 THEN
    resultat := unite[partie_entier + 1];
  ELSIF partie_entier < 100 THEN
    resultat := dizaine[partie_entier / 10] || '-' || unite[(partie_entier % 10) + 1];
  ELSE
    resultat := partie_entier::TEXT;
  END IF;
  IF partie_decimal > 0 THEN
    resultat := resultat || ' francs et ' || partie_decimal::TEXT || ' centimes';
  ELSE
    resultat := resultat || ' francs CFA';
  END IF;
  RETURN INITCAP(resultat);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION maj_montant_lettre()
RETURNS TRIGGER AS $$
BEGIN
  NEW.montant_lettre := nombre_en_lettres(NEW.montant_chiffre);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_delete_protected_users()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = OLD.id) THEN
    RAISE EXCEPTION 'Suppression interdite: cet utilisateur est un Super Admin';
  END IF;
  IF OLD.role = 'admin' THEN
    RAISE EXCEPTION 'Suppression interdite: cet utilisateur est un Admin';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_update_protected_users()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM super_admins sa WHERE sa.user_id = OLD.id) OR OLD.role = 'admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Mise à jour interdite: changement de rôle interdit pour un compte protégé';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Mise à jour interdite: désactivation interdite pour un compte protégé';
    END IF;
    IF NEW.active IS DISTINCT FROM OLD.active THEN
      RAISE EXCEPTION 'Mise à jour interdite: désactivation (active) interdite pour un compte protégé';
    END IF;
    IF NEW.is_suspended IS DISTINCT FROM OLD.is_suspended THEN
      RAISE EXCEPTION 'Mise à jour interdite: suspension interdite pour un compte protégé';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_role_change_for_hunters_and_guides()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.role IN ('hunter', 'hunting-guide') AND NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Mise à jour interdite: changement de rôle interdit pour les chasseurs et guides de chasse';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_arrondissements_geometry_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.geom IS NOT NULL THEN
    NEW.centre_geometrique := ST_Centroid(NEW.geom);
    NEW.centroid_lat := ST_Y(ST_Centroid(NEW.geom));
    NEW.centroid_lon := ST_X(ST_Centroid(NEW.geom));
    NEW.area_sq_km := ST_Area(ST_Transform(NEW.geom, 3857)) / 1000000.0;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_communes_geometry_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.geom IS NOT NULL THEN
    NEW.centre_geometrique := ST_Centroid(NEW.geom);
    NEW.centroid_lat := ST_Y(ST_Centroid(NEW.geom));
    NEW.centroid_lon := ST_X(ST_Centroid(NEW.geom));
    NEW.area_sq_km := ST_Area(ST_Transform(NEW.geom, 3857)) / 1000000.0;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- SECTION D : TRIGGERS MÉTIER
-- ============================================================================

DROP TRIGGER IF EXISTS tr_check_guide_role ON hunting_guides;
CREATE TRIGGER tr_check_guide_role BEFORE INSERT OR UPDATE ON hunting_guides FOR EACH ROW EXECUTE FUNCTION check_guide_role();

DROP TRIGGER IF EXISTS tr_update_user_to_guide ON hunting_guides;
CREATE TRIGGER tr_update_user_to_guide BEFORE INSERT OR UPDATE ON hunting_guides FOR EACH ROW EXECUTE FUNCTION update_user_to_guide();

DROP TRIGGER IF EXISTS permits_receipt_registry_aiu ON permits;
CREATE TRIGGER permits_receipt_registry_aiu AFTER INSERT OR UPDATE OF receipt_number ON permits FOR EACH ROW EXECUTE FUNCTION trg_permits_receipt_registry_upsert();

DROP TRIGGER IF EXISTS permits_receipt_registry_ad ON permits;
CREATE TRIGGER permits_receipt_registry_ad AFTER DELETE ON permits FOR EACH ROW EXECUTE FUNCTION trg_permits_receipt_registry_delete();

DROP TRIGGER IF EXISTS taxes_receipt_registry_aiu ON taxes;
CREATE TRIGGER taxes_receipt_registry_aiu AFTER INSERT OR UPDATE OF receipt_number ON taxes FOR EACH ROW EXECUTE FUNCTION trg_taxes_receipt_registry_upsert();

DROP TRIGGER IF EXISTS taxes_receipt_registry_ad ON taxes;
CREATE TRIGGER taxes_receipt_registry_ad AFTER DELETE ON taxes FOR EACH ROW EXECUTE FUNCTION trg_taxes_receipt_registry_delete();

DROP TRIGGER IF EXISTS infractions_receipt_registry_aiu ON infractions;
CREATE TRIGGER infractions_receipt_registry_aiu AFTER INSERT OR UPDATE OF numero_quittance ON infractions FOR EACH ROW EXECUTE FUNCTION trg_infractions_receipt_registry_upsert();

DROP TRIGGER IF EXISTS infractions_receipt_registry_ad ON infractions;
CREATE TRIGGER infractions_receipt_registry_ad AFTER DELETE ON infractions FOR EACH ROW EXECUTE FUNCTION trg_infractions_receipt_registry_delete();

ALTER TABLE IF EXISTS users ALTER COLUMN updated_at SET DEFAULT NOW();
DROP TRIGGER IF EXISTS trg_users_set_updated_at ON users;
CREATE TRIGGER trg_users_set_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_protected_zones_update_metrics_ins ON protected_zones;
CREATE TRIGGER trg_protected_zones_update_metrics_ins BEFORE INSERT ON protected_zones FOR EACH ROW EXECUTE FUNCTION protected_zones_update_metrics();

DROP TRIGGER IF EXISTS trg_protected_zones_update_metrics_upd ON protected_zones;
CREATE TRIGGER trg_protected_zones_update_metrics_upd BEFORE UPDATE OF geom ON protected_zones FOR EACH ROW EXECUTE FUNCTION protected_zones_update_metrics();

DROP TRIGGER IF EXISTS trg_prevent_tax_permit_change ON taxes;
CREATE TRIGGER trg_prevent_tax_permit_change BEFORE UPDATE ON taxes FOR EACH ROW EXECUTE FUNCTION prevent_tax_permit_change();

DROP TRIGGER IF EXISTS trg_mark_tax_permit_deleted_at ON permits;
CREATE TRIGGER trg_mark_tax_permit_deleted_at AFTER DELETE ON permits FOR EACH ROW EXECUTE FUNCTION mark_tax_permit_deleted_at();

DROP TRIGGER IF EXISTS after_permit_update_status_suspended ON permits;
CREATE TRIGGER after_permit_update_status_suspended AFTER UPDATE ON permits FOR EACH ROW EXECUTE FUNCTION trg_permit_status_suspended();

DROP TRIGGER IF EXISTS after_permit_delete_dissociate ON permits;
CREATE TRIGGER after_permit_delete_dissociate AFTER DELETE ON permits FOR EACH ROW EXECUTE FUNCTION trg_permit_deleted_dissociate();

DROP TRIGGER IF EXISTS trg_sync_agents_registry_aiu ON public.users;
CREATE TRIGGER trg_sync_agents_registry_aiu AFTER INSERT OR UPDATE OF matricule, first_name, last_name, phone, email ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_agents_registry();

DROP TRIGGER IF EXISTS trg_sync_agents_registry_ad ON public.users;
CREATE TRIGGER trg_sync_agents_registry_ad AFTER DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_agents_registry();

DROP TRIGGER IF EXISTS trg_check_rang_unique ON affectations;
CREATE TRIGGER trg_check_rang_unique BEFORE INSERT OR UPDATE OF niveau_hierarchique ON affectations FOR EACH ROW EXECUTE FUNCTION check_rang_unique();

DROP TRIGGER IF EXISTS trg_affectations_updated_at ON affectations;
CREATE TRIGGER trg_affectations_updated_at BEFORE UPDATE ON affectations FOR EACH ROW EXECUTE FUNCTION update_affectations_updated_at();

DROP TRIGGER IF EXISTS trg_roles_metier_updated_at ON roles_metier;
CREATE TRIGGER trg_roles_metier_updated_at BEFORE UPDATE ON roles_metier FOR EACH ROW EXECUTE FUNCTION update_roles_metier_updated_at();

DROP TRIGGER IF EXISTS trig_montant_lettre ON infractions;
CREATE TRIGGER trig_montant_lettre BEFORE INSERT OR UPDATE OF montant_chiffre ON infractions FOR EACH ROW EXECUTE FUNCTION maj_montant_lettre();

DROP TRIGGER IF EXISTS trg_prevent_delete_protected_users ON users;
CREATE TRIGGER trg_prevent_delete_protected_users BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION prevent_delete_protected_users();

DROP TRIGGER IF EXISTS trg_prevent_update_protected_users ON users;
CREATE TRIGGER trg_prevent_update_protected_users BEFORE UPDATE OF role, is_active, active, is_suspended ON users FOR EACH ROW EXECUTE FUNCTION prevent_update_protected_users();

DROP TRIGGER IF EXISTS trg_prevent_role_change_for_hunters_and_guides ON users;
CREATE TRIGGER trg_prevent_role_change_for_hunters_and_guides BEFORE UPDATE OF role ON users FOR EACH ROW EXECUTE FUNCTION prevent_role_change_for_hunters_and_guides();

ALTER TABLE IF EXISTS arrondissements
  ADD COLUMN IF NOT EXISTS geom GEOMETRY(GEOMETRY, 4326),
  ADD COLUMN IF NOT EXISTS centre_geometrique GEOMETRY(POINT, 4326);
DROP TRIGGER IF EXISTS trg_arrondissements_geometry ON arrondissements;
CREATE TRIGGER trg_arrondissements_geometry BEFORE INSERT OR UPDATE OF geom ON arrondissements FOR EACH ROW EXECUTE FUNCTION update_arrondissements_geometry_fields();

ALTER TABLE IF EXISTS communes
  ADD COLUMN IF NOT EXISTS geom GEOMETRY(GEOMETRY, 4326),
  ADD COLUMN IF NOT EXISTS centre_geometrique GEOMETRY(POINT, 4326);
DROP TRIGGER IF EXISTS trg_communes_geometry ON communes;
CREATE TRIGGER trg_communes_geometry BEFORE INSERT OR UPDATE OF geom ON communes FOR EACH ROW EXECUTE FUNCTION update_communes_geometry_fields();

-- ============================================================================
-- SECTION E : INDEX PARTIELS, SPATIAUX GIST ET INDEX DE PERFORMANCE
-- ============================================================================

CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON session (expire);

CREATE UNIQUE INDEX IF NOT EXISTS idx_permits_receipt_number_unique ON permits (receipt_number) WHERE receipt_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_taxes_receipt_number_unique ON taxes (receipt_number) WHERE receipt_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_infractions_numero_quittance_unique ON infractions (numero_quittance) WHERE numero_quittance IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS roles_metier_is_default_true ON roles_metier (is_default) WHERE is_default = true;

-- Unicité métier de roles_metier(code) (alignée sur 0048 & rolesMetier.controller.ts HTTP 409)
DO $$
DECLARE
  v_dup_codes text;
BEGIN
  SELECT string_agg(code, ', ') INTO v_dup_codes
  FROM (
    SELECT code FROM public.roles_metier GROUP BY code HAVING count(*) > 1
  ) dups;

  IF v_dup_codes IS NOT NULL THEN
    RAISE EXCEPTION 'Contrainte unique roles_metier(code) refusée : doublons détectés (%).', v_dup_codes;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS roles_metier_code_unique ON public.roles_metier (code);

CREATE INDEX IF NOT EXISTS idx_arrondissements_geom_gist ON arrondissements USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_arrondissements_centre_geom_gist ON arrondissements USING GIST (centre_geometrique);
CREATE INDEX IF NOT EXISTS idx_communes_geom_gist ON communes USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_communes_centre_geom_gist ON communes USING GIST (centre_geometrique);
CREATE INDEX IF NOT EXISTS idx_infractions_date ON infractions (date_infraction);
CREATE INDEX IF NOT EXISTS idx_code_infractions_code ON code_infractions (code);

COMMIT;
