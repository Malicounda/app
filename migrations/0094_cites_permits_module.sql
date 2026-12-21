-- Migration 0094 : Module e-CITES Sénégal (Permis & Certificats CITES - Résolution Conf. 12.3 Rév. CoP19)
-- 100 % isolé dans des tables dédiées cites_* (zéro impact sur Chasse, Reboisement, Alerte, Infractions).

-- 0a. Ajout idempotent du rôle 'cites-applicant' dans l'enum PostgreSQL user_role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
    ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'cites-applicant';
  END IF;
END $$;

-- 0b. Types dynamiques de demandes / permis CITES (Case 1 + préfixe N° + plafond Case 2)
CREATE TABLE IF NOT EXISTS cites_permit_types (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  en_label TEXT,
  prefix TEXT NOT NULL DEFAULT 'CRT',
  max_months INTEGER NOT NULL DEFAULT 6 CHECK (max_months >= 1 AND max_months <= 60),
  sort_order INTEGER NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO cites_permit_types (code, label, en_label, prefix, max_months, sort_order)
VALUES
  ('EXPORT', 'Exportation', 'Export', 'EXP', 6, 1),
  ('REEXPORT', 'Réexportation', 'Re-export', 'REX', 6, 2),
  ('IMPORT', 'Importation', 'Import', 'IMP', 12, 3),
  ('OTHER', 'Autre / Certificat d''origine', 'Other / Certificate', 'CRT', 6, 4)
ON CONFLICT (code) DO NOTHING;

-- 0c. Codes de but de transaction dynamiques (Case 5a CITES)
CREATE TABLE IF NOT EXISTS cites_purpose_codes (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  en_label TEXT,
  sort_order INTEGER NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO cites_purpose_codes (code, label, en_label, sort_order)
VALUES
  ('T', 'Commercial', 'Commercial', 1),
  ('Z', 'Parcs zoologiques', 'Zoo', 2),
  ('G', 'Jardins botaniques', 'Botanical garden', 3),
  ('Q', 'Cirques et expositions itinérantes', 'Circus or travelling exhibition', 4),
  ('S', 'Buts scientifiques', 'Scientific', 5),
  ('H', 'Trophées de chasse', 'Hunting trophy', 6),
  ('P', 'Objets personnels', 'Personal', 7),
  ('M', 'Recherche biomédicale', 'Medical (including biomedical research)', 8),
  ('E', 'Éducation', 'Educational', 9),
  ('N', 'Réintroduction ou introduction dans le milieu naturel', 'Reintroduction or introduction into the wild', 10),
  ('B', 'Élevage en captivité ou reproduction artificielle', 'Breeding in captivity or artificial propagation', 11)
ON CONFLICT (code) DO NOTHING;

-- 0c2. Profil photo optionnel isolé au module e-CITES (avec validation)
CREATE TABLE IF NOT EXISTS cites_user_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  photo_data TEXT,
  pending_photo_data TEXT,
  photo_status TEXT NOT NULL DEFAULT 'NONE' CHECK (photo_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 0c. Rubriques dynamiques d'alertes CITES (fraude, faux documents, etc.)
CREATE TABLE IF NOT EXISTS cites_alert_categories (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'HIGH' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO cites_alert_categories (code, label, severity, description, sort_order)
VALUES
  ('DOCUMENT_FALSIFIE', 'Document falsifié / faux permis', 'CRITICAL', 'Permis papier ou numérique suspecté de contrefaçon ou d''altération.', 1),
  ('PRODUIT_FRAUDULEUX', 'Produit / spécimen frauduleux', 'CRITICAL', 'Espèce non déclarée, substituée ou dissimulée lors du contrôle.', 2),
  ('QR_INVALIDE', 'Anomalie contrôle QR / scellé', 'HIGH', 'QR Code illisible, révoqué, déjà imputé ou sceau SHA-256 invalide.', 3),
  ('QUOTA_DEPASSEMENT', 'Suspicion dépassement de quota', 'HIGH', 'Quantité présentée supérieure au quota ou à la Case 11 autorisée.', 4),
  ('ORIGINE_DOUTEUSE', 'Origine légale douteuse', 'HIGH', 'Pièces justificatives ou permis d''origine incohérents ou absents.', 5),
  ('AUTRE', 'Autre alerte CITES', 'MEDIUM', 'Autre signalement relatif au contrôle CITES.', 6)
ON CONFLICT (code) DO NOTHING;

-- 0d. Alertes opérationnelles CITES (fraudes, documents falsifiés, anomalies frontalières)
CREATE TABLE IF NOT EXISTS cites_alerts (
  id SERIAL PRIMARY KEY,
  category_code TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'HIGH' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  permit_id INTEGER REFERENCES cites_permits(id) ON DELETE SET NULL,
  permit_reference TEXT,
  border_post_id INTEGER REFERENCES cites_border_posts(id) ON DELETE SET NULL,
  border_post_name TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'INVESTIGATING', 'RESOLVED')),
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  resolution_note TEXT,
  resolved_by_name TEXT,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_alerts_status ON cites_alerts(status, created_at DESC);

-- 0. Paramètres dynamiques de l'Organe de gestion CITES Sénégal (Case 6 + API Species+)
CREATE TABLE IF NOT EXISTS cites_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  republic_name TEXT NOT NULL DEFAULT 'RÉPUBLIQUE DU SÉNÉGAL',
  ministry_name TEXT NOT NULL DEFAULT 'Ministère de l''Environnement et de la Transition Écologique',
  authority_name TEXT NOT NULL DEFAULT 'Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)',
  short_authority_name TEXT NOT NULL DEFAULT 'DEFCCS - Organe de Gestion CITES Sénégal',
  address TEXT NOT NULL DEFAULT 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal',
  phone TEXT NOT NULL DEFAULT '+221 33 831 01 01',
  website TEXT NOT NULL DEFAULT 'https://syscodi.org',
  country_code TEXT NOT NULL DEFAULT 'SN',
  default_issue_place TEXT NOT NULL DEFAULT 'Dakar',
  species_plus_api_token TEXT,
  updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO cites_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 1. Catalogue des espèces CITES (Faune & Flore - compatible API Species+)
CREATE TABLE IF NOT EXISTS cites_species (
  id SERIAL PRIMARY KEY,
  scientific_name TEXT NOT NULL UNIQUE,
  common_name_fr TEXT NOT NULL,
  common_name_en TEXT,
  kingdom TEXT NOT NULL DEFAULT 'FAUNA' CHECK (kingdom IN ('FAUNA', 'FLORA')),
  taxonomic_group TEXT,
  appendix TEXT NOT NULL CHECK (appendix IN ('I', 'II', 'III')),
  senegal_quota_annual INTEGER,
  species_plus_id TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_species_appendix ON cites_species(appendix);
CREATE INDEX IF NOT EXISTS idx_cites_species_kingdom ON cites_species(kingdom);

-- 2. Postes frontaliers de contrôle et d'imputation (Case 14 - AIBD + administrables)
CREATE TABLE IF NOT EXISTS cites_border_posts (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  post_type TEXT NOT NULL DEFAULT 'AEROPORT' CHECK (post_type IN ('AEROPORT', 'PORT', 'TERRESTRE')),
  region TEXT,
  address TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 3. Signataires habilités DEFCCS (spécimens de signatures et cachets notifiés au Secrétariat CITES)
CREATE TABLE IF NOT EXISTS cites_signatories (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  title TEXT NOT NULL,
  authority_name TEXT NOT NULL DEFAULT 'Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)',
  signature_image_data TEXT,
  stamp_image_data TEXT,
  cites_notification_ref TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 3b. Types dynamiques de demandeurs (liste déroulante configurable à l'inscription)
CREATE TABLE IF NOT EXISTS cites_applicant_types (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  requires_organization BOOLEAN NOT NULL DEFAULT false,
  organization_field_mode TEXT NOT NULL DEFAULT 'DISABLED' CHECK (organization_field_mode IN ('DISABLED', 'OPTIONAL', 'REQUIRED')),
  organization_label TEXT,
  extra_field_mode TEXT NOT NULL DEFAULT 'NONE' CHECK (extra_field_mode IN ('NONE', 'OPTIONAL', 'REQUIRED')),
  extra_field_label TEXT,
  sort_order INTEGER NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO cites_applicant_types (code, label, requires_organization, organization_field_mode, sort_order)
VALUES
  ('PARTICULIER', 'Individuel / Particulier', false, 'DISABLED', 1),
  ('AUCUN', 'Aucun (sans organisation)', false, 'DISABLED', 2),
  ('SOCIETE', 'Organisation / Société', true, 'REQUIRED', 3),
  ('ZOO_ELEVAGE', 'Parc zoologique / Élevage', true, 'REQUIRED', 4),
  ('INSTITUTION_SCIENTIFIQUE', 'Institution scientifique', true, 'REQUIRED', 5),
  ('CHASSEUR_TROPHEE', 'Chasseur (exportation trophée)', false, 'DISABLED', 6)
ON CONFLICT (code) DO NOTHING;

-- 3c. Profils métiers des demandeurs e-CITES (reliés à la table unique users pour auth Web & future APK e-CITES)
CREATE TABLE IF NOT EXISTS cites_applicants (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  applicant_type TEXT NOT NULL DEFAULT 'PARTICULIER',
  organization_name TEXT,
  ninea_or_rc TEXT,
  id_document_type TEXT,
  id_document_number TEXT,
  address TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'Sénégal',
  phone TEXT,
  email TEXT,
  linked_hunter_id INTEGER REFERENCES hunters(id) ON DELETE SET NULL,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_applicants_user ON cites_applicants(user_id);

-- 3c. Fonctions internes CITES des agents DEFCCS (séparation des tâches auditable + rattachement poste AIBD)
CREATE TABLE IF NOT EXISTS cites_agent_roles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  cites_role TEXT NOT NULL CHECK (
    cites_role IN ('ADMIN_CITES', 'INSTRUCTOR', 'SCIENTIFIC_AUTHORITY', 'SIGNATORY', 'BORDER_OFFICER')
  ),
  border_post_id INTEGER REFERENCES cites_border_posts(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_agent_roles_user ON cites_agent_roles(user_id);

-- 4. Demandes et Permis / Certificats CITES (Cases 1 à 15)
CREATE TABLE IF NOT EXISTS cites_permits (
  id SERIAL PRIMARY KEY,
  request_number TEXT NOT NULL UNIQUE,
  permit_number TEXT UNIQUE,
  verification_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'SUBMITTED',
      'COMPLEMENT_REQUIRED',
      'UNDER_REVIEW',
      'SCIENTIFIC_REVIEW',
      'READY_FOR_SIGNATURE',
      'ISSUED',
      'ENDORSED',
      'REJECTED',
      'CANCELLED',
      'EXPIRED'
    )
  ),
  submission_channel TEXT NOT NULL DEFAULT 'PORTAL' CHECK (submission_channel IN ('PORTAL', 'COUNTER')),
  applicant_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assigned_instructor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  linked_hunter_id INTEGER REFERENCES hunters(id) ON DELETE SET NULL,

  -- Case 1 : Type de document (référentiel dynamique cites_permit_types)
  permit_type TEXT NOT NULL,
  other_permit_type TEXT,

  -- Case 2 : Valable jusqu'au (max 6 mois export/réexport, 12 mois import)
  valid_until DATE,

  -- Case 3 & 3a : Importateur
  importer_name TEXT NOT NULL,
  importer_address TEXT NOT NULL,
  importer_country TEXT NOT NULL,
  importer_email TEXT,
  importer_phone TEXT,

  -- Case 4 : Exportateur
  exporter_name TEXT NOT NULL,
  exporter_address TEXT NOT NULL,
  exporter_country TEXT NOT NULL DEFAULT 'Sénégal',
  exporter_email TEXT,
  exporter_phone TEXT,

  -- Case 5, 5a, 5b : Conditions particulières, But, Timbre de sécurité
  special_conditions TEXT,
  purpose_code TEXT NOT NULL DEFAULT 'T',
  security_stamp_number TEXT,

  -- Case 6 : Organe de gestion émetteur
  management_authority_name TEXT NOT NULL DEFAULT 'République du Sénégal - DEFCCS (Organe de gestion CITES)',
  management_authority_address TEXT NOT NULL DEFAULT 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal - Tél: +221 33 831 01 01',

  -- Avis Autorité Scientifique (optionnel / Annexe I-II)
  scientific_opinion TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (
    scientific_opinion IN ('NOT_REQUIRED', 'PENDING', 'FAVORABLE', 'FAVORABLE_WITH_CONDITIONS', 'UNFAVORABLE')
  ),
  scientific_notes TEXT,
  scientific_reviewed_by TEXT,
  scientific_reviewed_at TIMESTAMP,

  -- Case 13 : Délivrance & Signature électronique habilitée
  issue_place TEXT DEFAULT 'Dakar',
  issued_at TIMESTAMP,
  signatory_id INTEGER REFERENCES cites_signatories(id) ON DELETE SET NULL,
  signatory_name_snapshot TEXT,
  signatory_title_snapshot TEXT,
  signature_image_snapshot TEXT,
  stamp_image_snapshot TEXT,
  document_hash TEXT,
  signature_hmac TEXT,

  -- Notes workflow (complément / rejet / annulation)
  complement_request_note TEXT,
  rejection_reason TEXT,
  cancelled_reason TEXT,
  cancelled_at TIMESTAMP,
  cancelled_by_name TEXT,

  -- Case 14 & 15 : Visa & Imputation frontalière (Agent DEFCCS AIBD / Poste frontalier)
  endorsed_at TIMESTAMP,
  endorsed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  endorsed_by_name TEXT,
  border_post_id INTEGER REFERENCES cites_border_posts(id) ON DELETE SET NULL,
  border_post_name_snapshot TEXT,
  endorsement_notes TEXT,
  bill_of_lading_number TEXT,
  post_endorsement_hash TEXT,
  post_endorsement_hmac TEXT,

  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_permits_status ON cites_permits(status);
CREATE INDEX IF NOT EXISTS idx_cites_permits_applicant ON cites_permits(applicant_user_id);
CREATE INDEX IF NOT EXISTS idx_cites_permits_permit_number ON cites_permits(permit_number);
CREATE INDEX IF NOT EXISTS idx_cites_permits_token ON cites_permits(verification_token);
CREATE INDEX IF NOT EXISTS idx_cites_permits_created ON cites_permits(created_at DESC);

-- 5. Spécimens / Lignes espèces (Blocs A, B, C... Cases 7/8 à 12a + Case 14 imputée)
CREATE TABLE IF NOT EXISTS cites_permit_items (
  id SERIAL PRIMARY KEY,
  permit_id INTEGER NOT NULL REFERENCES cites_permits(id) ON DELETE CASCADE,
  block_label TEXT NOT NULL DEFAULT 'A',
  cites_species_id INTEGER REFERENCES cites_species(id) ON DELETE SET NULL,
  scientific_name TEXT NOT NULL,
  common_name TEXT NOT NULL,
  description TEXT NOT NULL,
  appendix TEXT NOT NULL CHECK (appendix IN ('I', 'II', 'III')),
  source_code TEXT NOT NULL DEFAULT 'W' CHECK (source_code IN ('W', 'R', 'D', 'A', 'C', 'F', 'U', 'I', 'O')),
  quantity_authorized NUMERIC(12, 3) NOT NULL CHECK (quantity_authorized > 0),
  unit TEXT NOT NULL DEFAULT 'spécimens',
  annual_exported_total NUMERIC(12, 3),
  annual_quota NUMERIC(12, 3),
  origin_country TEXT,
  origin_permit_number TEXT,
  origin_permit_date DATE,
  last_reexport_country TEXT,
  last_reexport_cert_number TEXT,
  last_reexport_cert_date DATE,
  quantity_endorsed NUMERIC(12, 3),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_permit_items_permit ON cites_permit_items(permit_id);

-- 6. Pièces justificatives du dossier CITES
CREATE TABLE IF NOT EXISTS cites_attachments (
  id SERIAL PRIMARY KEY,
  permit_id INTEGER NOT NULL REFERENCES cites_permits(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL DEFAULT 'JUSTIFICATIF',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_data TEXT NOT NULL,
  uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_by_name TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_attachments_permit ON cites_attachments(permit_id);

-- 7. Journal d'audit immuable des transitions, vérifications et actions CITES
CREATE TABLE IF NOT EXISTS cites_events (
  id SERIAL PRIMARY KEY,
  permit_id INTEGER REFERENCES cites_permits(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT,
  actor_role TEXT,
  border_post_name TEXT,
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cites_events_permit ON cites_events(permit_id, created_at DESC);

-- 8. Seed initial idempotent : Postes frontaliers Sénégal (AIBD par défaut + Port de Dakar + postes terrestres)
INSERT INTO cites_border_posts (code, name, post_type, region, address, is_default, is_active)
VALUES
  ('AIBD', 'Aéroport International Blaise Diagne (AIBD) - Poste DEFCCS', 'AEROPORT', 'Thiès', 'Diass, Région de Thiès, Sénégal', true, true),
  ('PORT_DKR', 'Port Autonome de Dakar (PAD) - Poste DEFCCS', 'PORT', 'Dakar', 'Boulevard de la Libération, Dakar, Sénégal', false, true),
  ('ROSSO', 'Poste Frontalier de Rosso-Sénégal', 'TERRESTRE', 'Saint-Louis', 'Rosso, Département de Dagana', false, true),
  ('KIDIRA', 'Poste Frontalier de Kidira', 'TERRESTRE', 'Tambacounda', 'Kidira, Département de Bakel', false, true),
  ('KARANG', 'Poste Frontalier de Karang', 'TERRESTRE', 'Fatick', 'Karang, Département de Foundiougne', false, true),
  ('ZIGUINCHOR', 'Poste de Contrôle de Ziguinchor / Cap Skirring', 'AEROPORT', 'Ziguinchor', 'Ziguinchor, Sénégal', false, true)
ON CONFLICT (code) DO NOTHING;

-- 9. Seed initial idempotent : Espèces CITES majeures (Faune & Flore du Sénégal / Commerce international)
INSERT INTO cites_species (scientific_name, common_name_fr, common_name_en, kingdom, taxonomic_group, appendix, senegal_quota_annual, notes)
VALUES
  ('Pterocarpus erinaceus', 'Vène / Bois de vène', 'African rosewood', 'FLORA', 'Fabaceae', 'II', NULL, 'Espèce forestière sensible d''Afrique de l''Ouest (Annexe II)'),
  ('Khaya senegalensis', 'Caïlcédrat / Acajou du Sénégal', 'African mahogany', 'FLORA', 'Meliaceae', 'II', NULL, 'Inscrit à l''Annexe II (CoP19)'),
  ('Afzelia africana', 'Lingué / Doussié', 'African mahogany / Afzelia', 'FLORA', 'Fabaceae', 'II', NULL, 'Inscrit à l''Annexe II (CoP19)'),
  ('Psittacus erithacus', 'Perroquet gris du Gabon', 'African grey parrot', 'FAUNA', 'Aves', 'I', NULL, 'Annexe I - Commerce commercial sauvage interdit'),
  ('Poicephalus senegalus', 'Youyou du Sénégal', 'Senegal parrot', 'FAUNA', 'Aves', 'II', NULL, 'Espèce aviaire fréquente en demande d''exportation / animal de compagnie'),
  ('Balearica pavonina', 'Grue couronnée noire', 'Black crowned crane', 'FAUNA', 'Aves', 'I', NULL, 'Annexe I - Protection stricte'),
  ('Centrochelys sulcata', 'Tortue sillonnée', 'African spurred tortoise', 'FAUNA', 'Reptilia', 'II', NULL, 'Quota zéro pour spécimens sauvages à fins commerciales'),
  ('Python regius', 'Python royal', 'Ball python', 'FAUNA', 'Reptilia', 'II', NULL, 'Reptile Annexe II'),
  ('Python sebae', 'Python de Seba', 'African rock python', 'FAUNA', 'Reptilia', 'II', NULL, 'Reptile Annexe II'),
  ('Varanus niloticus', 'Varan du Nil', 'Nile monitor', 'FAUNA', 'Reptilia', 'II', NULL, 'Peaux et spécimens Annexe II'),
  ('Crocodylus niloticus', 'Crocodile du Nil', 'Nile crocodile', 'FAUNA', 'Reptilia', 'I', NULL, 'Annexe I au Sénégal'),
  ('Hippopotamus amphibius', 'Hippopotame commun', 'Common hippopotamus', 'FAUNA', 'Mammalia', 'II', NULL, 'Trophées / dents Annexe II'),
  ('Panthera leo', 'Lion d''Afrique', 'African lion', 'FAUNA', 'Mammalia', 'II', NULL, 'Annexe II - Protection stricte au Sénégal'),
  ('Panthera pardus', 'Léopard / Panthère', 'Leopard', 'FAUNA', 'Mammalia', 'I', NULL, 'Annexe I'),
  ('Loxodonta africana', 'Éléphant d''Afrique', 'African elephant', 'FAUNA', 'Mammalia', 'I', NULL, 'Annexe I - Ivoire strictement réglementé'),
  ('Gazella dorcas', 'Gazelle dorcas', 'Dorcas gazelle', 'FAUNA', 'Mammalia', 'III', NULL, 'Annexe III'),
  ('Aloe vera', 'Aloès', 'Aloe', 'FLORA', 'Asphodelaceae', 'II', NULL, 'Flore CITES Annexe II (hors exemptions)')
ON CONFLICT (scientific_name) DO NOTHING;

-- 10. Enregistrement idempotent du domaine CITES dans le référentiel multi-domaines SCODI
INSERT INTO domaines (nom_domaine, code_slug, description, couleur_theme, is_active, is_visible, allow_self_registration, allow_password_reset, allow_web, allow_desktop, allow_apk)
SELECT
  'CITES',
  'cites',
  'Délivrance informatisée, signature électronique et imputation frontalière (AIBD) des permis et certificats CITES.',
  '#0f766e',
  true,
  true,
  true,
  true,
  true,
  true,
  false
WHERE NOT EXISTS (
  SELECT 1 FROM domaines WHERE UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites'
);
