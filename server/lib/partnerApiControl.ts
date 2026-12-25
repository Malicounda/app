import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { getSessionSecret } from './securitySecrets.js';

export type PartnerClientType = 'web' | 'android' | 'ios' | 'partner';

export interface CatalogFieldDef {
  key: string;
  column: string;
  label: string;
  type: 'number' | 'string' | 'boolean' | 'date' | 'attachment';
  sensitive?: boolean;
  defaultAllowed?: boolean;
}

export interface CatalogModuleDef {
  key: string;
  domain: string;
  label: string;
  tableName: string;
  description: string;
  operations: ('read')[];
  fields: CatalogFieldDef[];
  isDynamicTable?: boolean;
  source?: 'builtin' | 'custom';
}

export interface PartnerDomainDef {
  code: string;
  label: string;
  description: string;
  isActive?: boolean;
  codeSlug?: string;
  source?: 'db' | 'system';
}

export interface DynamicCatalogFieldConfig {
  column: string;
  key?: string;
  label?: string;
  sensitive?: boolean;
  enabled: boolean;
}

export interface DynamicCatalogTableConfig {
  tableName: string;
  domain: string;
  moduleKey?: string;
  label?: string;
  description?: string;
  enabled: boolean;
  fields: DynamicCatalogFieldConfig[];
}

export interface PartnerCatalogConfig {
  tables: DynamicCatalogTableConfig[];
  updatedAt?: string;
}

export interface DbSchemaColumnInfo {
  column: string;
  key: string;
  label: string;
  dataType: string;
  fieldType: CatalogFieldDef['type'];
  likelySensitive: boolean;
}

export interface DbSchemaTableInfo {
  tableName: string;
  label: string;
  suggestedDomain: string;
  builtinModuleKey?: string;
  columns: DbSchemaColumnInfo[];
}

export interface ModulePermission {
  read: boolean;
  fields: string[];
}

export interface SuperAdminAppRestrictions {
  blockedFields: string[];
  readOnly: boolean;
}

export interface PartnerSecurityPolicy {
  maintenanceMode: boolean;
  enforceUserIntersection: boolean;
  globalMaxRateLimitPerMin: number;
  defaultKeyTtlDays: number;
  globalBlockedFields: string[];
  auditRetentionDays: number;
}

export const DEFAULT_SECURITY_POLICY: PartnerSecurityPolicy = {
  maintenanceMode: false,
  enforceUserIntersection: false,
  globalMaxRateLimitPerMin: 240,
  defaultKeyTtlDays: 90,
  globalBlockedFields: ['password', 'idNumber', 'phone', 'email', 'address'],
  auditRetentionDays: 90,
};

export const PARTNER_DOMAINS: PartnerDomainDef[] = [
  { code: 'CHASSE', label: 'Chasse et Faune', description: 'Permis, déclarations, espèces chassables, taxes et chasseurs', source: 'system' },
  { code: 'CITES', label: 'Permis CITES (e-CITES)', description: 'Permis internationaux CITES, spécimens, espèces et postes frontaliers', source: 'system' },
  { code: 'ALERTE', label: 'Alertes et Surveillance', description: 'Signalements feux de brousse, braconnage et incidents', source: 'system' },
  { code: 'INFRACTIONS', label: 'Contentieux et Infractions', description: 'Procès-verbaux et suivi des infractions forestières/fauniques', source: 'system' },
  { code: 'REBOISEMENT', label: 'Reboisement', description: 'Campagnes et bilans de plantation et restauration', source: 'system' },
  { code: 'PRODUITS_FORESTIERS', label: 'Produits Forestiers', description: 'Exploitation, suivi et circulation des produits forestiers', source: 'system' },
  { code: 'TERRITOIRE', label: 'Référentiel Territorial', description: 'Régions, départements et statuts territoriaux', source: 'system' },
];

export const FORBIDDEN_CATALOG_TABLES = new Set<string>([
  'users',
  'super_admins',
  'session',
  'sessions',
  'active_sessions',
  'password_reset_tokens',
  'email_change_tokens',
  'cites_email_otps',
  'api_partner_keys',
  'api_partner_apps',
  'api_partner_access_logs',
  'api_partner_devices',
  'api_partner_sessions',
  'api_partner_payments',
  'api_partner_payment_methods',
  'api_payment_methods',
  'api_partner_plans',
  'api_partner_contacts',
  'api_partner_messages',
  'vps_infra_config',
  'vps_usage_snapshots',
  'messages',
  'group_messages',
  'group_message_reads',
  'message_attachment_blobs',
  'hunter_attachments',
  'hunter_documents',
  'system_security_events',
  'device_security_audit_logs',
  'device_security_settings',
  'allowed_client_builds',
  'idempotency_keys',
  'push_subscriptions',
  'settings',
  'drizzle_migrations',
  '__drizzle_migrations',
  'spatial_ref_sys',
  'user_domains',
  'role_permissions',
  'nav_menu_rules',
  'export_rules',
  'export_action_rules',
]);

export const FORBIDDEN_CATALOG_COLUMNS = new Set<string>([
  'password',
  'password_hash',
  'code_hash',
  'key_hash',
  'key_encrypted',
  'pin_encrypted',
  'ssh_password_enc',
  'panel_password_enc',
  'secret',
  'verification_token',
  'issued_seal',
  'endorsed_seal',
  'session_id',
  'session_token',
  'active_session_id',
  'sid',
  'sess',
  'refresh_token',
  'reset_token',
  'id_card_data',
  'weapon_permit_data',
  'file_data',
  'donnees_biometriques',
  'id_document_front_data',
  'id_document_back_data',
  'signature_data',
  'stamp_data',
]);

export const CITES_DEFAULT_CATALOG: CatalogModuleDef[] = [
  {
    key: 'cites_permits',
    domain: 'CITES',
    label: 'Permis et Demandes CITES',
    tableName: 'cites_permits',
    description: 'Permis officiels CITES (exportation, importation, réexportation), statuts et validité',
    operations: ['read'],
    isDynamicTable: true,
    source: 'builtin',
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'requestNumber', column: 'request_number', label: 'Numéro demande', type: 'string', defaultAllowed: true },
      { key: 'permitNumber', column: 'permit_number', label: 'Numéro permis', type: 'string', defaultAllowed: true },
      { key: 'permitType', column: 'permit_type', label: 'Type de permis', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'purposeCode', column: 'purpose_code', label: 'But transaction (Case 5a)', type: 'string', defaultAllowed: true },
      { key: 'importerCountry', column: 'importer_country', label: 'Pays importation', type: 'string', defaultAllowed: true },
      { key: 'exporterCountry', column: 'exporter_country', label: 'Pays exportation', type: 'string', defaultAllowed: true },
      { key: 'issuedAt', column: 'issued_at', label: 'Date délivrance', type: 'date', defaultAllowed: true },
      { key: 'validUntil', column: 'valid_until', label: 'Date expiration', type: 'date', defaultAllowed: true },
      { key: 'endorsedAt', column: 'endorsed_at', label: 'Date imputation frontalière', type: 'date', defaultAllowed: true },
      { key: 'importerName', column: 'importer_name', label: 'Nom importateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'importerEmail', column: 'importer_email', label: 'E-mail importateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'importerPhone', column: 'importer_phone', label: 'Téléphone importateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'exporterName', column: 'exporter_name', label: 'Nom exportateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'exporterEmail', column: 'exporter_email', label: 'E-mail exportateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'exporterPhone', column: 'exporter_phone', label: 'Téléphone exportateur (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
    ],
  },
  {
    key: 'cites_permit_items',
    domain: 'CITES',
    label: 'Spécimens déclarés CITES',
    tableName: 'cites_permit_items',
    description: 'Espèces, annexes CITES, quantités autorisées et quantités réellement imputées',
    operations: ['read'],
    isDynamicTable: true,
    source: 'builtin',
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'permitId', column: 'permit_id', label: 'ID permis', type: 'number', defaultAllowed: true },
      { key: 'blockLabel', column: 'block_label', label: 'Bloc (A/B/C/D)', type: 'string', defaultAllowed: true },
      { key: 'commonName', column: 'common_name', label: 'Nom commun', type: 'string', defaultAllowed: true },
      { key: 'scientificName', column: 'scientific_name', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'appendix', column: 'appendix', label: 'Annexe CITES', type: 'string', defaultAllowed: true },
      { key: 'sourceCode', column: 'source_code', label: 'Code source', type: 'string', defaultAllowed: true },
      { key: 'quantity', column: 'quantity', label: 'Quantité autorisée', type: 'number', defaultAllowed: true },
      { key: 'unit', column: 'unit', label: 'Unité', type: 'string', defaultAllowed: true },
      { key: 'actualQuantity', column: 'actual_quantity', label: 'Quantité imputée', type: 'number', defaultAllowed: true },
      { key: 'originCountry', column: 'origin_country', label: "Pays d'origine", type: 'string', defaultAllowed: true },
    ],
  },
  {
    key: 'cites_species',
    domain: 'CITES',
    label: 'Catalogue taxonomique CITES',
    tableName: 'cites_species',
    description: 'Référentiel scientifique des espèces CITES, annexes I/II/III et quotas annuels',
    operations: ['read'],
    isDynamicTable: true,
    source: 'builtin',
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'scientificName', column: 'scientific_name', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'commonNameFr', column: 'common_name_fr', label: 'Nom commun FR', type: 'string', defaultAllowed: true },
      { key: 'commonNameEn', column: 'common_name_en', label: 'Nom commun EN', type: 'string', defaultAllowed: true },
      { key: 'kingdom', column: 'kingdom', label: 'Règne', type: 'string', defaultAllowed: true },
      { key: 'taxonomicGroup', column: 'taxonomic_group', label: 'Groupe taxonomique', type: 'string', defaultAllowed: true },
      { key: 'appendix', column: 'appendix', label: 'Annexe CITES', type: 'string', defaultAllowed: true },
      { key: 'senegalQuotaAnnual', column: 'senegal_quota_annual', label: 'Quota annuel Sénégal', type: 'number', defaultAllowed: true },
    ],
  },
  {
    key: 'cites_border_posts',
    domain: 'CITES',
    label: 'Postes frontaliers CITES',
    tableName: 'cites_border_posts',
    description: 'Postes de contrôle frontaliers habilités pour les visas Case 14 (AIBD, ports, frontières)',
    operations: ['read'],
    isDynamicTable: true,
    source: 'builtin',
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'code', column: 'code', label: 'Code poste', type: 'string', defaultAllowed: true },
      { key: 'name', column: 'name', label: 'Nom du poste', type: 'string', defaultAllowed: true },
      { key: 'postType', column: 'post_type', label: 'Type de poste', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'isActive', column: 'is_active', label: 'Actif', type: 'boolean', defaultAllowed: true },
    ],
  },
];

export const DATA_CATALOG: CatalogModuleDef[] = [
  {
    key: 'permits',
    domain: 'CHASSE',
    label: 'Permis de chasse',
    tableName: 'permits',
    description: 'Numéros de permis, statuts, catégories et validité (sans exposer les données personnelles par défaut)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID interne', type: 'number', defaultAllowed: true },
      { key: 'permitNumber', column: 'permit_number', label: 'Numéro de permis', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'type', column: 'type', label: 'Type de permis', type: 'string', defaultAllowed: true },
      { key: 'categoryId', column: 'category_id', label: 'Catégorie', type: 'string', defaultAllowed: true },
      { key: 'issueDate', column: 'issue_date', label: 'Date délivrance', type: 'date', defaultAllowed: true },
      { key: 'expiryDate', column: 'expiry_date', label: 'Date expiration', type: 'date', defaultAllowed: true },
      { key: 'area', column: 'area', label: 'Zone / Secteur', type: 'string', defaultAllowed: false },
      { key: 'price', column: 'price', label: 'Montant (FCFA)', type: 'number', defaultAllowed: false },
      { key: 'hunterRegion', column: 'hunter_region', label: 'Région du titulaire', type: 'string', defaultAllowed: true },
      { key: 'hunterDepartement', column: 'hunter_departement', label: 'Département du titulaire', type: 'string', defaultAllowed: false },
      { key: 'hunterFirstName', column: 'hunter_first_name', label: 'Prénom chasseur', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'hunterLastName', column: 'hunter_last_name', label: 'Nom chasseur', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'idNumber', column: 'hunter_id_number', label: 'CNI / Passeport (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'phone', column: 'hunter_phone', label: 'Téléphone (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
    ],
  },
  {
    key: 'declarations',
    domain: 'CHASSE',
    label: 'Déclarations et Prélèvements',
    tableName: 'hunting_activities / declaration_especes',
    description: 'Prélèvements fauniques validés ou déclarés (espèce, quantité, date, localisation agrégée)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'activityNumber', column: 'activity_number', label: 'Numéro activité', type: 'string', defaultAllowed: true },
      { key: 'permitNumber', column: 'permit_number', label: 'Numéro de permis', type: 'string', defaultAllowed: true },
      { key: 'speciesName', column: 'species_name', label: 'Espèce', type: 'string', defaultAllowed: true },
      { key: 'scientificName', column: 'scientific_name', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'sex', column: 'sex', label: 'Sexe', type: 'string', defaultAllowed: true },
      { key: 'quantity', column: 'quantity', label: 'Quantité', type: 'number', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'huntingDate', column: 'hunting_date', label: 'Date prélèvement', type: 'date', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'photo', column: 'photo_data', label: 'Photo du prélèvement (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'hunters',
    domain: 'CHASSE',
    label: 'Chasseurs (profils contrôlés)',
    tableName: 'hunters',
    description: 'Statistiques et profils chasseurs avec protection stricte des données personnelles (CNI, téléphone, adresse)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID chasseur', type: 'number', defaultAllowed: true },
      { key: 'category', column: 'category', label: 'Catégorie', type: 'string', defaultAllowed: true },
      { key: 'nationality', column: 'nationality', label: 'Nationalité', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'isActive', column: 'is_active', label: 'Actif', type: 'boolean', defaultAllowed: true },
      { key: 'firstName', column: 'first_name', label: 'Prénom (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'lastName', column: 'last_name', label: 'Nom (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'idNumber', column: 'id_number', label: 'CNI / Passeport (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'phone', column: 'phone', label: 'Téléphone (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'address', column: 'address', label: 'Adresse (sensible)', type: 'string', sensitive: true, defaultAllowed: false },
      { key: 'photo', column: 'hunter_photo_data', label: 'Photo du chasseur (pièce jointe - sensible)', type: 'attachment', sensitive: true, defaultAllowed: false },
    ],
  },
  {
    key: 'species',
    domain: 'CHASSE',
    label: 'Espèces fauniques et Quotas',
    tableName: 'especes',
    description: 'Référentiel des espèces, statuts de protection, annexes CITES et quotas',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'nom', column: 'nom', label: 'Nom commun', type: 'string', defaultAllowed: true },
      { key: 'nomScientifique', column: 'nom_scientifique', label: 'Nom scientifique', type: 'string', defaultAllowed: true },
      { key: 'groupe', column: 'groupe', label: 'Groupe', type: 'string', defaultAllowed: true },
      { key: 'statutProtection', column: 'statut_protection', label: 'Statut protection', type: 'string', defaultAllowed: true },
      { key: 'citesAnnexe', column: 'cites_annexe', label: 'Annexe CITES', type: 'string', defaultAllowed: true },
      { key: 'quota', column: 'quota', label: 'Quota', type: 'number', defaultAllowed: true },
      { key: 'chassable', column: 'chassable', label: 'Chassable', type: 'boolean', defaultAllowed: true },
      { key: 'taxable', column: 'taxable', label: 'Taxable', type: 'boolean', defaultAllowed: true },
      { key: 'photo', column: 'photo_data', label: 'Photo de l’espèce (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'taxes',
    domain: 'CHASSE',
    label: 'Taxes d’abattage',
    tableName: 'taxes',
    description: 'Quittances et montants de taxes d’abattage par espèce et zone',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'taxNumber', column: 'tax_number', label: 'Numéro taxe', type: 'string', defaultAllowed: true },
      { key: 'animalType', column: 'animal_type', label: 'Espèce', type: 'string', defaultAllowed: true },
      { key: 'quantity', column: 'quantity', label: 'Quantité', type: 'number', defaultAllowed: true },
      { key: 'amount', column: 'amount', label: 'Montant (FCFA)', type: 'number', defaultAllowed: true },
      { key: 'location', column: 'location', label: 'Localisation', type: 'string', defaultAllowed: true },
      { key: 'issueDate', column: 'issue_date', label: 'Date émission', type: 'date', defaultAllowed: true },
    ],
  },
  {
    key: 'alerts',
    domain: 'ALERTE',
    label: 'Alertes et Signalements',
    tableName: 'alerts',
    description: 'Signalements opérationnels (feux, braconnage, environnement)',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'type', column: 'type', label: 'Type d’alerte', type: 'string', defaultAllowed: true },
      { key: 'title', column: 'title', label: 'Titre', type: 'string', defaultAllowed: true },
      { key: 'severity', column: 'severity', label: 'Gravité', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'commune', column: 'commune', label: 'Commune', type: 'string', defaultAllowed: true },
      { key: 'latitude', column: 'latitude', label: 'Latitude', type: 'string', defaultAllowed: false },
      { key: 'longitude', column: 'longitude', label: 'Longitude', type: 'string', defaultAllowed: false },
      { key: 'createdAt', column: 'created_at', label: 'Date création', type: 'date', defaultAllowed: true },
      { key: 'photo', column: 'image_path', label: 'Photo / Pièce jointe de l’alerte', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'infractions',
    domain: 'INFRACTIONS',
    label: 'Infractions et PV',
    tableName: 'infractions',
    description: 'Données statistiques et suivi des infractions sans divulguer l’identité des contrevenants par défaut',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'numeroPv', column: 'numero_pv', label: 'Numéro PV', type: 'string', defaultAllowed: true },
      { key: 'natureInfraction', column: 'nature_infraction', label: 'Nature infraction', type: 'string', defaultAllowed: true },
      { key: 'statut', column: 'statut', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'amende', column: 'amende', label: 'Amende', type: 'number', defaultAllowed: true },
      { key: 'dateInfraction', column: 'date_infraction', label: 'Date infraction', type: 'date', defaultAllowed: true },
      { key: 'photo', column: 'photo_infraction', label: 'Photo de l’infraction (pièce jointe)', type: 'attachment', defaultAllowed: false },
    ],
  },
  {
    key: 'reboisement',
    domain: 'REBOISEMENT',
    label: 'Rapports de Reboisement',
    tableName: 'reboisement_reports',
    description: 'Actions et surfaces reboisées par localité et essence',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'title', column: 'title', label: 'Intitulé', type: 'string', defaultAllowed: true },
      { key: 'essence', column: 'essence', label: 'Essence', type: 'string', defaultAllowed: true },
      { key: 'nombrePlants', column: 'nombre_plants', label: 'Nombre de plants', type: 'number', defaultAllowed: true },
      { key: 'superficieHa', column: 'superficie_ha', label: 'Superficie (ha)', type: 'number', defaultAllowed: true },
      { key: 'region', column: 'region', label: 'Région', type: 'string', defaultAllowed: true },
      { key: 'departement', column: 'departement', label: 'Département', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut', type: 'string', defaultAllowed: true },
      { key: 'createdAt', column: 'created_at', label: 'Date', type: 'date', defaultAllowed: true },
    ],
  },
  {
    key: 'territories',
    domain: 'TERRITOIRE',
    label: 'Régions et Statuts territoriaux',
    tableName: 'regions',
    description: 'Découpage administratif et statut d’ouverture / fermeture par région',
    operations: ['read'],
    fields: [
      { key: 'id', column: 'id', label: 'ID', type: 'number', defaultAllowed: true },
      { key: 'code', column: 'code', label: 'Code région', type: 'string', defaultAllowed: true },
      { key: 'nom', column: 'nom', label: 'Nom région', type: 'string', defaultAllowed: true },
      { key: 'status', column: 'status', label: 'Statut ouverture', type: 'string', defaultAllowed: true },
    ],
  },
];

let initPromise: Promise<void> | null = null;

export async function ensurePartnerApiTables(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_apps (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          client_type TEXT NOT NULL DEFAULT 'partner',
          organization TEXT,
          description TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          require_user_context BOOLEAN NOT NULL DEFAULT FALSE,
          rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
          allowed_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
          permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
          superadmin_restrictions JSONB NOT NULL DEFAULT '{"blockedFields": ["idNumber", "phone", "email", "address", "password"], "readOnly": true}'::jsonb,
          created_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_keys (
          id SERIAL PRIMARY KEY,
          app_id INTEGER NOT NULL REFERENCES api_partner_apps(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          key_prefix TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active',
          expires_at TIMESTAMPTZ,
          last_used_at TIMESTAMPTZ,
          last_used_ip TEXT,
          revoked_at TIMESTAMPTZ,
          revoked_reason TEXT,
          created_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_access_logs (
          id BIGSERIAL PRIMARY KEY,
          app_id INTEGER,
          app_name TEXT,
          key_id INTEGER,
          key_prefix TEXT,
          user_id INTEGER,
          user_role TEXT,
          domain TEXT,
          module_key TEXT,
          operation TEXT,
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          status_code INTEGER NOT NULL,
          allowed BOOLEAN NOT NULL DEFAULT FALSE,
          denial_reason TEXT,
          exposed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          blocked_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          ip_address TEXT,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_keys_hash ON api_partner_keys(key_hash)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_keys_app_id ON api_partner_keys(app_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_logs_created_at ON api_partner_access_logs(created_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_logs_app_id ON api_partner_access_logs(app_id)`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS key_encrypted TEXT`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS pin_encrypted TEXT`);
      await db.execute(sql`ALTER TABLE api_partner_keys ADD COLUMN IF NOT EXISTS pin_enabled BOOLEAN NOT NULL DEFAULT FALSE`);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function getPartnerVaultAesKey(): Buffer {
  const configured = process.env.PARTNER_KEY_VAULT_SECRET?.trim() || getSessionSecret();
  return crypto.createHmac('sha256', configured).update('scodi-partner-key-vault-v1').digest();
}

export function encryptPartnerSecretForVault(rawKey: string): string {
  const key = getPartnerVaultAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPartnerSecretFromVault(payload: string): string {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format de coffre chiffré invalide');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getPartnerVaultAesKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function hashPartnerApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function generatePartnerApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `scodi_live_${randomPart}`;
  const keyPrefix = rawKey.slice(0, 18);
  const keyHash = hashPartnerApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function slugifyAppName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `app-${Date.now()}`;
}

export function parseJsonValue<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

export async function getPartnerSecurityPolicy(): Promise<PartnerSecurityPolicy> {
  try {
    const rows: any = await db.execute(
      sql`SELECT value FROM settings WHERE key = 'partner_api_security_policy' LIMIT 1`
    );
    const list = Array.isArray(rows) ? rows : (rows?.rows ?? []);
    if (list.length > 0) {
      const parsed = parseJsonValue<Partial<PartnerSecurityPolicy>>(list[0].value, {});
      return {
        ...DEFAULT_SECURITY_POLICY,
        ...parsed,
        globalBlockedFields: Array.isArray(parsed.globalBlockedFields)
          ? parsed.globalBlockedFields.map(String)
          : DEFAULT_SECURITY_POLICY.globalBlockedFields,
      };
    }
  } catch {
    // Fallback sur les défauts
  }
  return { ...DEFAULT_SECURITY_POLICY };
}

export async function savePartnerSecurityPolicy(nextPolicy: Partial<PartnerSecurityPolicy>): Promise<PartnerSecurityPolicy> {
  const current = await getPartnerSecurityPolicy();
  const merged: PartnerSecurityPolicy = {
    maintenanceMode: typeof nextPolicy.maintenanceMode === 'boolean' ? nextPolicy.maintenanceMode : current.maintenanceMode,
    enforceUserIntersection:
      typeof nextPolicy.enforceUserIntersection === 'boolean'
        ? nextPolicy.enforceUserIntersection
        : current.enforceUserIntersection,
    globalMaxRateLimitPerMin: Math.max(
      10,
      Math.min(5000, Number(nextPolicy.globalMaxRateLimitPerMin ?? current.globalMaxRateLimitPerMin) || 240)
    ),
    defaultKeyTtlDays: Math.max(
      1,
      Math.min(3650, Number(nextPolicy.defaultKeyTtlDays ?? current.defaultKeyTtlDays) || 90)
    ),
    globalBlockedFields: Array.isArray(nextPolicy.globalBlockedFields)
      ? Array.from(new Set(nextPolicy.globalBlockedFields.map((f) => String(f).trim()).filter(Boolean)))
      : current.globalBlockedFields,
    auditRetentionDays: Math.max(
      7,
      Math.min(730, Number(nextPolicy.auditRetentionDays ?? current.auditRetentionDays) || 90)
    ),
  };

  const payloadJson = JSON.stringify(merged);
  const existingRows: any = await db.execute(
    sql`SELECT id FROM settings WHERE key = 'partner_api_security_policy' LIMIT 1`
  );
  const existing = Array.isArray(existingRows) ? existingRows : (existingRows?.rows ?? []);
  if (existing.length > 0) {
    await db.execute(sql`
      UPDATE settings
      SET value = ${payloadJson}, updated_at = NOW()
      WHERE key = 'partner_api_security_policy'
    `);
  } else {
    await db.execute(sql`
      INSERT INTO settings (key, value, created_at, updated_at)
      VALUES ('partner_api_security_policy', ${payloadJson}, NOW(), NOW())
    `);
  }
  return merged;
}

export function normalizePartnerDomainCode(raw: string): string {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!clean) return 'AUTRE';
  if (clean === 'E_CITES' || clean === 'PERMIS_CITES') return 'CITES';
  if (clean === 'ALERTES') return 'ALERTE';
  return clean;
}

function snakeToCamel(col: string): string {
  return String(col || '').replace(/_([a-z0-9])/gi, (_, ch: string) => ch.toUpperCase());
}

function humanizeSqlIdentifier(ident: string): string {
  const s = String(ident || '').replace(/_/g, ' ').trim();
  if (!s) return ident;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function mapPgDataTypeToFieldType(dataType: string, columnName: string): CatalogFieldDef['type'] {
  const dt = String(dataType || '').toLowerCase();
  const col = String(columnName || '').toLowerCase();
  if (col.includes('photo') || col.includes('image') || col.includes('file_data') || dt === 'bytea') {
    return 'attachment';
  }
  if (dt.includes('int') || dt.includes('numeric') || dt.includes('decimal') || dt.includes('double') || dt.includes('real')) {
    return 'number';
  }
  if (dt === 'boolean') return 'boolean';
  if (dt.includes('date') || dt.includes('time')) return 'date';
  return 'string';
}

export function isLikelySensitiveColumn(columnName: string): boolean {
  const col = String(columnName || '').toLowerCase();
  return (
    col.includes('phone') ||
    col.includes('telephone') ||
    col.includes('email') ||
    col.includes('mail') ||
    col.includes('id_number') ||
    col.includes('cni') ||
    col.includes('passport') ||
    col.includes('passeport') ||
    col.includes('address') ||
    col.includes('adresse') ||
    col.includes('ip_address') ||
    col === 'first_name' ||
    col === 'last_name' ||
    col === 'prenom' ||
    col === 'nom_contrevenant' ||
    col.includes('ninea') ||
    col.includes('signature')
  );
}

export function suggestDomainForTable(tableName: string): string {
  const t = String(tableName || '').toLowerCase();
  if (t.startsWith('cites_')) return 'CITES';
  if (
    t === 'permits' ||
    t.startsWith('permit_') ||
    t === 'hunters' ||
    t.startsWith('hunter_') ||
    t.startsWith('hunting_') ||
    t === 'declaration_especes' ||
    t === 'especes' ||
    t === 'taxes' ||
    t.startsWith('guide_') ||
    t.startsWith('weapon') ||
    t.startsWith('amodiataire') ||
    t.includes('campagne') ||
    t.includes('campaign')
  ) {
    return 'CHASSE';
  }
  if (t === 'alerts' || t.startsWith('alert_') || t === 'notifications' || t.startsWith('incident')) {
    return 'ALERTE';
  }
  if (t.includes('infraction') || t.startsWith('proces_verb') || t.startsWith('pv_')) {
    return 'INFRACTIONS';
  }
  if (t.startsWith('reforestation') || t.startsWith('reboisement') || t.includes('pepiniere')) {
    return 'REBOISEMENT';
  }
  if (t.includes('produit') || t.includes('forestier') || t.includes('bois') || t.includes('exploitation')) {
    return 'PRODUITS_FORESTIERS';
  }
  if (
    t === 'regions' ||
    t === 'departements' ||
    t === 'communes' ||
    t === 'lieux' ||
    t.includes('zone') ||
    t.startsWith('geo_') ||
    t.includes('territoire')
  ) {
    return 'TERRITOIRE';
  }
  return 'AUTRE';
}

export async function getDynamicPartnerDomains(): Promise<PartnerDomainDef[]> {
  const staticByCode = new Map(PARTNER_DOMAINS.map((d) => [d.code, d]));
  const resultMap = new Map<string, PartnerDomainDef>();

  try {
    const res: any = await db.execute(sql`
      SELECT nom_domaine, code_slug, description, is_active
      FROM domaines
      ORDER BY nom_domaine ASC
    `);
    const rows = Array.isArray(res) ? res : (res?.rows ?? []);
    for (const row of rows) {
      const code = normalizePartnerDomainCode(row.code_slug || row.nom_domaine);
      const staticMeta = staticByCode.get(code);
      const dbDesc = typeof row.description === 'string' && row.description.trim() ? row.description.trim() : '';
      resultMap.set(code, {
        code,
        label: staticMeta?.label || String(row.nom_domaine || code).trim(),
        description: dbDesc || staticMeta?.description || `Données et tables du domaine ${String(row.nom_domaine || code).trim()}`,
        isActive: row.is_active !== false,
        codeSlug: String(row.code_slug || '').trim() || code.toLowerCase(),
        source: 'db',
      });
    }
  } catch {
    // Fallback sur PARTNER_DOMAINS si la table domaines est indisponible (tests isolés)
  }

  // Garantir la présence des domaines transverses et historiques
  for (const fallback of PARTNER_DOMAINS) {
    if (!resultMap.has(fallback.code)) {
      resultMap.set(fallback.code, {
        ...fallback,
        isActive: true,
        codeSlug: fallback.code.toLowerCase(),
      });
    }
  }

  return Array.from(resultMap.values());
}

export async function getPartnerCatalogConfig(): Promise<PartnerCatalogConfig> {
  try {
    const rows: any = await db.execute(
      sql`SELECT value FROM settings WHERE key = 'partner_api_catalog_config' LIMIT 1`
    );
    const list = Array.isArray(rows) ? rows : (rows?.rows ?? []);
    if (list.length > 0) {
      const parsed = parseJsonValue<Partial<PartnerCatalogConfig>>(list[0].value, {});
      return {
        tables: Array.isArray(parsed.tables) ? parsed.tables : [],
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {
    // Fallback vide
  }
  return { tables: [] };
}

export async function savePartnerCatalogConfig(config: PartnerCatalogConfig): Promise<PartnerCatalogConfig> {
  const next: PartnerCatalogConfig = {
    tables: Array.isArray(config.tables) ? config.tables : [],
    updatedAt: new Date().toISOString(),
  };
  const payloadJson = JSON.stringify(next);
  const existingRows: any = await db.execute(
    sql`SELECT id FROM settings WHERE key = 'partner_api_catalog_config' LIMIT 1`
  );
  const existing = Array.isArray(existingRows) ? existingRows : (existingRows?.rows ?? []);
  if (existing.length > 0) {
    await db.execute(sql`
      UPDATE settings
      SET value = ${payloadJson}, updated_at = NOW()
      WHERE key = 'partner_api_catalog_config'
    `);
  } else {
    await db.execute(sql`
      INSERT INTO settings (key, value, created_at, updated_at)
      VALUES ('partner_api_catalog_config', ${payloadJson}, NOW(), NOW())
    `);
  }
  return next;
}

export async function inspectGovernableDbSchema(): Promise<DbSchemaTableInfo[]> {
  const builtinByTable = new Map<string, CatalogModuleDef>();
  for (const m of [...DATA_CATALOG, ...CITES_DEFAULT_CATALOG]) {
    const primaryTable = m.tableName.split('/')[0].trim().toLowerCase();
    if (primaryTable) builtinByTable.set(primaryTable, m);
  }

  try {
    const colRes: any = await db.execute(sql`
      SELECT
        t.table_name,
        c.column_name,
        c.data_type,
        c.ordinal_position
      FROM information_schema.tables t
      JOIN information_schema.columns c
        ON c.table_schema = t.table_schema
       AND c.table_name = t.table_name
      WHERE t.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
      ORDER BY t.table_name ASC, c.ordinal_position ASC
    `);
    const rows = Array.isArray(colRes) ? colRes : (colRes?.rows ?? []);
    const tableMap = new Map<string, DbSchemaTableInfo>();

    for (const r of rows) {
      const tableName = String(r.table_name || '').trim();
      const columnName = String(r.column_name || '').trim();
      if (!tableName || !columnName) continue;
      if (FORBIDDEN_CATALOG_TABLES.has(tableName.toLowerCase())) continue;
      if (FORBIDDEN_CATALOG_COLUMNS.has(columnName.toLowerCase())) continue;

      let entry = tableMap.get(tableName);
      if (!entry) {
        const builtin = builtinByTable.get(tableName.toLowerCase());
        entry = {
          tableName,
          label: builtin?.label || humanizeSqlIdentifier(tableName),
          suggestedDomain: builtin?.domain || suggestDomainForTable(tableName),
          builtinModuleKey: builtin?.key,
          columns: [],
        };
        tableMap.set(tableName, entry);
      }

      const builtin = builtinByTable.get(tableName.toLowerCase());
      const builtinField = builtin?.fields.find(
        (f) => f.column.toLowerCase() === columnName.toLowerCase() || f.key.toLowerCase() === snakeToCamel(columnName).toLowerCase()
      );
      entry.columns.push({
        column: columnName,
        key: builtinField?.key || snakeToCamel(columnName),
        label: builtinField?.label || humanizeSqlIdentifier(columnName),
        dataType: String(r.data_type || 'text'),
        fieldType: builtinField?.type || mapPgDataTypeToFieldType(String(r.data_type || ''), columnName),
        likelySensitive: builtinField ? Boolean(builtinField.sensitive) : isLikelySensitiveColumn(columnName),
      });
    }

    return Array.from(tableMap.values());
  } catch {
    // Repli sur les définitions intégrées si introspection indisponible
    return [...DATA_CATALOG, ...CITES_DEFAULT_CATALOG].map((m) => ({
      tableName: m.tableName.split('/')[0].trim(),
      label: m.label,
      suggestedDomain: m.domain,
      builtinModuleKey: m.key,
      columns: m.fields.map((f) => ({
        column: f.column,
        key: f.key,
        label: f.label,
        dataType: f.type,
        fieldType: f.type,
        likelySensitive: Boolean(f.sensitive),
      })),
    }));
  }
}

export async function getDynamicPartnerCatalog(): Promise<{
  domains: PartnerDomainDef[];
  modules: CatalogModuleDef[];
  config: PartnerCatalogConfig;
}> {
  const [domains, config] = await Promise.all([
    getDynamicPartnerDomains(),
    getPartnerCatalogConfig(),
  ]);

  const baseModules: CatalogModuleDef[] = [
    ...DATA_CATALOG.map((m) => ({ ...m, source: 'builtin' as const })),
    ...CITES_DEFAULT_CATALOG.map((m) => ({ ...m, source: 'builtin' as const })),
  ];

  if (!config.tables || config.tables.length === 0) {
    return { domains, modules: baseModules, config };
  }

  const schemaTables = await inspectGovernableDbSchema();
  const schemaByName = new Map(schemaTables.map((t) => [t.tableName.toLowerCase(), t]));
  const configByModuleOrTable = new Map<string, DynamicCatalogTableConfig>();
  for (const t of config.tables) {
    const tbl = String(t.tableName || '').trim().toLowerCase();
    if (!tbl || FORBIDDEN_CATALOG_TABLES.has(tbl)) continue;
    configByModuleOrTable.set(tbl, t);
    if (t.moduleKey) {
      configByModuleOrTable.set(String(t.moduleKey).trim().toLowerCase(), t);
    }
  }

  const modulesOut: CatalogModuleDef[] = [];
  const handledTables = new Set<string>();

  for (const base of baseModules) {
    const primaryTbl = base.tableName.split('/')[0].trim().toLowerCase();
    const override =
      configByModuleOrTable.get(base.key.toLowerCase()) ||
      configByModuleOrTable.get(primaryTbl);

    handledTables.add(primaryTbl);
    if (!override) {
      modulesOut.push(base);
      continue;
    }
    if (!override.enabled) {
      // Explicitement retiré du catalogue par le SuperAdmin
      continue;
    }

    const schemaInfo = schemaByName.get(primaryTbl);
    const baseFieldByCol = new Map(base.fields.map((f) => [f.column.toLowerCase(), f]));
    const baseFieldByKey = new Map(base.fields.map((f) => [f.key.toLowerCase(), f]));
    const overrideFields = Array.isArray(override.fields) ? override.fields : [];

    if (overrideFields.length > 0) {
      const nextFields: CatalogFieldDef[] = [];
      for (const fCfg of overrideFields) {
        if (!fCfg.enabled) continue;
        const colLower = String(fCfg.column || '').trim().toLowerCase();
        if (!colLower || FORBIDDEN_CATALOG_COLUMNS.has(colLower)) continue;
        const existingBase =
          baseFieldByCol.get(colLower) ||
          (fCfg.key ? baseFieldByKey.get(String(fCfg.key).toLowerCase()) : undefined);
        const schemaCol = schemaInfo?.columns.find((c) => c.column.toLowerCase() === colLower);
        if (existingBase) {
          nextFields.push({
            ...existingBase,
            label: fCfg.label?.trim() || existingBase.label,
            sensitive: typeof fCfg.sensitive === 'boolean' ? fCfg.sensitive : existingBase.sensitive,
            defaultAllowed: typeof fCfg.sensitive === 'boolean' ? !fCfg.sensitive : existingBase.defaultAllowed,
          });
        } else if (schemaCol && base.isDynamicTable) {
          nextFields.push({
            key: fCfg.key?.trim() || schemaCol.key,
            column: schemaCol.column,
            label: fCfg.label?.trim() || schemaCol.label,
            type: schemaCol.fieldType,
            sensitive: typeof fCfg.sensitive === 'boolean' ? fCfg.sensitive : schemaCol.likelySensitive,
            defaultAllowed: !(typeof fCfg.sensitive === 'boolean' ? fCfg.sensitive : schemaCol.likelySensitive),
          });
        }
      }
      if (nextFields.length > 0) {
        modulesOut.push({
          ...base,
          domain: normalizePartnerDomainCode(override.domain || base.domain),
          label: override.label?.trim() || base.label,
          description: override.description?.trim() || base.description,
          fields: nextFields,
          source: 'custom',
        });
      }
    } else {
      modulesOut.push({
        ...base,
        domain: normalizePartnerDomainCode(override.domain || base.domain),
        label: override.label?.trim() || base.label,
        description: override.description?.trim() || base.description,
        source: 'custom',
      });
    }
  }

  // Ajouter toutes les tables dynamiques nouvellement cochées par le SuperAdmin
  for (const tCfg of config.tables) {
    if (!tCfg.enabled) continue;
    const tblLower = String(tCfg.tableName || '').trim().toLowerCase();
    if (!tblLower || FORBIDDEN_CATALOG_TABLES.has(tblLower) || handledTables.has(tblLower)) continue;
    const schemaInfo = schemaByName.get(tblLower);
    if (!schemaInfo) continue;

    const schemaColByName = new Map(schemaInfo.columns.map((c) => [c.column.toLowerCase(), c]));
    const selectedFields: CatalogFieldDef[] = [];
    for (const fCfg of tCfg.fields || []) {
      if (!fCfg.enabled) continue;
      const colLower = String(fCfg.column || '').trim().toLowerCase();
      if (!colLower || FORBIDDEN_CATALOG_COLUMNS.has(colLower)) continue;
      const schemaCol = schemaColByName.get(colLower);
      if (!schemaCol) continue;
      const isSens = typeof fCfg.sensitive === 'boolean' ? fCfg.sensitive : schemaCol.likelySensitive;
      selectedFields.push({
        key: fCfg.key?.trim() || schemaCol.key,
        column: schemaCol.column,
        label: fCfg.label?.trim() || schemaCol.label,
        type: schemaCol.fieldType,
        sensitive: isSens,
        defaultAllowed: !isSens,
      });
    }

    if (selectedFields.length === 0) continue;
    handledTables.add(tblLower);
    const domainCode = normalizePartnerDomainCode(tCfg.domain || schemaInfo.suggestedDomain);
    modulesOut.push({
      key: (tCfg.moduleKey || schemaInfo.tableName).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
      domain: domainCode,
      label: tCfg.label?.trim() || schemaInfo.label,
      tableName: schemaInfo.tableName,
      description: tCfg.description?.trim() || `Table PostgreSQL ${schemaInfo.tableName} gouvernée pour le domaine ${domainCode}`,
      operations: ['read'],
      fields: selectedFields,
      isDynamicTable: true,
      source: 'custom',
    });
  }

  return { domains, modules: modulesOut, config };
}

export async function saveDomainCatalogSelection(
  rawDomainCode: string,
  entries: DynamicCatalogTableConfig[],
): Promise<{ domains: PartnerDomainDef[]; modules: CatalogModuleDef[]; config: PartnerCatalogConfig }> {
  const domainCode = normalizePartnerDomainCode(rawDomainCode);
  const [currentConfig, schemaTables] = await Promise.all([
    getPartnerCatalogConfig(),
    inspectGovernableDbSchema(),
  ]);
  const schemaByName = new Map(schemaTables.map((t) => [t.tableName.toLowerCase(), t]));
  const builtinByTable = new Map<string, CatalogModuleDef>();
  for (const m of [...DATA_CATALOG, ...CITES_DEFAULT_CATALOG]) {
    const primaryTbl = m.tableName.split('/')[0].trim().toLowerCase();
    if (primaryTbl) builtinByTable.set(primaryTbl, m);
  }

  // Retirer les entrées précédemment associées à ce domaine ou qui vont être réécrites
  const incomingTableNames = new Set(
    (Array.isArray(entries) ? entries : [])
      .map((e) => String(e?.tableName || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const keptTables = (currentConfig.tables || []).filter((t) => {
    const tbl = String(t.tableName || '').trim().toLowerCase();
    if (!tbl || FORBIDDEN_CATALOG_TABLES.has(tbl)) return false;
    if (incomingTableNames.has(tbl)) return false;
    if (normalizePartnerDomainCode(t.domain) === domainCode) return false;
    return true;
  });

  const sanitizedIncoming: DynamicCatalogTableConfig[] = [];
  for (const rawEntry of Array.isArray(entries) ? entries : []) {
    const tableName = String(rawEntry?.tableName || '').trim();
    const tblLower = tableName.toLowerCase();
    if (!tableName || FORBIDDEN_CATALOG_TABLES.has(tblLower)) continue;
    const schemaInfo = schemaByName.get(tblLower);
    const builtin = builtinByTable.get(tblLower);
    if (!schemaInfo && !builtin) continue;

    const validCols = new Set<string>([
      ...(schemaInfo?.columns.map((c) => c.column.toLowerCase()) ?? []),
      ...(builtin?.fields.map((f) => f.column.toLowerCase()) ?? []),
    ]);

    const cleanFields: DynamicCatalogFieldConfig[] = [];
    for (const rawField of Array.isArray(rawEntry?.fields) ? rawEntry.fields : []) {
      const colName = String(rawField?.column || '').trim();
      const colLower = colName.toLowerCase();
      if (!colName || FORBIDDEN_CATALOG_COLUMNS.has(colLower) || !validCols.has(colLower)) continue;
      cleanFields.push({
        column: colName,
        key: rawField?.key ? String(rawField.key).trim() : undefined,
        label: rawField?.label ? String(rawField.label).trim().slice(0, 120) : undefined,
        sensitive: Boolean(rawField?.sensitive),
        enabled: Boolean(rawField?.enabled),
      });
    }

    sanitizedIncoming.push({
      tableName: schemaInfo?.tableName || tableName,
      domain: domainCode,
      moduleKey: builtin?.key || (rawEntry?.moduleKey ? String(rawEntry.moduleKey).trim() : undefined),
      label: rawEntry?.label ? String(rawEntry.label).trim().slice(0, 120) : undefined,
      description: rawEntry?.description ? String(rawEntry.description).trim().slice(0, 260) : undefined,
      enabled: Boolean(rawEntry?.enabled),
      fields: cleanFields,
    });
  }

  await savePartnerCatalogConfig({
    tables: [...keptTables, ...sanitizedIncoming],
  });

  return getDynamicPartnerCatalog();
}

export function normalizePermissionsInput(
  rawPermissions: unknown,
  catalogModules: CatalogModuleDef[] = [...DATA_CATALOG, ...CITES_DEFAULT_CATALOG]
): Record<string, ModulePermission> {
  const parsed = parseJsonValue<Record<string, any>>(rawPermissions, {});
  const out: Record<string, ModulePermission> = {};
  const catalogByKey = new Map(catalogModules.map((m) => [m.key, m]));

  for (const [modKey, modVal] of Object.entries(parsed)) {
    const def = catalogByKey.get(modKey);
    if (!def || !modVal || typeof modVal !== 'object') continue;
    const validFieldKeys = new Set(def.fields.map((f) => f.key));
    const fields: string[] = Array.isArray(modVal.fields)
      ? Array.from(new Set<string>(modVal.fields.map((v: unknown) => String(v)).filter((f: string) => validFieldKeys.has(f))))
      : [];
    out[modKey] = {
      read: Boolean(modVal.read),
      fields,
    };
  }
  return out;
}

export async function checkUserEffectiveDomainAccess(
  user: any,
  requiredDomain: string
): Promise<{ ok: boolean; reason?: string; isSuperAdmin: boolean }> {
  const userId = Number(user?.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { ok: false, reason: 'Utilisateur non authentifié', isSuperAdmin: false };
  }

  const roleLower = String(user?.role || '').toLowerCase();
  if (
    user?.isSuperAdmin === true ||
    user?.is_super_admin === true ||
    roleLower === 'superadmin' ||
    roleLower === 'super_admin' ||
    (await storage.isSuperAdmin(userId))
  ) {
    return { ok: true, isSuperAdmin: true };
  }

  if (requiredDomain === 'TERRITOIRE') {
    return { ok: true, isSuperAdmin: false };
  }

  const domains = await storage.getUserDomainsByUserId(userId);
  const active = Array.isArray(domains)
    ? domains.filter((d: any) => d?.active !== false && String(d?.domain || '').trim().toUpperCase() === requiredDomain)
    : [];
  if (active.length === 0) {
    return {
      ok: false,
      reason: `Droits utilisateur insuffisants : domaine ${requiredDomain} non autorisé pour ce compte`,
      isSuperAdmin: false,
    };
  }
  return { ok: true, isSuperAdmin: false };
}

export function resolveEffectiveFields(params: {
  moduleDef: CatalogModuleDef;
  appModulePerm?: ModulePermission;
  appRestrictions: SuperAdminAppRestrictions;
  globalPolicy: PartnerSecurityPolicy;
  connectedUser?: any;
  isSuperAdminUser?: boolean;
}): { allowedFields: string[]; blockedFields: string[] } {
  const { moduleDef, appModulePerm, appRestrictions, globalPolicy, connectedUser, isSuperAdminUser } = params;
  const appFields = new Set(appModulePerm?.fields ?? []);
  const blockedSet = new Set([
    ...(globalPolicy.globalBlockedFields ?? []),
    ...(appRestrictions?.blockedFields ?? []),
  ]);

  const roleLower = String(connectedUser?.role || '').toLowerCase();
  const isRestrictedFieldRole =
    Boolean(connectedUser) &&
    !isSuperAdminUser &&
    (roleLower === 'hunter' || roleLower === 'hunting-guide' || roleLower === 'guide');

  const allowedFields: string[] = [];
  const blockedFields: string[] = [];

  for (const field of moduleDef.fields) {
    if (!appFields.has(field.key)) continue;

    // Intersection avec restrictions SuperAdmin (app + globales)
    if (blockedSet.has(field.key)) {
      blockedFields.push(field.key);
      continue;
    }

    // Intersection avec droits utilisateur connecté (ex: guide de chasse ne doit pas lire la CNI)
    if (isRestrictedFieldRole && field.key === 'idNumber') {
      blockedFields.push(field.key);
      continue;
    }

    allowedFields.push(field.key);
  }

  return { allowedFields, blockedFields };
}
