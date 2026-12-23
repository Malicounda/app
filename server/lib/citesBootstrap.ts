import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  CITES_AGENT_ROLES,
  CITES_CERTIFICATE_TYPES,
  CITES_CORE_STATUS_CODES,
  CITES_DECLARED_ORIGINS,
  CITES_DESCRIPTION_TERMS,
  CITES_DOC_TYPES,
  CITES_FLUX_CATEGORIES,
  CITES_IDENTITY_DOC_TYPES,
  CITES_PERMIT_TYPES,
  CITES_STATUS_META,
  CITES_UNITS,
  DEFAULT_CITES_NUMBER_PATTERN,
  DEFAULT_NON_CITES_NUMBER_PATTERN,
  formatPermitNumberFromPattern,
  type CitesFluxCategory,
} from '../../shared/cites.js';

const CITES_INITIAL_COUNTRIES: ReadonlyArray<{ code: string; label: string; dialCode: string }> = [
  { code: 'SN', label: 'Sénégal', dialCode: '+221' },
  { code: 'ZA', label: 'Afrique du Sud', dialCode: '+27' },
  { code: 'DZ', label: 'Algérie', dialCode: '+213' },
  { code: 'AO', label: 'Angola', dialCode: '+244' },
  { code: 'BJ', label: 'Bénin', dialCode: '+229' },
  { code: 'BW', label: 'Botswana', dialCode: '+267' },
  { code: 'BF', label: 'Burkina Faso', dialCode: '+226' },
  { code: 'BI', label: 'Burundi', dialCode: '+257' },
  { code: 'CM', label: 'Cameroun', dialCode: '+237' },
  { code: 'CV', label: 'Cap-Vert', dialCode: '+238' },
  { code: 'CF', label: 'République centrafricaine', dialCode: '+236' },
  { code: 'KM', label: 'Comores', dialCode: '+269' },
  { code: 'CG', label: 'Congo', dialCode: '+242' },
  { code: 'CI', label: "Côte d'Ivoire", dialCode: '+225' },
  { code: 'DJ', label: 'Djibouti', dialCode: '+253' },
  { code: 'EG', label: 'Égypte', dialCode: '+20' },
  { code: 'ER', label: 'Érythrée', dialCode: '+291' },
  { code: 'SZ', label: 'Eswatini', dialCode: '+268' },
  { code: 'ET', label: 'Éthiopie', dialCode: '+251' },
  { code: 'GA', label: 'Gabon', dialCode: '+241' },
  { code: 'GM', label: 'Gambie', dialCode: '+220' },
  { code: 'GH', label: 'Ghana', dialCode: '+233' },
  { code: 'GN', label: 'Guinée', dialCode: '+224' },
  { code: 'GW', label: 'Guinée-Bissau', dialCode: '+245' },
  { code: 'GQ', label: 'Guinée équatoriale', dialCode: '+240' },
  { code: 'KE', label: 'Kenya', dialCode: '+254' },
  { code: 'LS', label: 'Lesotho', dialCode: '+266' },
  { code: 'LR', label: 'Liberia', dialCode: '+231' },
  { code: 'LY', label: 'Libye', dialCode: '+218' },
  { code: 'MG', label: 'Madagascar', dialCode: '+261' },
  { code: 'MW', label: 'Malawi', dialCode: '+265' },
  { code: 'ML', label: 'Mali', dialCode: '+223' },
  { code: 'MA', label: 'Maroc', dialCode: '+212' },
  { code: 'MU', label: 'Maurice', dialCode: '+230' },
  { code: 'MR', label: 'Mauritanie', dialCode: '+222' },
  { code: 'MZ', label: 'Mozambique', dialCode: '+258' },
  { code: 'NA', label: 'Namibie', dialCode: '+264' },
  { code: 'NE', label: 'Niger', dialCode: '+227' },
  { code: 'NG', label: 'Nigeria', dialCode: '+234' },
  { code: 'UG', label: 'Ouganda', dialCode: '+256' },
  { code: 'RW', label: 'Rwanda', dialCode: '+250' },
  { code: 'ST', label: 'São Tomé-et-Principe', dialCode: '+239' },
  { code: 'SC', label: 'Seychelles', dialCode: '+248' },
  { code: 'SL', label: 'Sierra Leone', dialCode: '+232' },
  { code: 'SO', label: 'Somalie', dialCode: '+252' },
  { code: 'SD', label: 'Soudan', dialCode: '+249' },
  { code: 'SS', label: 'Soudan du Sud', dialCode: '+211' },
  { code: 'TZ', label: 'Tanzanie', dialCode: '+255' },
  { code: 'TD', label: 'Tchad', dialCode: '+235' },
  { code: 'TG', label: 'Togo', dialCode: '+228' },
  { code: 'TN', label: 'Tunisie', dialCode: '+216' },
  { code: 'ZM', label: 'Zambie', dialCode: '+260' },
  { code: 'ZW', label: 'Zimbabwe', dialCode: '+263' },
  { code: 'FR', label: 'France', dialCode: '+33' },
  { code: 'ES', label: 'Espagne', dialCode: '+34' },
  { code: 'IT', label: 'Italie', dialCode: '+39' },
  { code: 'DE', label: 'Allemagne', dialCode: '+49' },
  { code: 'US', label: 'États-Unis', dialCode: '+1' },
];

let citesTablesPromise: Promise<void> | null = null;

export function extractSqlRows(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  if (result && typeof result === 'object' && Array.isArray((result as any).rows)) {
    return (result as any).rows as Record<string, any>[];
  }
  return [];
}

/**
 * Initialise de manière idempotente les tables CITES, le domaine CITES,
 * les postes frontaliers du Sénégal (AIBD par défaut) et le catalogue initial d'espèces.
 */
export async function ensureCitesTables(): Promise<void> {
  if (!citesTablesPromise) {
    citesTablesPromise = (async () => {
      // Ajouter idempotemment 'cites-applicant' à l'enum PostgreSQL user_role (indispensable pour l'auto-inscription demandeur)
      await db.execute(sql`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
            ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'cites-applicant';
          END IF;
        END $$
      `);

      await db.execute(sql`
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
        )
      `);
      await db.execute(sql`
        INSERT INTO cites_permit_types (code, label, en_label, prefix, max_months, sort_order)
        VALUES
          ('EXPORT', 'Exportation', 'Export', 'EXP', 6, 1),
          ('REEXPORT', 'Réexportation', 'Re-export', 'REX', 6, 2),
          ('IMPORT', 'Importation', 'Import', 'IMP', 12, 3),
          ('OTHER', 'Autre / Certificat d''origine', 'Other / Certificate', 'CRT', 6, 4)
        ON CONFLICT (code) DO NOTHING
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_purpose_codes (
          id SERIAL PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          en_label TEXT,
          sort_order INTEGER NOT NULL DEFAULT 10,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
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
        ON CONFLICT (code) DO NOTHING
      `);

      // Table unifiée des listes de référence dynamiques (Certificats, Provenances, Descriptions Case 9, Unités, Justificatifs, Pays & Indicatifs, Statuts, Pièces d'identité)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_reference_items (
          id SERIAL PRIMARY KEY,
          category TEXT NOT NULL CHECK (
            category IN ('CERTIFICATE_TYPE', 'DECLARED_ORIGIN', 'DESCRIPTION_TERM', 'UNIT', 'DOC_TYPE', 'COUNTRY', 'PERMIT_STATUS', 'IDENTITY_DOC_TYPE', 'AGENT_ROLE')
          ),
          code TEXT NOT NULL,
          label TEXT NOT NULL,
          meta JSONB NOT NULL DEFAULT '{}'::jsonb,
          sort_order INTEGER NOT NULL DEFAULT 10,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (category, code)
        )
      `);
      await db.execute(sql`
        DO $$
        BEGIN
          ALTER TABLE cites_reference_items DROP CONSTRAINT IF EXISTS cites_reference_items_category_check;
          ALTER TABLE cites_reference_items ADD CONSTRAINT cites_reference_items_category_check
            CHECK (category IN ('CERTIFICATE_TYPE', 'DECLARED_ORIGIN', 'DESCRIPTION_TERM', 'UNIT', 'DOC_TYPE', 'COUNTRY', 'PERMIT_STATUS', 'IDENTITY_DOC_TYPE', 'AGENT_ROLE'));
        EXCEPTION WHEN OTHERS THEN NULL;
        END $$
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_cites_ref_items_cat ON cites_reference_items(category, is_active, sort_order)
      `);

      for (let i = 0; i < CITES_DESCRIPTION_TERMS.length; i++) {
        const it = CITES_DESCRIPTION_TERMS[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('DESCRIPTION_TERM', ${it.value}, ${it.label}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }

      for (let i = 0; i < CITES_CERTIFICATE_TYPES.length; i++) {
        const it = CITES_CERTIFICATE_TYPES[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('CERTIFICATE_TYPE', ${it.value}, ${it.label}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_DECLARED_ORIGINS.length; i++) {
        const it = CITES_DECLARED_ORIGINS[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('DECLARED_ORIGIN', ${it.value}, ${it.label}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_UNITS.length; i++) {
        const unitLabel = CITES_UNITS[i];
        const unitCode = unitLabel
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_');
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('UNIT', ${unitCode}, ${unitLabel}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_DOC_TYPES.length; i++) {
        const it = CITES_DOC_TYPES[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('DOC_TYPE', ${it.value}, ${it.label}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_INITIAL_COUNTRIES.length; i++) {
        const c = CITES_INITIAL_COUNTRIES[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, meta, sort_order)
          VALUES ('COUNTRY', ${c.code}, ${c.label}, ${JSON.stringify({ dialCode: c.dialCode })}::jsonb, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_CORE_STATUS_CODES.length; i++) {
        const code = CITES_CORE_STATUS_CODES[i];
        const meta = CITES_STATUS_META[code];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, sort_order)
          VALUES ('PERMIT_STATUS', ${code}, ${meta.label}, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      for (let i = 0; i < CITES_IDENTITY_DOC_TYPES.length; i++) {
        const idDoc = CITES_IDENTITY_DOC_TYPES[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, meta, sort_order)
          VALUES ('IDENTITY_DOC_TYPE', ${idDoc.code}, ${idDoc.label}, ${JSON.stringify({ requiresBack: idDoc.requiresBack })}::jsonb, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }
      const agentRoleEntries = Object.entries(CITES_AGENT_ROLES);
      for (let i = 0; i < agentRoleEntries.length; i++) {
        const [roleCode, roleMeta] = agentRoleEntries[i];
        await db.execute(sql`
          INSERT INTO cites_reference_items (category, code, label, meta, sort_order)
          VALUES ('AGENT_ROLE', ${roleCode}, ${roleMeta.label}, ${JSON.stringify({ description: roleMeta.description })}::jsonb, ${i + 1})
          ON CONFLICT (category, code) DO NOTHING
        `);
      }

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_user_profiles (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          photo_data TEXT,
          pending_photo_data TEXT,
          photo_status TEXT NOT NULL DEFAULT 'NONE' CHECK (photo_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_alert_categories (
          id SERIAL PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'HIGH' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 10,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        INSERT INTO cites_alert_categories (code, label, severity, description, sort_order)
        VALUES
          ('DOCUMENT_FALSIFIE', 'Document falsifié / faux permis', 'CRITICAL', 'Permis papier ou numérique suspecté de contrefaçon ou d''altération.', 1),
          ('PRODUIT_FRAUDULEUX', 'Produit / spécimen frauduleux', 'CRITICAL', 'Espèce non déclarée, substituée ou dissimulée lors du contrôle.', 2),
          ('QR_INVALIDE', 'Anomalie contrôle QR / scellé', 'HIGH', 'QR Code illisible, révoqué, déjà imputé ou sceau SHA-256 invalide.', 3),
          ('QUOTA_DEPASSEMENT', 'Suspicion dépassement de quota', 'HIGH', 'Quantité présentée supérieure au quota ou à la Case 11 autorisée.', 4),
          ('ORIGINE_DOUTEUSE', 'Origine légale douteuse', 'HIGH', 'Pièces justificatives ou permis d''origine incohérents ou absents.', 5),
          ('AUTRE', 'Autre alerte CITES', 'MEDIUM', 'Autre signalement relatif au contrôle CITES.', 6)
        ON CONFLICT (code) DO NOTHING
      `);

      await db.execute(sql`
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
        )
      `);
      await db.execute(sql`INSERT INTO cites_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS qr_verify_base_url TEXT
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS applicant_notes_max_words INTEGER NOT NULL DEFAULT 100
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS portal_logo_data TEXT
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS portal_logo_size INTEGER NOT NULL DEFAULT 56
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS otp_animation_style TEXT NOT NULL DEFAULT 'petals'
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS pdf_template_config JSONB
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS cites_number_pattern TEXT NOT NULL DEFAULT '{CC}-{YYYY}-{TYPE}-{SEQ:5}'
      `);
      await db.execute(sql`
        ALTER TABLE cites_settings
        ADD COLUMN IF NOT EXISTS non_cites_number_pattern TEXT NOT NULL DEFAULT '{CC}-{CAT}-{YYYY}-{SEQ:5}'
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_email_otps (
          id SERIAL PRIMARY KEY,
          challenge_token TEXT NOT NULL UNIQUE,
          purpose TEXT NOT NULL CHECK (purpose IN ('REGISTER', 'PASSWORD_RESET')),
          email TEXT NOT NULL,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          attempts INTEGER NOT NULL DEFAULT 0,
          verified_at TIMESTAMP,
          consumed_at TIMESTAMP,
          ip_address TEXT,
          last_sent_at TIMESTAMP NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMP NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        ALTER TABLE cites_email_otps ADD COLUMN IF NOT EXISTS ip_address TEXT
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_cites_email_otps_token ON cites_email_otps(challenge_token)
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
        ALTER TABLE cites_applicant_types
          ADD COLUMN IF NOT EXISTS organization_field_mode TEXT NOT NULL DEFAULT 'DISABLED',
          ADD COLUMN IF NOT EXISTS organization_label TEXT,
          ADD COLUMN IF NOT EXISTS extra_field_mode TEXT NOT NULL DEFAULT 'NONE',
          ADD COLUMN IF NOT EXISTS extra_field_label TEXT
      `);

      await db.execute(sql`
        INSERT INTO cites_applicant_types (code, label, requires_organization, organization_field_mode, sort_order)
        VALUES
          ('PARTICULIER', 'Individuel / Particulier', false, 'DISABLED', 1),
          ('AUCUN', 'Aucun (sans organisation)', false, 'DISABLED', 2),
          ('SOCIETE', 'Organisation / Société', true, 'REQUIRED', 3),
          ('ZOO_ELEVAGE', 'Parc zoologique / Élevage', true, 'REQUIRED', 4),
          ('INSTITUTION_SCIENTIFIQUE', 'Institution scientifique', true, 'REQUIRED', 5),
          ('CHASSEUR_TROPHEE', 'Chasseur (exportation trophée)', false, 'DISABLED', 6)
        ON CONFLICT (code) DO NOTHING
      `);

      // Synchroniser les lignes existantes sans écraser les réglages personnalisés ultérieurs
      await db.execute(sql`
        UPDATE cites_applicant_types
        SET organization_field_mode = 'REQUIRED'
        WHERE requires_organization = true AND (organization_field_mode IS NULL OR organization_field_mode = 'DISABLED')
      `);

      await db.execute(sql`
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
        )
      `);
      await db.execute(sql`
        ALTER TABLE cites_applicants
        ADD COLUMN IF NOT EXISTS id_document_expiry_date DATE,
        ADD COLUMN IF NOT EXISTS id_document_front_data TEXT,
        ADD COLUMN IF NOT EXISTS id_document_back_data TEXT
      `);

      await db.execute(sql`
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
        )
      `);
      await db.execute(sql`
        ALTER TABLE cites_agent_roles
        ADD COLUMN IF NOT EXISTS grade_override TEXT,
        ADD COLUMN IF NOT EXISTS signature_image_data TEXT,
        ADD COLUMN IF NOT EXISTS stamp_image_data TEXT
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_permits (
          id SERIAL PRIMARY KEY,
          request_number TEXT NOT NULL UNIQUE,
          permit_number TEXT UNIQUE,
          verification_token TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
            status IN (
              'DRAFT', 'SUBMITTED', 'COMPLEMENT_REQUIRED', 'UNDER_REVIEW',
              'SCIENTIFIC_REVIEW', 'READY_FOR_SIGNATURE', 'ISSUED', 'ENDORSED',
              'REJECTED', 'CANCELLED', 'EXPIRED'
            )
          ),
          submission_channel TEXT NOT NULL DEFAULT 'PORTAL' CHECK (submission_channel IN ('PORTAL', 'COUNTER')),
          applicant_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          assigned_instructor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          linked_hunter_id INTEGER REFERENCES hunters(id) ON DELETE SET NULL,
          permit_type TEXT NOT NULL,
          other_permit_type TEXT,
          valid_until DATE,
          importer_name TEXT NOT NULL,
          importer_address TEXT NOT NULL,
          importer_country TEXT NOT NULL,
          importer_email TEXT,
          importer_phone TEXT,
          exporter_name TEXT NOT NULL,
          exporter_address TEXT NOT NULL,
          exporter_country TEXT NOT NULL DEFAULT 'Sénégal',
          exporter_email TEXT,
          exporter_phone TEXT,
          special_conditions TEXT,
          purpose_code TEXT NOT NULL DEFAULT 'T',
          security_stamp_number TEXT,
          management_authority_name TEXT NOT NULL DEFAULT 'République du Sénégal - DEFCCS (Organe de gestion CITES)',
          management_authority_address TEXT NOT NULL DEFAULT 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal - Tél: +221 33 831 01 01',
          scientific_opinion TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (
            scientific_opinion IN ('NOT_REQUIRED', 'PENDING', 'FAVORABLE', 'FAVORABLE_WITH_CONDITIONS', 'UNFAVORABLE')
          ),
          scientific_notes TEXT,
          scientific_reviewed_by TEXT,
          scientific_reviewed_at TIMESTAMP,
          issue_place TEXT DEFAULT 'Dakar',
          issued_at TIMESTAMP,
          signatory_id INTEGER REFERENCES cites_signatories(id) ON DELETE SET NULL,
          signatory_name_snapshot TEXT,
          signatory_title_snapshot TEXT,
          signature_image_snapshot TEXT,
          stamp_image_snapshot TEXT,
          document_hash TEXT,
          signature_hmac TEXT,
          complement_request_note TEXT,
          rejection_reason TEXT,
          cancelled_reason TEXT,
          cancelled_at TIMESTAMP,
          cancelled_by_name TEXT,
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
        )
      `);
      await db.execute(sql`
        ALTER TABLE cites_permits
        ADD COLUMN IF NOT EXISTS flux_category TEXT NOT NULL DEFAULT 'CITES'
      `);
      await db.execute(sql`
        ALTER TABLE cites_permits
        ADD COLUMN IF NOT EXISTS external_permit_number TEXT
      `);
      await db.execute(sql`
        ALTER TABLE cites_permits
        ADD COLUMN IF NOT EXISTS is_external_import BOOLEAN NOT NULL DEFAULT false
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_permit_items (
          id SERIAL PRIMARY KEY,
          permit_id INTEGER NOT NULL REFERENCES cites_permits(id) ON DELETE CASCADE,
          block_label TEXT NOT NULL DEFAULT 'A',
          cites_species_id INTEGER REFERENCES cites_species(id) ON DELETE SET NULL,
          declared_label TEXT,
          declared_origin TEXT,
          scientific_name TEXT,
          common_name TEXT,
          description TEXT NOT NULL,
          appendix TEXT CHECK (appendix IN ('I', 'II', 'III')),
          source_code TEXT CHECK (source_code IN ('W', 'R', 'D', 'A', 'C', 'F', 'U', 'I', 'O')),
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
        )
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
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
        )
      `);

      await db.execute(sql`
        ALTER TABLE cites_permits
        ADD COLUMN IF NOT EXISTS cancelled_reason TEXT,
        ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS cancelled_by_name TEXT,
        ADD COLUMN IF NOT EXISTS endorsement_signature_snapshot TEXT,
        ADD COLUMN IF NOT EXISTS endorsement_stamp_snapshot TEXT
      `);

      await db.execute(sql`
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
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_alerts_status ON cites_alerts(status, created_at DESC)`);

      // Parcours demandeur avec photos : la taxonomie officielle (Cases 7, 8, 10) est renseignée par l'agent lors de l'instruction
      await db.execute(sql`
        ALTER TABLE cites_permit_items
        ADD COLUMN IF NOT EXISTS declared_label TEXT,
        ADD COLUMN IF NOT EXISTS declared_origin TEXT
      `);
      await db.execute(sql`
        DO $$
        BEGIN
          ALTER TABLE cites_permit_items ALTER COLUMN scientific_name DROP NOT NULL;
          ALTER TABLE cites_permit_items ALTER COLUMN common_name DROP NOT NULL;
          ALTER TABLE cites_permit_items ALTER COLUMN appendix DROP NOT NULL;
          ALTER TABLE cites_permit_items ALTER COLUMN source_code DROP NOT NULL;
          ALTER TABLE cites_permit_items ALTER COLUMN source_code DROP DEFAULT;
        EXCEPTION WHEN OTHERS THEN NULL;
        END $$
      `);

      // Autoriser tout type dynamique de demandeur (depuis cites_applicant_types) et de permis (depuis cites_permit_types), et rendre permit_id nullable sur cites_events pour l'historique global
      await db.execute(sql`
        DO $$
        BEGIN
          ALTER TABLE cites_applicants DROP CONSTRAINT IF EXISTS cites_applicants_applicant_type_check;
          ALTER TABLE cites_permits DROP CONSTRAINT IF EXISTS cites_permits_permit_type_check;
          ALTER TABLE cites_permits DROP CONSTRAINT IF EXISTS cites_permits_purpose_code_check;
          ALTER TABLE cites_events ALTER COLUMN permit_id DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END $$
      `);

      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_permits_status ON cites_permits(status)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_permits_applicant ON cites_permits(applicant_user_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_permits_token ON cites_permits(verification_token)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_permit_items_permit ON cites_permit_items(permit_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_events_permit ON cites_events(permit_id, created_at DESC)`);

      // Catalogue normalisé des produits Hors CITES & Arts/Divers (jamais mélangé avec cites_species ni rapport Genève)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS cites_products (
          id SERIAL PRIMARY KEY,
          flux_category TEXT NOT NULL CHECK (flux_category IN ('HORS_CITES', 'ARTS_DIVERS')),
          code TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          scientific_name TEXT,
          default_unit TEXT NOT NULL DEFAULT 'kg',
          category_group TEXT,
          notes TEXT,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cites_products_flux ON cites_products(flux_category, is_active)`);

      const initialProducts: ReadonlyArray<{
        flux: 'HORS_CITES' | 'ARTS_DIVERS';
        code: string;
        label: string;
        scientificName: string | null;
        unit: string;
        group: string;
      }> = [
        { flux: 'HORS_CITES', code: 'HC_CONCOMBRE_MER', label: 'Concombre de mer séché', scientificName: 'Holothuria spp.', unit: 'kg', group: 'Produits marins' },
        { flux: 'HORS_CITES', code: 'HC_OISEAUX_NON_CITES', label: 'Oiseaux vivants hors annexe CITES', scientificName: 'Lamprotornis chalybaeus', unit: 'pièces', group: 'Faune hors annexe' },
        { flux: 'HORS_CITES', code: 'HC_POISSON_SECHE', label: 'Poissons / produits halieutiques séchés hors CITES', scientificName: null, unit: 'kg', group: 'Produits marins' },
        { flux: 'ARTS_DIVERS', code: 'ART_BOIS_SCULPTE', label: "Objets d'art en bois sculpté", scientificName: null, unit: 'pièces', group: 'Artisanat bois' },
        { flux: 'ARTS_DIVERS', code: 'ART_VANNERIE', label: 'Vannerie et paniers artisanaux', scientificName: null, unit: 'pièces', group: 'Artisanat végétal' },
        { flux: 'ARTS_DIVERS', code: 'ART_INSTRUMENTS', label: 'Instruments de musique traditionnels', scientificName: null, unit: 'pièces', group: 'Artisanat bois' },
        { flux: 'ARTS_DIVERS', code: 'ART_POUDRE_MORINGA', label: 'Poudre de feuilles de Moringa', scientificName: 'Moringa oleifera', unit: 'kg', group: 'PFNL / Poudres' },
        { flux: 'ARTS_DIVERS', code: 'ART_HIBISCUS_BISSAP', label: "Fleurs séchées d'Hibiscus (Bissap)", scientificName: 'Hibiscus sabdariffa', unit: 'kg', group: 'PFNL / Poudres' },
        { flux: 'ARTS_DIVERS', code: 'ART_POUDRE_BAOBAB', label: 'Poudre de fruit de Baobab', scientificName: 'Adansonia digitata', unit: 'kg', group: 'PFNL / Poudres' },
        { flux: 'ARTS_DIVERS', code: 'ART_HUILE_SOUMP', label: 'Huile de Soump (dattier du désert)', scientificName: 'Balanites aegyptiaca', unit: 'litres', group: 'PFNL / Huiles' },
        { flux: 'ARTS_DIVERS', code: 'ART_HUILE_BAOBAB', label: 'Huile végétale de Baobab', scientificName: 'Adansonia digitata', unit: 'litres', group: 'PFNL / Huiles' },
      ];
      for (const prod of initialProducts) {
        await db.execute(sql`
          INSERT INTO cites_products (flux_category, code, label, scientific_name, default_unit, category_group)
          VALUES (${prod.flux}, ${prod.code}, ${prod.label}, ${prod.scientificName}, ${prod.unit}, ${prod.group})
          ON CONFLICT (code) DO NOTHING
        `);
      }

      // Seed postes frontaliers Sénégal (AIBD par défaut + administrables)
      await db.execute(sql`
        INSERT INTO cites_border_posts (code, name, post_type, region, address, is_default, is_active)
        VALUES
          ('AIBD', 'Aéroport International Blaise Diagne (AIBD) - Poste DEFCCS', 'AEROPORT', 'Thiès', 'Diass, Région de Thiès, Sénégal', true, true),
          ('PORT_DKR', 'Port Autonome de Dakar (PAD) - Poste DEFCCS', 'PORT', 'Dakar', 'Boulevard de la Libération, Dakar, Sénégal', false, true),
          ('ROSSO', 'Poste Frontalier de Rosso-Sénégal', 'TERRESTRE', 'Saint-Louis', 'Rosso, Département de Dagana', false, true),
          ('KIDIRA', 'Poste Frontalier de Kidira', 'TERRESTRE', 'Tambacounda', 'Kidira, Département de Bakel', false, true),
          ('KARANG', 'Poste Frontalier de Karang', 'TERRESTRE', 'Fatick', 'Karang, Département de Foundiougne', false, true),
          ('ZIGUINCHOR', 'Poste de Contrôle de Ziguinchor / Cap Skirring', 'AEROPORT', 'Ziguinchor', 'Ziguinchor, Sénégal', false, true)
        ON CONFLICT (code) DO NOTHING
      `);

      // Seed catalogue initial d'espèces CITES (Faune & Flore)
      await db.execute(sql`
        INSERT INTO cites_species (scientific_name, common_name_fr, common_name_en, kingdom, taxonomic_group, appendix, notes)
        VALUES
          ('Pterocarpus erinaceus', 'Vène / Bois de vène', 'African rosewood', 'FLORA', 'Fabaceae', 'II', 'Espèce forestière sensible d''Afrique de l''Ouest (Annexe II)'),
          ('Khaya senegalensis', 'Caïlcédrat / Acajou du Sénégal', 'African mahogany', 'FLORA', 'Meliaceae', 'II', 'Inscrit à l''Annexe II (CoP19)'),
          ('Afzelia africana', 'Lingué / Doussié', 'African mahogany / Afzelia', 'FLORA', 'Fabaceae', 'II', 'Inscrit à l''Annexe II (CoP19)'),
          ('Psittacus erithacus', 'Perroquet gris du Gabon', 'African grey parrot', 'FAUNA', 'Aves', 'I', 'Annexe I - Commerce commercial sauvage interdit'),
          ('Poicephalus senegalus', 'Youyou du Sénégal', 'Senegal parrot', 'FAUNA', 'Aves', 'II', 'Espèce aviaire fréquente en demande d''exportation'),
          ('Balearica pavonina', 'Grue couronnée noire', 'Black crowned crane', 'FAUNA', 'Aves', 'I', 'Annexe I - Protection stricte'),
          ('Centrochelys sulcata', 'Tortue sillonnée', 'African spurred tortoise', 'FAUNA', 'Reptilia', 'II', 'Quota zéro pour spécimens sauvages à fins commerciales'),
          ('Python regius', 'Python royal', 'Ball python', 'FAUNA', 'Reptilia', 'II', 'Reptile Annexe II'),
          ('Python sebae', 'Python de Seba', 'African rock python', 'FAUNA', 'Reptilia', 'II', 'Reptile Annexe II'),
          ('Varanus niloticus', 'Varan du Nil', 'Nile monitor', 'FAUNA', 'Reptilia', 'II', 'Peaux et spécimens Annexe II'),
          ('Crocodylus niloticus', 'Crocodile du Nil', 'Nile crocodile', 'FAUNA', 'Reptilia', 'I', 'Annexe I au Sénégal'),
          ('Hippopotamus amphibius', 'Hippopotame commun', 'Common hippopotamus', 'FAUNA', 'Mammalia', 'II', 'Trophées / dents Annexe II'),
          ('Panthera leo', 'Lion d''Afrique', 'African lion', 'FAUNA', 'Mammalia', 'II', 'Annexe II - Protection stricte au Sénégal'),
          ('Panthera pardus', 'Léopard / Panthère', 'Leopard', 'FAUNA', 'Mammalia', 'I', 'Annexe I'),
          ('Loxodonta africana', 'Éléphant d''Afrique', 'African elephant', 'FAUNA', 'Mammalia', 'I', 'Annexe I - Ivoire strictement réglementé'),
          ('Gazella dorcas', 'Gazelle dorcas', 'Dorcas gazelle', 'FAUNA', 'Mammalia', 'III', 'Annexe III'),
          ('Aloe vera', 'Aloès', 'Aloe', 'FLORA', 'Asphodelaceae', 'II', 'Flore CITES Annexe II (hors exemptions)')
        ON CONFLICT (scientific_name) DO NOTHING
      `);

      // Seed domaine CITES dans le référentiel multi-domaines SCODI (si absent)
      await db.execute(sql`
        INSERT INTO domaines (
          nom_domaine, code_slug, description, couleur_theme,
          is_active, is_visible, allow_self_registration, allow_password_reset,
          allow_web, allow_desktop, allow_apk
        )
        SELECT
          'CITES',
          'cites',
          NULL,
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
        )
      `);
      await db.execute(sql`
        UPDATE domaines
        SET description = NULL
        WHERE (UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites')
          AND description LIKE 'Délivrance informatisée%'
      `);
    })().catch((err) => {
      citesTablesPromise = null;
      throw err;
    });
  }
  return citesTablesPromise;
}

function getCitesSealSecret(): string {
  return (
    process.env.CITES_SEAL_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET ||
    'syscodi-cites-seal-fallback-key'
  );
}

export function generateVerificationToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export function computeDefaultValidUntil(
  permitType: string,
  baseDate: Date = new Date(),
  customMaxMonths?: number | null
): string {
  const knownMonths = (CITES_PERMIT_TYPES as Record<string, { maxMonths: number }>)[permitType]?.maxMonths;
  const maxMonths = customMaxMonths && customMaxMonths > 0 ? customMaxMonths : knownMonths ?? 6;
  const d = new Date(baseDate.getTime());
  d.setMonth(d.getMonth() + maxMonths);
  return d.toISOString().slice(0, 10);
}

export function clampValidUntil(
  permitType: string,
  requestedIsoDate?: string | null,
  baseDate: Date = new Date(),
  customMaxMonths?: number | null
): string {
  const maxIso = computeDefaultValidUntil(permitType, baseDate, customMaxMonths);
  if (!requestedIsoDate || !/^\d{4}-\d{2}-\d{2}$/.test(requestedIsoDate)) {
    return maxIso;
  }
  return requestedIsoDate > maxIso ? maxIso : requestedIsoDate;
}

function normalizeSealTimestamp(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString();
  const raw = String(value).trim();
  if (!raw) return '';
  // PostgreSQL TIMESTAMP (sans fuseau) est renvoyé sous forme "YYYY-MM-DD HH:mm:ss.sss"
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const withUtc = /(Z|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = new Date(withUtc);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString();
}

export function buildCanonicalSealPayload(
  permit: Record<string, any>,
  items: Record<string, any>[],
  includeEndorsement: boolean
): string {
  const normalizedItems = [...items]
    .sort((a, b) => String(a.block_label || '').localeCompare(String(b.block_label || '')))
    .map((it) => ({
      block: String(it.block_label || ''),
      sci: String(it.scientific_name || ''),
      com: String(it.common_name || ''),
      desc: String(it.description || ''),
      app: String(it.appendix || ''),
      src: String(it.source_code || ''),
      qty: Number(it.quantity_authorized || 0),
      unit: String(it.unit || ''),
      orig: String(it.origin_country || ''),
      ...(includeEndorsement ? { qtyEndorsed: it.quantity_endorsed !== null && it.quantity_endorsed !== undefined ? Number(it.quantity_endorsed) : null } : {}),
    }));

  const base: Record<string, any> = {
    v: 1,
    permitNumber: String(permit.permit_number || ''),
    permitType: String(permit.permit_type || ''),
    otherPermitType: String(permit.other_permit_type || ''),
    validUntil: permit.valid_until ? String(permit.valid_until).slice(0, 10) : '',
    importerName: String(permit.importer_name || ''),
    importerCountry: String(permit.importer_country || ''),
    exporterName: String(permit.exporter_name || ''),
    exporterCountry: String(permit.exporter_country || ''),
    purposeCode: String(permit.purpose_code || ''),
    securityStampNumber: String(permit.security_stamp_number || ''),
    signatoryName: String(permit.signatory_name_snapshot || ''),
    signatoryTitle: String(permit.signatory_title_snapshot || ''),
    issuedAt: normalizeSealTimestamp(permit.issued_at),
    items: normalizedItems,
  };

  if (includeEndorsement) {
    base.endorsedAt = normalizeSealTimestamp(permit.endorsed_at);
    base.endorsedByName = String(permit.endorsed_by_name || '');
    base.borderPostName = String(permit.border_post_name_snapshot || '');
    base.billOfLadingNumber = String(permit.bill_of_lading_number || '');
  }

  return JSON.stringify(base);
}

export function computeCitesSeal(
  permit: Record<string, any>,
  items: Record<string, any>[],
  includeEndorsement: boolean
): { hash: string; hmac: string } {
  const payload = buildCanonicalSealPayload(permit, items, includeEndorsement);
  const hash = crypto.createHash('sha256').update(payload).digest('hex');
  const hmac = crypto.createHmac('sha256', getCitesSealSecret()).update(hash).digest('hex');
  return { hash, hmac };
}

export function verifyCitesSeal(
  permit: Record<string, any>,
  items: Record<string, any>[]
): { issuedIntegrityValid: boolean; endorsedIntegrityValid: boolean | null } {
  if (!permit.document_hash || !permit.signature_hmac) {
    return { issuedIntegrityValid: false, endorsedIntegrityValid: null };
  }
  const issuedCalc = computeCitesSeal(permit, items, false);
  const issuedIntegrityValid =
    issuedCalc.hash === permit.document_hash && issuedCalc.hmac === permit.signature_hmac;

  if (!permit.endorsed_at) {
    return { issuedIntegrityValid, endorsedIntegrityValid: null };
  }

  const endorsedCalc = computeCitesSeal(permit, items, true);
  const endorsedIntegrityValid =
    Boolean(permit.post_endorsement_hash && permit.post_endorsement_hmac) &&
    endorsedCalc.hash === permit.post_endorsement_hash &&
    endorsedCalc.hmac === permit.post_endorsement_hmac;

  return { issuedIntegrityValid, endorsedIntegrityValid };
}

export async function generateNextRequestNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const res = await db.execute(sql`
    SELECT COUNT(*)::int AS cnt
    FROM cites_permits
    WHERE EXTRACT(YEAR FROM created_at) = ${year}
  `);
  const rows = extractSqlRows(res);
  const nextSeq = Number(rows[0]?.cnt || 0) + 1;
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `DEM-CITES-${year}-${String(nextSeq).padStart(5, '0')}-${suffix}`;
}

export async function generateNextPermitNumber(
  permitType: string,
  customPrefix?: string | null,
  options?: {
    fluxCategory?: CitesFluxCategory;
    countryCode?: string | null;
    citesNumberPattern?: string | null;
    nonCitesNumberPattern?: string | null;
  }
): Promise<{
  permitNumber: string;
  securityStampNumber: string;
}> {
  const year = new Date().getFullYear();
  const fluxCategory: CitesFluxCategory = options?.fluxCategory || 'CITES';
  const isCitesFlux = fluxCategory === 'CITES';
  const knownPrefix = (CITES_PERMIT_TYPES as Record<string, { prefix: string }>)[permitType]?.prefix;
  const prefix = (customPrefix || knownPrefix || permitType.slice(0, 3) || 'CRT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4) || 'CRT';

  const res = isCitesFlux
    ? await db.execute(sql`
        SELECT COUNT(*)::int AS cnt
        FROM cites_permits
        WHERE permit_number IS NOT NULL
          AND COALESCE(flux_category, 'CITES') = 'CITES'
          AND EXTRACT(YEAR FROM issued_at) = ${year}
      `)
    : await db.execute(sql`
        SELECT COUNT(*)::int AS cnt
        FROM cites_permits
        WHERE permit_number IS NOT NULL
          AND COALESCE(flux_category, 'CITES') <> 'CITES'
          AND EXTRACT(YEAR FROM issued_at) = ${year}
      `);
  const rows = extractSqlRows(res);
  const nextSeq = Number(rows[0]?.cnt || 0) + 1;
  const seqStr = String(nextSeq).padStart(5, '0');
  const cc =
    String(options?.countryCode || 'SN')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4) || 'SN';

  const pattern = isCitesFlux
    ? options?.citesNumberPattern || DEFAULT_CITES_NUMBER_PATTERN
    : options?.nonCitesNumberPattern || DEFAULT_NON_CITES_NUMBER_PATTERN;

  const permitNumber = formatPermitNumberFromPattern(pattern, {
    countryCode: cc,
    year,
    typePrefix: prefix,
    fluxCategory,
    seq: nextSeq,
  });

  const stampPrefix = isCitesFlux ? 'TS' : CITES_FLUX_CATEGORIES[fluxCategory]?.code || 'HC';
  return {
    permitNumber,
    securityStampNumber: `${cc}-${stampPrefix}-${year}-${seqStr}`,
  };
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Génère un document XML structuré compatible EPIX / CITES ePermitting Toolkit
 * (échanges électroniques internationaux & archivage auditable).
 */
export function buildCitesEpixXml(permit: Record<string, any>, items: Record<string, any>[]): string {
  const issuedDate = permit.issued_at ? new Date(permit.issued_at).toISOString() : '';
  const validUntil = permit.valid_until ? String(permit.valid_until).slice(0, 10) : '';
  const endorsedDate = permit.endorsed_at ? new Date(permit.endorsed_at).toISOString() : '';

  const lineItemsXml = items
    .map(
      (it) => `    <TradeLineItem block="${escapeXml(it.block_label)}">
      <ScientificName>${escapeXml(it.scientific_name)}</ScientificName>
      <CommonName>${escapeXml(it.common_name)}</CommonName>
      <Description>${escapeXml(it.description)}</Description>
      <Appendix>${escapeXml(it.appendix)}</Appendix>
      <SourceCode>${escapeXml(it.source_code)}</SourceCode>
      <QuantityAuthorized unit="${escapeXml(it.unit)}">${escapeXml(it.quantity_authorized)}</QuantityAuthorized>
      <QuantityEndorsed unit="${escapeXml(it.unit)}">${it.quantity_endorsed != null ? escapeXml(it.quantity_endorsed) : ''}</QuantityEndorsed>
      <AnnualExportedTotal>${it.annual_exported_total != null ? escapeXml(it.annual_exported_total) : ''}</AnnualExportedTotal>
      <AnnualQuota>${it.annual_quota != null ? escapeXml(it.annual_quota) : ''}</AnnualQuota>
      <OriginCountry>${escapeXml(it.origin_country || '')}</OriginCountry>
      <OriginPermitNumber>${escapeXml(it.origin_permit_number || '')}</OriginPermitNumber>
      <OriginPermitDate>${it.origin_permit_date ? escapeXml(String(it.origin_permit_date).slice(0, 10)) : ''}</OriginPermitDate>
      <LastReExportCountry>${escapeXml(it.last_reexport_country || '')}</LastReExportCountry>
      <LastReExportCertNumber>${escapeXml(it.last_reexport_cert_number || '')}</LastReExportCertNumber>
    </TradeLineItem>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<CITESCertificate standard="Res.Conf.12.3-Rev.CoP19" schema="EPIX-SN-v1">
  <Header>
    <PermitNumber>${escapeXml(permit.permit_number || permit.request_number)}</PermitNumber>
    <RequestNumber>${escapeXml(permit.request_number)}</RequestNumber>
    <DocumentType>${escapeXml(permit.permit_type)}</DocumentType>
    <OtherDocumentType>${escapeXml(permit.other_permit_type || '')}</OtherDocumentType>
    <Status>${escapeXml(permit.status)}</Status>
    <IssueDateTime>${escapeXml(issuedDate)}</IssueDateTime>
    <ValidUntilDate>${escapeXml(validUntil)}</ValidUntilDate>
    <PurposeCode>${escapeXml(permit.purpose_code)}</PurposeCode>
    <SecurityStampNumber>${escapeXml(permit.security_stamp_number || '')}</SecurityStampNumber>
    <SpecialConditions>${escapeXml(permit.special_conditions || '')}</SpecialConditions>
  </Header>
  <ManagementAuthority country="SN">
    <Name>${escapeXml(permit.management_authority_name)}</Name>
    <Address>${escapeXml(permit.management_authority_address)}</Address>
    <IssuePlace>${escapeXml(permit.issue_place || 'Dakar')}</IssuePlace>
    <SignatoryName>${escapeXml(permit.signatory_name_snapshot || '')}</SignatoryName>
    <SignatoryTitle>${escapeXml(permit.signatory_title_snapshot || '')}</SignatoryTitle>
  </ManagementAuthority>
  <Importer>
    <Name>${escapeXml(permit.importer_name)}</Name>
    <Address>${escapeXml(permit.importer_address)}</Address>
    <Country>${escapeXml(permit.importer_country)}</Country>
  </Importer>
  <Exporter>
    <Name>${escapeXml(permit.exporter_name)}</Name>
    <Address>${escapeXml(permit.exporter_address)}</Address>
    <Country>${escapeXml(permit.exporter_country)}</Country>
  </Exporter>
  <Specimens>
${lineItemsXml}
  </Specimens>
  <BorderEndorsement case="14-15">
    <BorderPost>${escapeXml(permit.border_post_name_snapshot || '')}</BorderPost>
    <EndorsedDateTime>${escapeXml(endorsedDate)}</EndorsedDateTime>
    <EndorsedBy>${escapeXml(permit.endorsed_by_name || '')}</EndorsedBy>
    <BillOfLadingNumber>${escapeXml(permit.bill_of_lading_number || '')}</BillOfLadingNumber>
    <Notes>${escapeXml(permit.endorsement_notes || '')}</Notes>
  </BorderEndorsement>
  <CryptographicIntegrity>
    <IssuedSHA256>${escapeXml(permit.document_hash || '')}</IssuedSHA256>
    <EndorsedSHA256>${escapeXml(permit.post_endorsement_hash || '')}</EndorsedSHA256>
    <VerificationToken>${escapeXml(permit.verification_token)}</VerificationToken>
  </CryptographicIntegrity>
</CITESCertificate>`;
}
