import crypto from 'node:crypto';
import { pg } from '../db.js';
import { getSessionSecret } from './securitySecrets.js';
import { resolveStoredBinary } from './objectStorage.js';
import { resolveSpeciesDefaultPhoto } from './speciesPhotoFallback.js';

export type AiSpeciesMode = 'vision_api' | 'bioclip_local' | 'hybrid';
export type AiVisionProvider = 'gemini' | 'openai' | 'openai_compatible';
export type CustomAiEngineType =
  | 'bioclip_local'
  | 'ollama'
  | 'gemini'
  | 'openai'
  | 'deepseek'
  | 'openrouter'
  | 'mistral'
  | 'groq'
  | 'huggingface'
  | 'github'
  | 'kaggle'
  | 'openai_compatible';

const VALID_CUSTOM_ENGINE_TYPES = new Set<CustomAiEngineType>([
  'bioclip_local',
  'ollama',
  'gemini',
  'openai',
  'deepseek',
  'openrouter',
  'mistral',
  'groq',
  'huggingface',
  'github',
  'kaggle',
  'openai_compatible',
]);

export interface CustomAiModelEntry {
  id: string;
  name: string;
  engineType: CustomAiEngineType;
  modelId: string;
  endpointUrl: string;
  hasApiKey?: boolean;
  maskedApiKey?: string | null;
  notes?: string;
}

interface StoredCustomAiModelEntry extends CustomAiModelEntry {
  apiKeyEnc?: string | null;
}

export type AiMatchStatus =
  | 'match'
  | 'mismatch'
  | 'unknown_identified'
  | 'inconclusive'
  | 'no_animal'
  | 'error';

export interface AiSpeciesCandidatePrediction {
  speciesFr: string;
  scientificName: string;
  confidencePct: number;
  matchedEspeceId: number | null;
  matchedEspeceNom: string | null;
  inCatalog: boolean;
}

export interface AiSpeciesConfigRow {
  id: number;
  enabled: boolean;
  mode: AiSpeciesMode;
  visionProvider: AiVisionProvider;
  visionModel: string;
  visionBaseUrl: string;
  hasVisionApiKey: boolean;
  maskedVisionApiKey: string | null;
  bioclipUrl: string;
  autoAnalyzeOnSubmit: boolean;
  autoAnalyzeUnknownOnly: boolean;
  minConfidencePct: number;
  hybridEscalationPct: number;
  dailyQuotaLimit: number;
  customModels: CustomAiModelEntry[];
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface PrelevementAiAnalysisRecord {
  id: number;
  recordSource: 'activity' | 'declaration';
  recordId: number;
  status: 'completed' | 'failed';
  providerUsed: string;
  modelUsed: string;
  declaredSpeciesName: string | null;
  isUnknownDeclared: boolean;
  primarySpeciesFr: string | null;
  primaryScientificName: string | null;
  matchedEspeceId: number | null;
  matchedEspeceNom: string | null;
  inCatalog: boolean;
  confidencePct: number;
  matchStatus: AiMatchStatus;
  top3: AiSpeciesCandidatePrediction[];
  reasoningFr: string | null;
  durationMs: number;
  errorMessage: string | null;
  analyzedAt: string;
  quarantineCleared?: boolean;
  isAiQuarantined?: boolean;
  invalidCategory?: string | null;
  invalidLabelFr?: string | null;
  recaptureSuspect?: boolean;
  recaptureType?: string | null;
  recaptureScorePct?: number;
  recaptureReasonFr?: string | null;
  imageDhash?: string | null;
  duplicateOfSource?: string | null;
  duplicateOfId?: number | null;
  duplicateDistance?: number | null;
  duplicateWarningFr?: string | null;
}

export interface PrelevementCorrectionLogInput {
  recordSource: 'activity' | 'declaration';
  recordId: number;
  hunterId?: number | null;
  hunterName?: string | null;
  guideId?: number | null;
  guideName?: string | null;
  permitNumber?: string | null;
  region?: string | null;
  photoName?: string | null;
  originalPhotoData?: string | null;
  originalPhotoMime?: string | null;
  correctedPhotoData?: string | null;
  correctedPhotoMime?: string | null;
  originalAiFlagStatus?: string | null;
  originalSpeciesName?: string | null;
  originalScientificName?: string | null;
  originalQuantity?: number | null;
  originalSex?: string | null;
  originalHuntingDate?: string | null;
  correctedSpeciesName?: string | null;
  correctedScientificName?: string | null;
  correctedQuantity?: number | null;
  correctedSex?: string | null;
  correctedHuntingDate?: string | null;
  aiSuggestedSpeciesFr?: string | null;
  aiSuggestedScientificName?: string | null;
  aiConfidencePct?: number | null;
  aiMatchStatus?: string | null;
  appliedAiSuggestion?: boolean;
  correctionNote?: string | null;
  correctedByUserId?: number | null;
  correctedByName?: string | null;
  correctedByRole?: string | null;
  /** Si vrai, fusionne avec une éventuelle entrée "photo-only" récente (<15 min) du même utilisateur sur ce prélèvement. */
  mergeRecentPhotoOnly?: boolean;
}

interface CatalogSpeciesEntry {
  id: number | null;
  nom: string;
  scientificName: string;
  groupe: string;
  chassable: boolean;
  inCatalog: boolean;
  taxonFamily?: string | null;
  taxonClass?: string | null;
}

// Référentiel faune Sénégal (gibier d'eau, petite chasse, grande chasse et espèces protégées)
// fusionné dynamiquement avec la table `especes` pour BioCLIP et l'aide au rapprochement taxonomique.
const SENEGAL_REFERENCE_FAUNA: Array<{
  nom: string;
  scientificName: string;
  groupe: string;
  chassable: boolean;
}> = [
  { nom: 'Phacochère', scientificName: 'Phacochoerus africanus', groupe: 'petite-chasse', chassable: true },
  { nom: 'Guib harnaché', scientificName: 'Tragelaphus scriptus', groupe: 'grande-chasse', chassable: true },
  { nom: 'Céphalophe à flancs roux', scientificName: 'Cephalophus rufilatus', groupe: 'grande-chasse', chassable: true },
  { nom: 'Céphalophe de Grimm', scientificName: 'Sylvicapra grimmia', groupe: 'grande-chasse', chassable: true },
  { nom: 'Gazelle à front roux', scientificName: 'Eudorcas rufifrons', groupe: 'grande-chasse', chassable: true },
  { nom: 'Ourébi', scientificName: 'Ourebia ourebi', groupe: 'grande-chasse', chassable: true },
  { nom: 'Hippotrague rouan', scientificName: 'Hippotragus equinus', groupe: 'grande-chasse', chassable: true },
  { nom: 'Cobe de Buffon', scientificName: 'Kobus kob', groupe: 'grande-chasse', chassable: true },
  { nom: 'Cobe defassa', scientificName: 'Kobus ellipsiprymnus', groupe: 'grande-chasse', chassable: false },
  { nom: 'Buffle d Afrique', scientificName: 'Syncerus caffer', groupe: 'grande-chasse', chassable: false },
  { nom: 'Lièvre des savanes', scientificName: 'Lepus victoriae', groupe: 'petite-chasse', chassable: true },
  { nom: 'Francolin à double éperon', scientificName: 'Pternistis bicalcaratus', groupe: 'petite-chasse', chassable: true },
  { nom: 'Pintade de Numidie', scientificName: 'Numida meleagris', groupe: 'petite-chasse', chassable: true },
  { nom: 'Ganga quadribande', scientificName: 'Pterocles quadricinctus', groupe: 'petite-chasse', chassable: true },
  { nom: 'Poule de roche', scientificName: 'Ptilopachus petrosus', groupe: 'petite-chasse', chassable: true },
  { nom: 'Tourterelle maillée', scientificName: 'Spilopelia senegalensis', groupe: 'petite-chasse', chassable: true },
  { nom: 'Tourterelle pleureuse', scientificName: 'Streptopelia decipiens', groupe: 'petite-chasse', chassable: true },
  { nom: 'Tourterelle vineuse', scientificName: 'Streptopelia vinacea', groupe: 'petite-chasse', chassable: true },
  { nom: 'Pigeon de Guinée', scientificName: 'Columba guinea', groupe: 'petite-chasse', chassable: true },
  { nom: 'Canard casqué', scientificName: 'Sarkidiornis melanotos', groupe: 'gibier-eau', chassable: true },
  { nom: 'Oie de Gambie', scientificName: 'Plectropterus gambensis', groupe: 'gibier-eau', chassable: true },
  { nom: "Oie d'Égypte", scientificName: 'Alopochen aegyptiaca', groupe: 'gibier-eau', chassable: true },
  { nom: 'Dendrocygne fauve', scientificName: 'Dendrocygna bicolor', groupe: 'gibier-eau', chassable: true },
  { nom: 'Dendrocygne veuf', scientificName: 'Dendrocygna viduata', groupe: 'gibier-eau', chassable: true },
  { nom: "Sarcelle d'été", scientificName: 'Spatula querquedula', groupe: 'gibier-eau', chassable: true },
  { nom: 'Canard pilet', scientificName: 'Anas acuta', groupe: 'gibier-eau', chassable: true },
  { nom: 'Barge à queue noire', scientificName: 'Limosa limosa', groupe: 'gibier-eau', chassable: true },
  { nom: 'Combattant varié', scientificName: 'Calidris pugnax', groupe: 'gibier-eau', chassable: true },
  { nom: 'Bécassine des marais', scientificName: 'Gallinago gallinago', groupe: 'gibier-eau', chassable: true },
  { nom: 'Outarde de Savile', scientificName: 'Lophotis savilei', groupe: 'protegee', chassable: false },
  { nom: 'Grue couronnée', scientificName: 'Balearica pavonina', groupe: 'protegee', chassable: false },
  { nom: 'Pélican blanc', scientificName: 'Pelecanus onocrotalus', groupe: 'protegee', chassable: false },
  { nom: 'Flamant rose', scientificName: 'Phoenicopterus roseus', groupe: 'protegee', chassable: false },
  { nom: 'Singe patas', scientificName: 'Erythrocebus patas', groupe: 'protegee', chassable: false },
  { nom: 'Singe vert', scientificName: 'Chlorocebus sabaeus', groupe: 'protegee', chassable: false },
  { nom: 'Chacal doré', scientificName: 'Canis lupaster', groupe: 'protegee', chassable: false },
];

let aiTablesReady = false;
let aiTablesInitPromise: Promise<void> | null = null;
const activeJobs = new Set<string>();

function deriveAiVaultKey(): Buffer {
  return crypto.scryptSync(getSessionSecret(), 'scodi-ai-species-vault-v1', 32);
}

export function encryptAiSecret(plaintext: string): string {
  const key = deriveAiVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptAiSecret(encoded: string | null | undefined): string | null {
  if (!encoded || typeof encoded !== 'string') return null;
  const parts = encoded.split(':');
  if (parts.length !== 3) return null;
  try {
    const key = deriveAiVaultKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function maskSecret(raw: string | null | undefined): string | null {
  if (!raw || raw.length < 8) return raw ? '••••••••' : null;
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

export function normalizeTaxonString(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isUnknownSpeciesName(name: unknown): boolean {
  const norm = normalizeTaxonString(name);
  if (!norm) return true;
  if (
    norm === 'inconnue' ||
    norm === 'inconnu' ||
    norm === 'espece inconnue' ||
    norm === 'espece non listee' ||
    norm === 'non listee' ||
    norm === 'espece declaree' ||
    norm === 'espece non precisee' ||
    norm === 'non precisee' ||
    norm === 'non renseignee' ||
    norm === 'autre' ||
    norm === 'custom' ||
    norm === 'unknown' ||
    norm === 'n a' ||
    norm === 'na' ||
    norm === 'null'
  ) {
    return true;
  }
  return norm.includes('inconnue') || norm.includes('inconnu') || norm.includes('non listee');
}

export function speciesNamesMatch(declared: unknown, detectedFr: unknown, detectedSci: unknown): boolean {
  const d = normalizeTaxonString(declared);
  if (!d) return false;
  const fr = normalizeTaxonString(detectedFr);
  const sci = normalizeTaxonString(detectedSci);
  if (d === fr || d === sci) return true;
  if (fr && (d.includes(fr) || fr.includes(d))) return true;
  if (sci && (d.includes(sci) || sci.includes(d))) return true;
  // Rapprochement par mot-clé principal significatif (>= 5 caractères, ex. "francolin", "tourterelle", "phacochere", "canard casque")
  const dTokens = d.split(' ').filter((t) => t.length >= 5);
  const fTokens = new Set([...fr.split(' '), ...sci.split(' ')].filter((t) => t.length >= 5));
  if (dTokens.length > 0 && dTokens.some((t) => fTokens.has(t))) return true;
  return false;
}

export async function ensureAiSpeciesTables(): Promise<void> {
  if (aiTablesReady) return;
  if (aiTablesInitPromise) return aiTablesInitPromise;

  aiTablesInitPromise = (async () => {
    try {
      await pg.query(`
        DO $$
        BEGIN
          PERFORM pg_advisory_xact_lock(73491234);
          CREATE TABLE IF NOT EXISTS ai_species_config (
            id INTEGER PRIMARY KEY DEFAULT 1,
            enabled BOOLEAN NOT NULL DEFAULT false,
            mode VARCHAR(32) NOT NULL DEFAULT 'vision_api',
            vision_provider VARCHAR(32) NOT NULL DEFAULT 'gemini',
            vision_model VARCHAR(120) NOT NULL DEFAULT 'gemini-2.5-flash',
            vision_base_url TEXT NOT NULL DEFAULT '',
            vision_api_key_enc TEXT,
            bioclip_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:8091',
            auto_analyze_on_submit BOOLEAN NOT NULL DEFAULT true,
            auto_analyze_unknown_only BOOLEAN NOT NULL DEFAULT false,
            min_confidence_pct INTEGER NOT NULL DEFAULT 60,
            hybrid_escalation_pct INTEGER NOT NULL DEFAULT 75,
            daily_quota_limit INTEGER NOT NULL DEFAULT 500,
            updated_by_user_id INTEGER,
            updated_by_name VARCHAR(150),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT ai_species_config_singleton CHECK (id = 1)
          );
          INSERT INTO ai_species_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

          CREATE TABLE IF NOT EXISTS prelevement_ai_analyses (
            id SERIAL PRIMARY KEY,
            record_source VARCHAR(20) NOT NULL,
            record_id INTEGER NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'completed',
            provider_used VARCHAR(60) NOT NULL DEFAULT '',
            model_used VARCHAR(120) NOT NULL DEFAULT '',
            declared_species_name VARCHAR(200),
            is_unknown_declared BOOLEAN NOT NULL DEFAULT false,
            primary_species_fr VARCHAR(200),
            primary_scientific_name VARCHAR(200),
            matched_espece_id INTEGER,
            matched_espece_nom VARCHAR(200),
            in_catalog BOOLEAN NOT NULL DEFAULT false,
            confidence_pct INTEGER NOT NULL DEFAULT 0,
            match_status VARCHAR(32) NOT NULL DEFAULT 'inconclusive',
            top3_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            reasoning_fr TEXT,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            error_message TEXT,
            triggered_by_user_id INTEGER,
            analyzed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (record_source, record_id)
          );
          CREATE INDEX IF NOT EXISTS idx_prelevement_ai_analyses_status ON prelevement_ai_analyses (match_status, analyzed_at DESC);
          CREATE INDEX IF NOT EXISTS idx_prelevement_ai_analyses_analyzed_at ON prelevement_ai_analyses (analyzed_at DESC);

          CREATE TABLE IF NOT EXISTS prelevement_correction_logs (
            id SERIAL PRIMARY KEY,
            record_source VARCHAR(20) NOT NULL,
            record_id INTEGER NOT NULL,
            hunter_id INTEGER,
            hunter_name VARCHAR(200),
            guide_id INTEGER,
            guide_name VARCHAR(200),
            permit_number VARCHAR(100),
            photo_name VARCHAR(255),
            original_species_name VARCHAR(200),
            original_scientific_name VARCHAR(200),
            original_quantity INTEGER,
            original_sex VARCHAR(40),
            original_hunting_date TIMESTAMPTZ,
            corrected_species_name VARCHAR(200),
            corrected_scientific_name VARCHAR(200),
            corrected_quantity INTEGER,
            corrected_sex VARCHAR(40),
            corrected_hunting_date TIMESTAMPTZ,
            ai_suggested_species_fr VARCHAR(200),
            ai_suggested_scientific_name VARCHAR(200),
            ai_confidence_pct INTEGER,
            ai_match_status VARCHAR(32),
            applied_ai_suggestion BOOLEAN NOT NULL DEFAULT false,
            correction_note TEXT,
            corrected_by_user_id INTEGER,
            corrected_by_name VARCHAR(180),
            corrected_by_role VARCHAR(60),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_prelevement_correction_logs_created ON prelevement_correction_logs (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_prelevement_correction_logs_record ON prelevement_correction_logs (record_source, record_id);

          ALTER TABLE ai_species_config ADD COLUMN IF NOT EXISTS custom_models_json JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS quarantine_cleared BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS quarantine_cleared_at TIMESTAMPTZ;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS quarantine_cleared_by INTEGER;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS invalid_category VARCHAR(48);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS invalid_label_fr VARCHAR(160);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS recapture_suspect BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS recapture_type VARCHAR(32);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS recapture_score_pct INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS recapture_reason_fr TEXT;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS image_sha256 VARCHAR(64);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS image_dhash VARCHAR(16);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS duplicate_of_source VARCHAR(20);
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS duplicate_of_id INTEGER;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS duplicate_distance INTEGER;
          ALTER TABLE prelevement_ai_analyses ADD COLUMN IF NOT EXISTS duplicate_warning_fr TEXT;
          CREATE INDEX IF NOT EXISTS idx_prelevement_ai_analyses_dhash ON prelevement_ai_analyses (image_dhash) WHERE image_dhash IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_prelevement_ai_analyses_sha256 ON prelevement_ai_analyses (image_sha256) WHERE image_sha256 IS NOT NULL;
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS region VARCHAR(120);
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS original_photo_data TEXT;
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS original_photo_mime VARCHAR(80);
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS corrected_photo_data TEXT;
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS corrected_photo_mime VARCHAR(80);
          ALTER TABLE prelevement_correction_logs ADD COLUMN IF NOT EXISTS original_ai_flag_status VARCHAR(32);

          -- Colonnes immuables de traçabilité photo d'origine (préserve la photo signalée même après remplacement via sablier ou édition)
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS initial_photo_data TEXT;
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS initial_photo_mime VARCHAR(80);
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS initial_photo_name VARCHAR(255);
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS initial_photo_flag_status VARCHAR(32);
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS initial_photo_archived_at TIMESTAMPTZ;
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS pending_photo_prev_data TEXT;
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS pending_photo_prev_mime VARCHAR(80);
          ALTER TABLE hunting_activities ADD COLUMN IF NOT EXISTS pending_photo_replaced BOOLEAN NOT NULL DEFAULT false;

          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS initial_photo_data TEXT;
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS initial_photo_mime VARCHAR(80);
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS initial_photo_name VARCHAR(255);
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS initial_photo_flag_status VARCHAR(32);
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS initial_photo_archived_at TIMESTAMPTZ;
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS pending_photo_prev_data TEXT;
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS pending_photo_prev_mime VARCHAR(80);
          ALTER TABLE declaration_especes ADD COLUMN IF NOT EXISTS pending_photo_replaced BOOLEAN NOT NULL DEFAULT false;

          CREATE TABLE IF NOT EXISTS ai_species_taxonomy (
            id SERIAL PRIMARY KEY,
            scientific_name VARCHAR(200) NOT NULL UNIQUE,
            french_name VARCHAR(200) NOT NULL,
            aliases TEXT,
            groupe VARCHAR(60) NOT NULL DEFAULT 'faune',
            taxon_class VARCHAR(80),
            taxon_order VARCHAR(80),
            taxon_family VARCHAR(100),
            source VARCHAR(32) NOT NULL DEFAULT 'manual',
            external_taxon_id VARCHAR(80),
            chassable BOOLEAN NOT NULL DEFAULT false,
            active BOOLEAN NOT NULL DEFAULT true,
            added_by_name VARCHAR(150),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_ai_species_taxonomy_active ON ai_species_taxonomy (active, scientific_name);
        END $$;
      `);
      aiTablesReady = true;
    } catch (err: any) {
      // Filet de sécurité supplémentaire si un autre nœud a créé les types simultanément
      if (err?.code === '23505' && String(err?.constraint_name || '').includes('pg_type_typname_nsp_index')) {
        aiTablesReady = true;
        return;
      }
      throw err;
    } finally {
      aiTablesInitPromise = null;
    }
  })();

  return aiTablesInitPromise;
}

interface InternalAiConfig {
  enabled: boolean;
  mode: AiSpeciesMode;
  visionProvider: AiVisionProvider;
  visionModel: string;
  visionBaseUrl: string;
  visionApiKey: string | null;
  bioclipUrl: string;
  autoAnalyzeOnSubmit: boolean;
  autoAnalyzeUnknownOnly: boolean;
  minConfidencePct: number;
  hybridEscalationPct: number;
  dailyQuotaLimit: number;
  customModels: StoredCustomAiModelEntry[];
  updatedAt: string | null;
  updatedByName: string | null;
}

function sanitizeCustomModels(
  raw: unknown,
  existingById?: Map<string, StoredCustomAiModelEntry>
): StoredCustomAiModelEntry[] {
  let list: any[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const seen = new Set<string>();
  const clean: StoredCustomAiModelEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim().slice(0, 64);
    const name = String(item.name || '').trim().slice(0, 120);
    const engineType = String(item.engineType || 'openai_compatible') as CustomAiEngineType;
    if (!id || !name || seen.has(id)) continue;
    if (!VALID_CUSTOM_ENGINE_TYPES.has(engineType)) continue;
    seen.add(id);

    const prev = existingById?.get(id);
    let apiKeyEnc: string | null = prev?.apiKeyEnc ?? null;
    if (typeof item.apiKeyEnc === 'string' && item.apiKeyEnc.includes(':')) {
      apiKeyEnc = item.apiKeyEnc;
    }
    if (item.clearApiKey === true) {
      apiKeyEnc = null;
    } else if (typeof item.apiKey === 'string' && item.apiKey.trim().length > 0) {
      apiKeyEnc = encryptAiSecret(item.apiKey.trim().slice(0, 500));
    }

    clean.push({
      id,
      name,
      engineType,
      modelId: String(item.modelId || '').trim().slice(0, 140),
      endpointUrl: String(item.endpointUrl || '').trim().slice(0, 400),
      apiKeyEnc,
      notes: item.notes ? String(item.notes).trim().slice(0, 240) : undefined,
    });
    if (clean.length >= 50) break;
  }
  return clean;
}

function toPublicCustomModels(stored: StoredCustomAiModelEntry[]): CustomAiModelEntry[] {
  return stored.map((m) => {
    const plain = decryptAiSecret(m.apiKeyEnc);
    return {
      id: m.id,
      name: m.name,
      engineType: m.engineType,
      modelId: m.modelId,
      endpointUrl: m.endpointUrl,
      hasApiKey: Boolean(plain),
      maskedApiKey: maskSecret(plain),
      notes: m.notes,
    };
  });
}

async function getInternalAiConfig(): Promise<InternalAiConfig> {
  await ensureAiSpeciesTables();
  const res = await pg.query(`SELECT * FROM ai_species_config WHERE id = 1 LIMIT 1`);
  const r = res.rows?.[0] || {};
  const decryptedKey = decryptAiSecret(r.vision_api_key_enc);
  return {
    enabled: Boolean(r.enabled),
    mode: (['vision_api', 'bioclip_local', 'hybrid'].includes(String(r.mode))
      ? String(r.mode)
      : 'vision_api') as AiSpeciesMode,
    visionProvider: (['gemini', 'openai', 'openai_compatible'].includes(String(r.vision_provider))
      ? String(r.vision_provider)
      : 'gemini') as AiVisionProvider,
    visionModel: String(r.vision_model || 'gemini-2.5-flash-lite'),
    visionBaseUrl: String(r.vision_base_url || ''),
    visionApiKey: decryptedKey,
    bioclipUrl: String(r.bioclip_url || 'http://127.0.0.1:8091').replace(/\/+$/, ''),
    autoAnalyzeOnSubmit: r.auto_analyze_on_submit !== false,
    autoAnalyzeUnknownOnly: Boolean(r.auto_analyze_unknown_only),
    minConfidencePct: Math.max(10, Math.min(99, Number(r.min_confidence_pct) || 60)),
    hybridEscalationPct: Math.max(30, Math.min(99, Number(r.hybrid_escalation_pct) || 75)),
    dailyQuotaLimit: Math.max(1, Math.min(50_000, Number(r.daily_quota_limit) || 500)),
    customModels: sanitizeCustomModels(r.custom_models_json),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
  };
}

export async function getAiSpeciesConfigPublic(): Promise<AiSpeciesConfigRow> {
  const cfg = await getInternalAiConfig();
  return {
    id: 1,
    enabled: cfg.enabled,
    mode: cfg.mode,
    visionProvider: cfg.visionProvider,
    visionModel: cfg.visionModel,
    visionBaseUrl: cfg.visionBaseUrl,
    hasVisionApiKey: Boolean(cfg.visionApiKey),
    maskedVisionApiKey: maskSecret(cfg.visionApiKey),
    bioclipUrl: cfg.bioclipUrl,
    autoAnalyzeOnSubmit: cfg.autoAnalyzeOnSubmit,
    autoAnalyzeUnknownOnly: cfg.autoAnalyzeUnknownOnly,
    minConfidencePct: cfg.minConfidencePct,
    hybridEscalationPct: cfg.hybridEscalationPct,
    dailyQuotaLimit: cfg.dailyQuotaLimit,
    customModels: toPublicCustomModels(cfg.customModels),
    updatedAt: cfg.updatedAt,
    updatedByName: cfg.updatedByName,
  };
}

export async function updateAiSpeciesConfig(
  patch: Partial<{
    enabled: boolean;
    mode: AiSpeciesMode;
    visionProvider: AiVisionProvider;
    visionModel: string;
    visionBaseUrl: string;
    visionApiKey: string;
    clearVisionApiKey: boolean;
    useCustomModelKeyId: string;
    bioclipUrl: string;
    autoAnalyzeOnSubmit: boolean;
    autoAnalyzeUnknownOnly: boolean;
    minConfidencePct: number;
    hybridEscalationPct: number;
    dailyQuotaLimit: number;
    customModels: unknown;
  }>,
  actor?: { id?: number | null; name?: string | null }
): Promise<AiSpeciesConfigRow> {
  const current = await getInternalAiConfig();
  const existingModelsById = new Map(current.customModels.map((m) => [m.id, m]));
  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled;
  const nextMode: AiSpeciesMode =
    patch.mode && ['vision_api', 'bioclip_local', 'hybrid'].includes(patch.mode)
      ? patch.mode
      : current.mode;
  const nextProvider: AiVisionProvider =
    patch.visionProvider && ['gemini', 'openai', 'openai_compatible'].includes(patch.visionProvider)
      ? patch.visionProvider
      : current.visionProvider;
  const nextModel =
    typeof patch.visionModel === 'string' && patch.visionModel.trim()
      ? patch.visionModel.trim().slice(0, 120)
      : current.visionModel;
  const nextBaseUrl =
    typeof patch.visionBaseUrl === 'string' ? patch.visionBaseUrl.trim().slice(0, 400) : current.visionBaseUrl;
  const nextBioclipUrl =
    typeof patch.bioclipUrl === 'string' && patch.bioclipUrl.trim()
      ? patch.bioclipUrl.trim().replace(/\/+$/, '').slice(0, 400)
      : current.bioclipUrl;
  const nextAutoSubmit =
    patch.autoAnalyzeOnSubmit !== undefined ? Boolean(patch.autoAnalyzeOnSubmit) : current.autoAnalyzeOnSubmit;
  const nextUnknownOnly =
    patch.autoAnalyzeUnknownOnly !== undefined ? Boolean(patch.autoAnalyzeUnknownOnly) : current.autoAnalyzeUnknownOnly;
  const nextMinConf =
    patch.minConfidencePct !== undefined && Number.isFinite(Number(patch.minConfidencePct))
      ? Math.max(10, Math.min(99, Math.round(Number(patch.minConfidencePct))))
      : current.minConfidencePct;
  const nextHybridEsc =
    patch.hybridEscalationPct !== undefined && Number.isFinite(Number(patch.hybridEscalationPct))
      ? Math.max(30, Math.min(99, Math.round(Number(patch.hybridEscalationPct))))
      : current.hybridEscalationPct;
  const nextQuota =
    patch.dailyQuotaLimit !== undefined && Number.isFinite(Number(patch.dailyQuotaLimit))
      ? Math.max(1, Math.min(50_000, Math.round(Number(patch.dailyQuotaLimit))))
      : current.dailyQuotaLimit;
  const nextCustomModels =
    patch.customModels !== undefined
      ? sanitizeCustomModels(patch.customModels, existingModelsById)
      : current.customModels;

  let encKeyUpdateSql = '';
  const params: any[] = [
    nextEnabled,
    nextMode,
    nextProvider,
    nextModel,
    nextBaseUrl,
    nextBioclipUrl,
    nextAutoSubmit,
    nextUnknownOnly,
    nextMinConf,
    nextHybridEsc,
    nextQuota,
    actor?.id ?? null,
    actor?.name ?? null,
    JSON.stringify(nextCustomModels),
  ];

  if (patch.clearVisionApiKey) {
    encKeyUpdateSql = ', vision_api_key_enc = NULL';
  } else if (typeof patch.visionApiKey === 'string' && patch.visionApiKey.trim().length > 0) {
    params.push(encryptAiSecret(patch.visionApiKey.trim()));
    encKeyUpdateSql = `, vision_api_key_enc = $${params.length}`;
  } else if (typeof patch.useCustomModelKeyId === 'string' && patch.useCustomModelKeyId.trim()) {
    const picked = nextCustomModels.find((m) => m.id === patch.useCustomModelKeyId?.trim());
    if (picked?.apiKeyEnc) {
      params.push(picked.apiKeyEnc);
      encKeyUpdateSql = `, vision_api_key_enc = $${params.length}`;
    }
  }

  await pg.query(
    `
      UPDATE ai_species_config
      SET
        enabled = $1,
        mode = $2,
        vision_provider = $3,
        vision_model = $4,
        vision_base_url = $5,
        bioclip_url = $6,
        auto_analyze_on_submit = $7,
        auto_analyze_unknown_only = $8,
        min_confidence_pct = $9,
        hybrid_escalation_pct = $10,
        daily_quota_limit = $11,
        updated_by_user_id = $12,
        updated_by_name = $13,
        custom_models_json = $14::jsonb,
        updated_at = NOW()
        ${encKeyUpdateSql}
      WHERE id = 1
    `,
    params
  );

  return getAiSpeciesConfigPublic();
}

async function loadMergedSpeciesCatalog(): Promise<CatalogSpeciesEntry[]> {
  await ensureAiSpeciesTables().catch(() => {});
  let dbRows: any[] = [];
  let customTaxonomyRows: any[] = [];
  try {
    const [res, taxRes] = await Promise.all([
      pg.query(`SELECT id, nom, nom_scientifique, groupe, chassable FROM especes ORDER BY id ASC`),
      pg
        .query(
          `SELECT scientific_name, french_name, groupe, taxon_family, taxon_class, chassable
           FROM ai_species_taxonomy
           WHERE active = true
           ORDER BY french_name ASC`
        )
        .catch(() => ({ rows: [] })),
    ]);
    dbRows = res.rows || [];
    customTaxonomyRows = taxRes.rows || [];
  } catch {
    dbRows = [];
    customTaxonomyRows = [];
  }

  const merged: CatalogSpeciesEntry[] = [];
  const seenSci = new Set<string>();
  const seenNom = new Set<string>();

  for (const r of dbRows) {
    const nom = String(r.nom || '').trim();
    const sci = String(r.nom_scientifique || '').trim();
    if (!nom) continue;
    merged.push({
      id: Number(r.id),
      nom,
      scientificName: sci,
      groupe: String(r.groupe || 'chasse'),
      chassable: r.chassable !== false,
      inCatalog: true,
    });
    if (sci) seenSci.add(normalizeTaxonString(sci));
    seenNom.add(normalizeTaxonString(nom));
  }

  for (const t of customTaxonomyRows) {
    const nom = String(t.french_name || '').trim();
    const sci = String(t.scientific_name || '').trim();
    if (!sci && !nom) continue;
    const normSci = normalizeTaxonString(sci);
    const normNom = normalizeTaxonString(nom);
    if ((normSci && seenSci.has(normSci)) || (normNom && seenNom.has(normNom))) continue;
    merged.push({
      id: null,
      nom: nom || sci,
      scientificName: sci || nom,
      groupe: String(t.groupe || 'faune'),
      chassable: Boolean(t.chassable),
      inCatalog: false,
      taxonFamily: t.taxon_family ? String(t.taxon_family) : null,
      taxonClass: t.taxon_class ? String(t.taxon_class) : null,
    });
    if (normSci) seenSci.add(normSci);
    if (normNom) seenNom.add(normNom);
  }

  for (const ref of SENEGAL_REFERENCE_FAUNA) {
    const normSci = normalizeTaxonString(ref.scientificName);
    const normNom = normalizeTaxonString(ref.nom);
    if (seenSci.has(normSci) || seenNom.has(normNom)) continue;
    merged.push({
      id: null,
      nom: ref.nom,
      scientificName: ref.scientificName,
      groupe: ref.groupe,
      chassable: ref.chassable,
      inCatalog: false,
    });
  }

  return merged;
}

function matchCatalogSpecies(
  speciesFr: string,
  scientificName: string,
  catalog: CatalogSpeciesEntry[]
): CatalogSpeciesEntry | null {
  const normSci = normalizeTaxonString(scientificName);
  const normFr = normalizeTaxonString(speciesFr);
  const dbOnly = catalog.filter((c) => c.inCatalog && c.id != null);

  if (normSci) {
    const exactSci = dbOnly.find((c) => c.scientificName && normalizeTaxonString(c.scientificName) === normSci);
    if (exactSci) return exactSci;
  }
  if (normFr) {
    const exactFr = dbOnly.find((c) => normalizeTaxonString(c.nom) === normFr);
    if (exactFr) return exactFr;
    const partialFr = dbOnly.find((c) => {
      const cn = normalizeTaxonString(c.nom);
      return cn.length >= 4 && (normFr.includes(cn) || cn.includes(normFr));
    });
    if (partialFr) return partialFr;
  }
  return null;
}

interface RawAiClassification {
  providerUsed: string;
  modelUsed: string;
  hasAnimal: boolean;
  isFraudOrScreen?: boolean;
  invalidCategory?: string | null;
  invalidLabelFr?: string | null;
  invalidConfidencePct?: number | null;
  primarySpeciesFr: string;
  primaryScientificName: string;
  confidencePct: number;
  reasoningFr: string;
  top3: Array<{ speciesFr: string; scientificName: string; confidencePct: number }>;
  imageDhash?: string | null;
  recaptureSuspect?: boolean;
  recaptureType?: string | null;
  recaptureScorePct?: number;
  recaptureReasonFr?: string | null;
  moireScorePct?: number;
}

function buildVisionPrompt(catalog: CatalogSpeciesEntry[], declaredSpeciesName: string | null): string {
  const catalogList = catalog
    .filter((c) => c.inCatalog)
    .map((c) => `- ${c.nom}${c.scientificName ? ` (${c.scientificName})` : ''} [${c.groupe}]`)
    .join('\n');

  return [
    "Tu es un expert ornithologue, mammalogiste et analyste anti-fraude photographique pour l'administration des Eaux et Forêts du Sénégal (SCODI).",
    "Analyse la photo jointe en vérifiant D ABORD deux points essentiels : (A) s il s agit réellement d un animal sauvage ou gibier, et (B) s il s agit d une VRAIE photo terrain directe ou d une PHOTO PAR INTERPOSITION (photo d un écran de téléphone/PC/TV ou photo d une image imprimée sur papier/livre/magazine).",
    declaredSpeciesName && !isUnknownSpeciesName(declaredSpeciesName)
      ? `Espèce déclarée par le déclarant (à vérifier objectivement sans biais) : "${declaredSpeciesName}".`
      : 'Le déclarant a indiqué "Espèce inconnue / non listée" : propose directement l espèce exacte observée.',
    'Catalogue officiel des espèces chassables enregistrées dans SCODI :',
    catalogList || '(catalogue non renseigné)',
    'Règles strictes :',
    '1. Contrôle anti-objet, anti-flore, anti-animal domestique et anti-humain : si la photo montre un humain / selfie sans gibier, un animal domestique ou d élevage (chien, chat, mouton, chèvre, vache, cheval, âne, chameau, poule domestique, coq, porc d élevage), un arbre / plante / végétation sans animal, un objet (téléphone, chaise, voiture, mur, vêtement, nourriture), un document ou un paysage vide/flou sans faune sauvage -> mets impérativement has_animal = false, is_fraud_or_screen = true si objet/humain/document, invalid_category ("domestic_animal" | "flora_vegetation" | "human" | "object" | "screen_or_document" | "empty_scene") et invalid_label_fr explicite + invalid_confidence_pct (60-99) + top3 = [].',
    "2. Contrôle anti-interposition (très important) : inspecte attentivement les bords, reflets, grille de pixels RGB, effet moiré, barre de statut téléphone (heure/batterie), interface Galerie/WhatsApp/Google Images, bordures d écran, bords blancs de papier, plis ou grain d encre. Si la photo est manifestement prise d un écran ou d une photo imprimée sur papier -> mets has_animal = false, is_fraud_or_screen = true, invalid_category = \"recapture_screen\" (ou \"recapture_print\"), invalid_label_fr = \"Photo d'écran détectée (interposition)\" (ou \"Photo imprimée / papier détectée (interposition)\"), recapture_suspect = true, recapture_type = \"recapture_screen\" ou \"recapture_print\", recapture_score_pct (75-99) et top3 = []. Si tu observes seulement un doute modéré d écran ou de papier sans certitude absolue -> identifie l espèce mais mets recapture_suspect = true, recapture_type, recapture_score_pct (50-74) et recapture_reason_fr.",
    '3. Si un animal sauvage authentique est visible et correspond au catalogue ci-dessus, utilise son nom français exact et son nom scientifique latin exact.',
    '4. Si l espèce animale réelle n est PAS dans le catalogue (ex. espèce protégée ou autre faune), identifie quand même la vraie espèce biologique (nom français officiel et nom scientifique latin exact).',
    '5. Réponds UNIQUEMENT en JSON valide (sans markdown, sans tiret long) avec exactement ce format :',
    '{"has_animal": true, "is_fraud_or_screen": false, "invalid_category": null, "invalid_label_fr": null, "recapture_suspect": false, "recapture_type": null, "recapture_score_pct": 0, "recapture_reason_fr": null, "primary_species_fr": "Nom français", "primary_scientific_name": "Genus species", "confidence_pct": 88, "reasoning_fr": "Justification visuelle concise en 1 phrase en français.", "top3": [{"species_fr": "Nom 1", "scientific_name": "Genus species", "confidence_pct": 88}]}',
  ].join('\n');
}

function extractJsonObjectFromText(rawText: string): any {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('Réponse IA non structurée (JSON introuvable).');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function normalizeRawJsonResult(
  parsed: any,
  providerUsed: string,
  modelUsed: string
): RawAiClassification {
  const hasAnimal = parsed?.has_animal !== false;
  const isFraudOrScreen = Boolean(parsed?.is_fraud_or_screen);
  const invalidCategory = parsed?.invalid_category ? String(parsed.invalid_category).trim() : null;
  const invalidLabelFr = parsed?.invalid_label_fr ? String(parsed.invalid_label_fr).trim() : null;
  const rawInvalidConf = Number(parsed?.invalid_confidence_pct ?? parsed?.invalidConfidencePct ?? parsed?.recapture_score_pct ?? 0);
  const invalidConfidencePct = Number.isFinite(rawInvalidConf) && rawInvalidConf > 0
    ? Math.max(0, Math.min(100, Math.round(rawInvalidConf)))
    : null;
  const rawTop3 = Array.isArray(parsed?.top3) ? parsed.top3 : [];
  const top3 = rawTop3
    .slice(0, 3)
    .map((item: any) => ({
      speciesFr: String(item?.species_fr || item?.speciesFr || '').trim(),
      scientificName: String(item?.scientific_name || item?.scientificName || '').trim(),
      confidencePct: Math.max(0, Math.min(100, Math.round(Number(item?.confidence_pct ?? item?.confidencePct ?? 0)))),
    }))
    .filter((item: any) => item.speciesFr || item.scientificName);

  const primarySpeciesFr = String(
    parsed?.primary_species_fr || parsed?.primarySpeciesFr || top3[0]?.speciesFr || ''
  ).trim();
  const primaryScientificName = String(
    parsed?.primary_scientific_name || parsed?.primaryScientificName || top3[0]?.scientificName || ''
  ).trim();
  const confidencePct = Math.max(
    0,
    Math.min(100, Math.round(Number(parsed?.confidence_pct ?? parsed?.confidencePct ?? top3[0]?.confidencePct ?? 0)))
  );
  const reasoningFr = String(parsed?.reasoning_fr || parsed?.reasoningFr || '').trim();

  if (top3.length === 0 && (primarySpeciesFr || primaryScientificName)) {
    top3.push({ speciesFr: primarySpeciesFr, scientificName: primaryScientificName, confidencePct });
  }

  const imageDhash =
    typeof parsed?.image_dhash === 'string' && /^[0-9a-f]{16}$/i.test(parsed.image_dhash.trim())
      ? parsed.image_dhash.trim().toLowerCase()
      : null;
  const recaptureSuspect = Boolean(parsed?.recapture_suspect) || invalidCategory === 'recapture_screen' || invalidCategory === 'recapture_print';
  const recaptureType = parsed?.recapture_type
    ? String(parsed.recapture_type).trim()
    : invalidCategory === 'recapture_screen' || invalidCategory === 'recapture_print'
      ? invalidCategory
      : null;
  const recaptureScorePct = Math.max(
    0,
    Math.min(100, Math.round(Number(parsed?.recapture_score_pct ?? 0) || 0))
  );
  const recaptureReasonFr = parsed?.recapture_reason_fr ? String(parsed.recapture_reason_fr).trim() : null;
  const moireScorePct = Math.max(0, Math.min(100, Math.round(Number(parsed?.moire_score_pct ?? 0) || 0)));

  return {
    providerUsed,
    modelUsed,
    hasAnimal,
    isFraudOrScreen,
    invalidCategory,
    invalidLabelFr,
    invalidConfidencePct,
    primarySpeciesFr: hasAnimal ? primarySpeciesFr : '',
    primaryScientificName: hasAnimal ? primaryScientificName : '',
    confidencePct: hasAnimal ? confidencePct : 0,
    reasoningFr,
    top3: hasAnimal ? top3 : [],
    imageDhash,
    recaptureSuspect,
    recaptureType,
    recaptureScorePct,
    recaptureReasonFr,
    moireScorePct,
  };
}

function formatFetchError(err: any, targetLabel: string, targetUrl: string): string {
  if (err?.name === 'AbortError') {
    return `${targetLabel} : délai dépassé (timeout) sur ${targetUrl}.`;
  }
  const causeCode = err?.cause?.code || err?.code || '';
  const causeMsg = err?.cause?.message || err?.message || 'Erreur réseau';
  if (causeCode === 'ECONNREFUSED') {
    return `${targetLabel} injoignable sur ${targetUrl} (service non démarré - ECONNREFUSED).`;
  }
  return `${targetLabel} inaccessible sur ${targetUrl} (${causeCode || causeMsg}).`;
}

async function runVisionApiClassification(
  cfg: InternalAiConfig,
  imageBuffer: Buffer,
  imageMime: string,
  catalog: CatalogSpeciesEntry[],
  declaredSpeciesName: string | null
): Promise<RawAiClassification> {
  const apiKey = cfg.visionApiKey;
  if (!apiKey && cfg.visionProvider !== 'openai_compatible') {
    throw new Error('Clé API Vision non configurée dans le SuperAdmin.');
  }
  const prompt = buildVisionPrompt(catalog, declaredSpeciesName);
  const b64 = imageBuffer.toString('base64');
  const safeMime = /^image\/[a-z0-9.+-]+$/i.test(imageMime) ? imageMime : 'image/webp';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    if (cfg.visionProvider === 'gemini') {
      const requestedModel = cfg.visionModel || 'gemini-2.5-flash-lite';
      const baseUrl = (cfg.visionBaseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      const callGeminiModel = async (targetModel: string) => {
        const url = `${baseUrl}/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey || '')}`;
        try {
          return await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: prompt },
                    { inline_data: { mime_type: safeMime, data: b64 } },
                  ],
                },
              ],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json',
              },
            }),
            signal: controller.signal,
          });
        } catch (err: any) {
          throw new Error(formatFetchError(err, 'API Gemini Vision', baseUrl));
        }
      };

      let activeModel = requestedModel;
      let resp = await callGeminiModel(activeModel);
      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => '');
        // Auto-récupération sur HTTP 404 (modèle retiré par Google, ex. gemini-2.5-flash-lite -> gemini-3.5-flash-lite)
        if (resp.status === 404 && /no longer available|not found|update your code/i.test(errTxt)) {
          const candidates: string[] = [];
          const pushCandidate = (m?: string | null) => {
            const clean = String(m || '').replace(/^models\//i, '').trim();
            if (clean && clean !== activeModel && !candidates.includes(clean)) {
              candidates.push(clean);
            }
          };

          // 1. Extraire le modèle explicitement recommandé par Google dans le message d'erreur
          const suggestedMatches = errTxt.match(/models\/(gemini-[a-z0-9._-]+)/gi) || [];
          for (const rawMatch of suggestedMatches) {
            pushCandidate(rawMatch);
          }

          // 2. Candidats Gemini Flash récents connus
          for (const known of ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']) {
            pushCandidate(known);
          }

          // 3. Découverte dynamique en direct via GET /v1beta/models si besoin
          try {
            const listResp = await fetch(`${baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey || '')}`, {
              signal: controller.signal,
            });
            if (listResp.ok) {
              const listJson: any = await listResp.json().catch(() => ({}));
              const liveModels: any[] = Array.isArray(listJson?.models) ? listJson.models : [];
              const preferredLive = liveModels
                .filter(
                  (m) =>
                    Array.isArray(m?.supportedGenerationMethods) &&
                    m.supportedGenerationMethods.includes('generateContent') &&
                    /gemini.*flash/i.test(String(m?.name || ''))
                )
                .map((m) => String(m.name || '').replace(/^models\//i, ''))
                .sort((a, b) => b.localeCompare(a));
              for (const liveId of preferredLive.slice(0, 4)) {
                pushCandidate(liveId);
              }
            }
          } catch {}

          let recovered = false;
          let lastRetryErr = errTxt;
          for (const fallbackModel of candidates.slice(0, 4)) {
            const retryResp = await callGeminiModel(fallbackModel);
            if (retryResp.ok) {
              activeModel = fallbackModel;
              resp = retryResp;
              recovered = true;
              break;
            }
            lastRetryErr = await retryResp.text().catch(() => lastRetryErr);
          }
          if (!recovered) {
            throw new Error(`Gemini HTTP ${resp.status}: ${lastRetryErr.slice(0, 220)}`);
          }
        } else {
          throw new Error(`Gemini HTTP ${resp.status}: ${errTxt.slice(0, 220)}`);
        }
      }
      const data: any = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = extractJsonObjectFromText(text);
      return normalizeRawJsonResult(parsed, 'gemini', activeModel);
    }

    // OpenAI ou fournisseur compatible OpenAI (OpenRouter, Groq, Ollama /v1/chat/completions)
    const model = cfg.visionModel || 'gpt-4o-mini';
    const baseUrl = (
      cfg.visionBaseUrl ||
      (cfg.visionProvider === 'openai' ? 'https://api.openai.com/v1' : 'http://127.0.0.1:11434/v1')
    ).replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    let resp: globalThis.Response;
    try {
      resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${safeMime};base64,${b64}` } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });
    } catch (err: any) {
      throw new Error(formatFetchError(err, `API Vision (${cfg.visionProvider})`, baseUrl));
    }
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      throw new Error(`Vision API HTTP ${resp.status}: ${errTxt.slice(0, 220)}`);
    }
    const data: any = await resp.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = extractJsonObjectFromText(content);
    return normalizeRawJsonResult(parsed, cfg.visionProvider, model);
  } finally {
    clearTimeout(timeout);
  }
}

async function runBioclipLocalClassification(
  cfg: InternalAiConfig,
  imageBuffer: Buffer,
  imageMime: string,
  catalog: CatalogSpeciesEntry[]
): Promise<RawAiClassification> {
  const endpoint = `${cfg.bioclipUrl.replace(/\/+$/, '')}/classify`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    let resp: globalThis.Response;
    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.BIOCLIP_INTERNAL_TOKEN
            ? { 'X-Scodi-Internal-Key': process.env.BIOCLIP_INTERNAL_TOKEN }
            : {}),
        },
        body: JSON.stringify({
          image_base64: imageBuffer.toString('base64'),
          image_mime: imageMime,
          include_negative_classes: true,
          candidates: catalog.map((c) => ({
            espece_id: c.id,
            species_fr: c.nom,
            scientific_name: c.scientificName || c.nom,
            groupe: c.groupe,
            taxon_family: c.taxonFamily ?? null,
            taxon_class: c.taxonClass ?? null,
          })),
        }),
        signal: controller.signal,
      });
    } catch (err: any) {
      throw new Error(
        `${formatFetchError(err, 'Service BioCLIP local', cfg.bioclipUrl)} Démarrez deploy/bioclip-service ou basculez sur API Vision (Gemini / OpenAI).`
      );
    }
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      throw new Error(`BioCLIP HTTP ${resp.status}: ${errTxt.slice(0, 200)}`);
    }
    const data: any = await resp.json();
    return normalizeRawJsonResult(data, 'bioclip_local', String(data?.model || 'bioclip-vit-b16'));
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchDhashFromBioclipLocal(cfg: InternalAiConfig, imageBuffer: Buffer): Promise<string | null> {
  if (!cfg.bioclipUrl) return null;
  const endpoint = `${cfg.bioclipUrl.replace(/\/+$/, '')}/dhash`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1800);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.BIOCLIP_INTERNAL_TOKEN
          ? { 'X-Scodi-Internal-Key': process.env.BIOCLIP_INTERNAL_TOKEN }
          : {}),
      },
      body: JSON.stringify({ image_base64: imageBuffer.toString('base64') }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data: any = await resp.json().catch(() => null);
    const hash = typeof data?.image_dhash === 'string' ? data.image_dhash.trim().toLowerCase() : '';
    return /^[0-9a-f]{16}$/.test(hash) ? hash : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function hammingDistanceHex64(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return 64;
  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let dist = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    dist += 1;
  }
  return dist;
}

export interface DuplicatePhotoMatch {
  recordSource: 'activity' | 'declaration';
  recordId: number;
  distance: number;
  similarityPct: number;
  warningFr: string;
}

async function findDuplicatePrelevementPhoto(
  imageSha256: string,
  imageDhash: string | null,
  opts?: {
    exclude?: { recordSource: 'activity' | 'declaration'; recordId: number };
    hunterId?: number | null;
    declaredSpeciesName?: string | null;
  }
): Promise<DuplicatePhotoMatch | null> {
  try {
    await ensureAiSpeciesTables();
    const exclude = opts?.exclude;
    const excludeClause = exclude
      ? `NOT (record_source = $1 AND record_id = $2)`
      : `TRUE`;
    const baseParams: any[] = exclude ? [exclude.recordSource, exclude.recordId] : [];

    // 1. Correspondance binaire exacte (SHA-256)
    const exactRes = await pg.query(
      `
        SELECT record_source, record_id, declared_species_name, analyzed_at
        FROM prelevement_ai_analyses
        WHERE image_sha256 = $${baseParams.length + 1}
          AND ${excludeClause}
        ORDER BY analyzed_at ASC
        LIMIT 1
      `,
      [...baseParams, imageSha256]
    );
    let matchedRow: any = exactRes.rows?.[0] || null;
    let bestDist = 0;

    // 2. Correspondance perceptuelle tolérante au recadrage / recompression (dHash Hamming <= 6 / 64 bits)
    if (!matchedRow && imageDhash) {
      const candRes = await pg.query(
        `
          SELECT record_source, record_id, image_dhash, declared_species_name, analyzed_at
          FROM prelevement_ai_analyses
          WHERE image_dhash IS NOT NULL
            AND ${excludeClause}
          ORDER BY analyzed_at DESC
          LIMIT 5000
        `,
        baseParams
      );
      bestDist = 65;
      for (const cand of candRes.rows || []) {
        const d = hammingDistanceHex64(imageDhash, String(cand.image_dhash || ''));
        if (d <= 6 && d < bestDist) {
          bestDist = d;
          matchedRow = cand;
          if (d === 0) break;
        }
      }
    }

    if (!matchedRow) return null;

    const mSource: 'activity' | 'declaration' =
      matchedRow.record_source === 'declaration' ? 'declaration' : 'activity';
    const mId = Number(matchedRow.record_id);
    const similarityPct = Math.round(((64 - bestDist) / 64) * 100);

    // Enrichir avec chasseur / espèce / date et exclure le cas légitime d'une photo épinglée
    // réutilisée par le MÊME chasseur pour la MÊME espèce (carnet personnalisé).
    let metaSuffix = '';
    try {
      const detailRes =
        mSource === 'activity'
          ? await pg.query(
              `
                SELECT ha.hunter_id,
                       ha.species_name AS sp_name,
                       ha.hunting_date AS dt,
                       COALESCE(NULLIF(TRIM(CONCAT(h.first_name, ' ', h.last_name)), ''), '') AS hunter_name
                FROM hunting_activities ha
                LEFT JOIN hunters h ON h.id = ha.hunter_id
                WHERE ha.id = $1
                LIMIT 1
              `,
              [mId]
            )
          : await pg.query(
              `
                SELECT de.hunter_id,
                       de.nom_espece AS sp_name,
                       de.date_declaration AS dt,
                       COALESCE(NULLIF(TRIM(CONCAT(h.first_name, ' ', h.last_name)), ''), '') AS hunter_name
                FROM declaration_especes de
                LEFT JOIN hunters h ON h.id = de.hunter_id
                WHERE de.id = $1
                LIMIT 1
              `,
              [mId]
            );
      const det = detailRes.rows?.[0];
      const matchedHunterId = det?.hunter_id != null ? Number(det.hunter_id) : null;
      const matchedSpName = det?.sp_name ? String(det.sp_name).trim() : String(matchedRow.declared_species_name || '');
      const sameHunter =
        opts?.hunterId != null &&
        matchedHunterId != null &&
        Number(opts.hunterId) === matchedHunterId;
      const sameSpecies =
        (isUnknownSpeciesName(opts?.declaredSpeciesName) && isUnknownSpeciesName(matchedSpName)) ||
        speciesNamesMatch(opts?.declaredSpeciesName, matchedSpName, '');
      // Même chasseur + même espèce => réutilisation légitime d'une espèce épinglée au carnet
      if (sameHunter && sameSpecies) {
        return null;
      }

      const dtStr = det?.dt ? new Date(det.dt).toLocaleDateString('fr-FR') : '';
      const hName = det?.hunter_name ? String(det.hunter_name).trim() : '';
      const parts = [dtStr, hName].filter(Boolean);
      if (parts.length > 0) metaSuffix = ` (${parts.join(' - ')})`;
    } catch {}

    const warningFr =
      bestDist === 0
        ? `Doublon photo détecté : image identique déjà utilisée sur le prélèvement #${mId}${metaSuffix}.`
        : `Doublon visuel détecté (similarité ${similarityPct} %) : photo quasi-identique déjà utilisée sur le prélèvement #${mId}${metaSuffix}.`;

    return {
      recordSource: mSource,
      recordId: mId,
      distance: bestDist,
      similarityPct,
      warningFr,
    };
  } catch (err: any) {
    console.warn('[speciesAiService] Vérification doublon dHash ignorée:', err?.message || err);
    return null;
  }
}

function finalizeClassification(
  raw: RawAiClassification,
  catalog: CatalogSpeciesEntry[],
  declaredSpeciesName: string | null,
  minConfidencePct: number
): {
  providerUsed: string;
  modelUsed: string;
  isUnknownDeclared: boolean;
  primarySpeciesFr: string | null;
  primaryScientificName: string | null;
  matchedEspeceId: number | null;
  matchedEspeceNom: string | null;
  inCatalog: boolean;
  confidencePct: number;
  matchStatus: AiMatchStatus;
  invalidCategory: string | null;
  invalidLabelFr: string | null;
  invalidConfidencePct: number | null;
  recaptureSuspect: boolean;
  recaptureType: string | null;
  recaptureScorePct: number;
  recaptureReasonFr: string | null;
  moireScorePct: number;
  imageDhash: string | null;
  top3: AiSpeciesCandidatePrediction[];
  reasoningFr: string;
} {
  const isUnknownDeclared = isUnknownSpeciesName(declaredSpeciesName);
  const top3: AiSpeciesCandidatePrediction[] = raw.top3.map((item) => {
    const matched = matchCatalogSpecies(item.speciesFr, item.scientificName, catalog);
    return {
      speciesFr: item.speciesFr || matched?.nom || 'Espèce non identifiée',
      scientificName: item.scientificName || matched?.scientificName || '',
      confidencePct: item.confidencePct,
      matchedEspeceId: matched?.id ?? null,
      matchedEspeceNom: matched?.nom ?? null,
      inCatalog: Boolean(matched?.inCatalog),
    };
  });

  const primaryMatched = matchCatalogSpecies(raw.primarySpeciesFr, raw.primaryScientificName, catalog);
  const primarySpeciesFr = raw.primarySpeciesFr || primaryMatched?.nom || null;
  const primaryScientificName = raw.primaryScientificName || primaryMatched?.scientificName || null;

  let matchStatus: AiMatchStatus = 'inconclusive';
  if (!raw.hasAnimal || raw.isFraudOrScreen) {
    matchStatus = 'no_animal';
  } else if (raw.confidencePct < minConfidencePct || !primarySpeciesFr) {
    matchStatus = 'inconclusive';
  } else if (isUnknownDeclared) {
    matchStatus = 'unknown_identified';
  } else if (
    speciesNamesMatch(declaredSpeciesName, primarySpeciesFr, primaryScientificName) ||
    (primaryMatched && speciesNamesMatch(declaredSpeciesName, primaryMatched.nom, primaryMatched.scientificName))
  ) {
    matchStatus = 'match';
  } else {
    matchStatus = 'mismatch';
  }

  let reasoningFr = raw.reasoningFr;
  if (!reasoningFr) {
    if (matchStatus === 'no_animal') {
      reasoningFr = raw.invalidLabelFr
        ? `Photo non conforme signalée : ${raw.invalidLabelFr} détecté - Aucun animal sauvage identifiable.`
        : 'Photo non conforme signalée : aucun animal sauvage identifiable (objet, humain, écran ou image vide).';
    } else if (matchStatus === 'unknown_identified') {
      reasoningFr = `Espèce déclarée comme inconnue : proposition ${primarySpeciesFr} (${primaryScientificName || 'taxon identifié'}) à ${raw.confidencePct} %.`;
    } else if (matchStatus === 'match') {
      reasoningFr = `Concordance visuelle confirmée avec la déclaration (${raw.confidencePct} %).`;
    } else if (matchStatus === 'mismatch') {
      reasoningFr = `Écart détecté : la photo correspond plutôt à ${primarySpeciesFr} (${raw.confidencePct} %).`;
    } else {
      reasoningFr = `Certitude insuffisante (${raw.confidencePct} % < seuil ${minConfidencePct} %) : vérification humaine requise.`;
    }
  }

  return {
    providerUsed: raw.providerUsed,
    modelUsed: raw.modelUsed,
    isUnknownDeclared,
    primarySpeciesFr: matchStatus === 'no_animal' ? null : primarySpeciesFr,
    primaryScientificName: matchStatus === 'no_animal' ? null : primaryScientificName,
    matchedEspeceId: matchStatus === 'no_animal' ? null : (primaryMatched?.id ?? null),
    matchedEspeceNom: matchStatus === 'no_animal' ? null : (primaryMatched?.nom ?? null),
    inCatalog: matchStatus === 'no_animal' ? false : Boolean(primaryMatched?.inCatalog),
    confidencePct: matchStatus === 'no_animal' ? 0 : raw.confidencePct,
    matchStatus,
    invalidCategory: raw.invalidCategory || null,
    invalidLabelFr: raw.invalidLabelFr || null,
    invalidConfidencePct: raw.invalidConfidencePct ?? null,
    recaptureSuspect: Boolean(raw.recaptureSuspect),
    recaptureType: raw.recaptureType || null,
    recaptureScorePct: Number(raw.recaptureScorePct || 0),
    recaptureReasonFr: raw.recaptureReasonFr || null,
    moireScorePct: Number(raw.moireScorePct || 0),
    imageDhash: raw.imageDhash || null,
    top3: matchStatus === 'no_animal' ? [] : top3,
    reasoningFr,
  };
}

export async function analyzePhotoBufferWithAi(
  imageBuffer: Buffer,
  imageMime: string,
  declaredSpeciesName: string | null,
  overrideCfg?: Partial<InternalAiConfig>,
  dedupOpts?: {
    skipDuplicateCheck?: boolean;
    exclude?: { recordSource: 'activity' | 'declaration'; recordId: number };
    hunterId?: number | null;
  }
) {
  const baseCfg = await getInternalAiConfig();
  const cfg: InternalAiConfig = { ...baseCfg, ...(overrideCfg || {}) };
  const catalog = await loadMergedSpeciesCatalog();
  const t0 = Date.now();
  const imageSha256 = crypto.createHash('sha256').update(imageBuffer).digest('hex');

  let raw: RawAiClassification;
  let capturedDhash: string | null = null;
  if (cfg.mode === 'bioclip_local') {
    raw = await runBioclipLocalClassification(cfg, imageBuffer, imageMime, catalog);
    capturedDhash = raw.imageDhash || null;
  } else if (cfg.mode === 'hybrid') {
    let bioclipRaw: RawAiClassification | null = null;
    try {
      bioclipRaw = await runBioclipLocalClassification(cfg, imageBuffer, imageMime, catalog);
      capturedDhash = bioclipRaw.imageDhash || null;
    } catch {
      bioclipRaw = null;
    }
    const prelim = bioclipRaw
      ? finalizeClassification(bioclipRaw, catalog, declaredSpeciesName, cfg.minConfidencePct)
      : null;
    // Escalader automatiquement vers API Vision si suspicion d'interposition (Couche 2)
    const needsRecaptureVerification = Boolean(bioclipRaw?.recaptureSuspect) && prelim?.matchStatus !== 'no_animal';
    const bioclipSufficient =
      bioclipRaw &&
      prelim &&
      !needsRecaptureVerification &&
      ((bioclipRaw.confidencePct >= cfg.hybridEscalationPct &&
        (prelim.matchStatus === 'match' || prelim.matchStatus === 'unknown_identified')) ||
        prelim.matchStatus === 'no_animal');

    if (bioclipSufficient && bioclipRaw) {
      raw = bioclipRaw;
    } else if (cfg.visionApiKey || cfg.visionProvider === 'openai_compatible') {
      raw = await runVisionApiClassification(cfg, imageBuffer, imageMime, catalog, declaredSpeciesName);
      raw.providerUsed = bioclipRaw ? `hybrid:${raw.providerUsed}` : raw.providerUsed;
      if (!raw.imageDhash && capturedDhash) raw.imageDhash = capturedDhash;
      // Conserver la suspicion locale si Vision n'a pas rejeté formellement mais BioCLIP avait détecté un moiré net
      if (!raw.recaptureSuspect && bioclipRaw?.recaptureSuspect && (bioclipRaw.moireScorePct || 0) >= 60) {
        raw.recaptureSuspect = true;
        raw.recaptureType = bioclipRaw.recaptureType || 'recapture_screen';
        raw.recaptureScorePct = bioclipRaw.recaptureScorePct || 60;
        raw.recaptureReasonFr = bioclipRaw.recaptureReasonFr || null;
        raw.moireScorePct = bioclipRaw.moireScorePct || 0;
      }
    } else if (bioclipRaw) {
      raw = bioclipRaw;
    } else {
      throw new Error('Ni BioCLIP local ni API Vision ne sont disponibles pour cette analyse.');
    }
  } else {
    try {
      raw = await runVisionApiClassification(cfg, imageBuffer, imageMime, catalog, declaredSpeciesName);
      if (!raw.imageDhash && !dedupOpts?.skipDuplicateCheck) {
        capturedDhash = await fetchDhashFromBioclipLocal(cfg, imageBuffer);
        if (capturedDhash) raw.imageDhash = capturedDhash;
      }
    } catch (visionErr) {
      // Repli automatique résilient sur BioCLIP local VPS si l'API Vision distante échoue (ex. quota ou modèle retiré)
      if (cfg.bioclipUrl) {
        try {
          raw = await runBioclipLocalClassification(cfg, imageBuffer, imageMime, catalog);
          raw.providerUsed = 'bioclip_local (repli)';
        } catch {
          throw visionErr;
        }
      } else {
        throw visionErr;
      }
    }
  }

  const finalized = finalizeClassification(raw, catalog, declaredSpeciesName, cfg.minConfidencePct);
  const duplicateMatch = dedupOpts?.skipDuplicateCheck
    ? null
    : await findDuplicatePrelevementPhoto(imageSha256, finalized.imageDhash, {
        exclude: dedupOpts?.exclude,
        hunterId: dedupOpts?.hunterId ?? null,
        declaredSpeciesName,
      });

  return {
    ...finalized,
    imageSha256: dedupOpts?.skipDuplicateCheck ? null : imageSha256,
    duplicateMatch,
    duplicateOfSource: duplicateMatch?.recordSource ?? null,
    duplicateOfId: duplicateMatch?.recordId ?? null,
    duplicateDistance: duplicateMatch?.distance ?? null,
    duplicateWarningFr: duplicateMatch?.warningFr ?? null,
    durationMs: Date.now() - t0,
  };
}

export async function testAiSpeciesConnection(override?: {
  mode?: AiSpeciesMode;
  visionProvider?: AiVisionProvider;
  visionModel?: string;
  visionBaseUrl?: string;
  visionApiKey?: string;
  bioclipUrl?: string;
}): Promise<{ ok: boolean; details: string; latencyMs: number; bioclipStatus?: string; visionStatus?: string }> {
  const baseCfg = await getInternalAiConfig();
  const cfg: InternalAiConfig = {
    ...baseCfg,
    mode: override?.mode || baseCfg.mode,
    visionProvider: override?.visionProvider || baseCfg.visionProvider,
    visionModel: override?.visionModel?.trim() || baseCfg.visionModel,
    visionBaseUrl: override?.visionBaseUrl !== undefined ? override.visionBaseUrl.trim() : baseCfg.visionBaseUrl,
    visionApiKey: override?.visionApiKey?.trim() ? override.visionApiKey.trim() : baseCfg.visionApiKey,
    bioclipUrl: override?.bioclipUrl?.trim() ? override.bioclipUrl.trim().replace(/\/+$/, '') : baseCfg.bioclipUrl,
  };

  const t0 = Date.now();
  let bioclipStatus: string | undefined;
  let visionStatus: string | undefined;

  if (cfg.mode === 'bioclip_local' || cfg.mode === 'hybrid') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(`${cfg.bioclipUrl}/health`, { signal: controller.signal });
      if (resp.ok) {
        const j: any = await resp.json().catch(() => ({}));
        bioclipStatus = `OK (${j?.model || 'BioCLIP'})`;
      } else {
        bioclipStatus = `Erreur HTTP ${resp.status}`;
      }
    } catch (err: any) {
      bioclipStatus = `Injoignable (${err?.message || 'timeout'})`;
    } finally {
      clearTimeout(timer);
    }
  }

  if (cfg.mode === 'vision_api' || cfg.mode === 'hybrid') {
    if (!cfg.visionApiKey && cfg.visionProvider !== 'openai_compatible') {
      visionStatus = 'Clé API manquante';
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        if (cfg.visionProvider === 'gemini') {
          const baseUrl = (cfg.visionBaseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
          const model = cfg.visionModel || 'gemini-2.5-flash-lite';
          // Tester un vrai appel minimal generateContent pour détecter un modèle retiré (404) au lieu d'un simple GET métadonnées
          const resp = await fetch(
            `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.visionApiKey || '')}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'ok' }] }],
                generationConfig: { maxOutputTokens: 4 },
              }),
              signal: controller.signal,
            }
          );
          if (resp.ok) {
            visionStatus = `OK (Gemini ${model})`;
          } else {
            const txt = await resp.text().catch(() => '');
            if (resp.status === 404 && /gemini-2\.5-flash-lite|no longer available/i.test(txt)) {
              visionStatus = `Modèle ${model} retiré par Google : utilisez gemini-2.5-flash-lite`;
            } else {
              visionStatus = `Erreur HTTP ${resp.status} ${txt.slice(0, 140)}`;
            }
          }
        } else {
          const baseUrl = (
            cfg.visionBaseUrl ||
            (cfg.visionProvider === 'openai' ? 'https://api.openai.com/v1' : 'http://127.0.0.1:11434/v1')
          ).replace(/\/+$/, '');
          const resp = await fetch(`${baseUrl}/models`, {
            headers: cfg.visionApiKey ? { Authorization: `Bearer ${cfg.visionApiKey}` } : {},
            signal: controller.signal,
          });
          if (resp.ok) {
            visionStatus = `OK (${cfg.visionProvider} / ${cfg.visionModel})`;
          } else {
            const txt = await resp.text().catch(() => '');
            visionStatus = `Erreur HTTP ${resp.status} ${txt.slice(0, 120)}`;
          }
        }
      } catch (err: any) {
        visionStatus = `Injoignable (${err?.message || 'timeout'})`;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const latencyMs = Date.now() - t0;
  const bioclipOk = bioclipStatus?.startsWith('OK');
  const visionOk = visionStatus?.startsWith('OK');
  const ok =
    cfg.mode === 'bioclip_local'
      ? Boolean(bioclipOk)
      : cfg.mode === 'vision_api'
        ? Boolean(visionOk)
        : Boolean(bioclipOk || visionOk);

  const parts: string[] = [];
  if (bioclipStatus) parts.push(`BioCLIP local : ${bioclipStatus}`);
  if (visionStatus) parts.push(`API Vision : ${visionStatus}`);
  return {
    ok,
    details: parts.join(' | ') || 'Aucune cible configurée',
    latencyMs,
    bioclipStatus,
    visionStatus,
  };
}

async function isDailyQuotaExceeded(limit: number): Promise<boolean> {
  const res = await pg.query(
    `SELECT COUNT(*)::int AS cnt FROM prelevement_ai_analyses WHERE analyzed_at >= CURRENT_DATE`
  );
  return Number(res.rows?.[0]?.cnt || 0) >= limit;
}

function mapAnalysisDbRow(r: any): PrelevementAiAnalysisRecord {
  let top3: AiSpeciesCandidatePrediction[] = [];
  try {
    const raw = typeof r.top3_json === 'string' ? JSON.parse(r.top3_json) : r.top3_json;
    if (Array.isArray(raw)) top3 = raw;
  } catch {
    top3 = [];
  }
  return {
    id: Number(r.id),
    recordSource: r.record_source === 'declaration' ? 'declaration' : 'activity',
    recordId: Number(r.record_id),
    status: r.status === 'failed' ? 'failed' : 'completed',
    providerUsed: String(r.provider_used || ''),
    modelUsed: String(r.model_used || ''),
    declaredSpeciesName: r.declared_species_name ?? null,
    isUnknownDeclared: Boolean(r.is_unknown_declared),
    primarySpeciesFr: r.primary_species_fr ?? null,
    primaryScientificName: r.primary_scientific_name ?? null,
    matchedEspeceId: r.matched_espece_id != null ? Number(r.matched_espece_id) : null,
    matchedEspeceNom: r.matched_espece_nom ?? null,
    inCatalog: Boolean(r.in_catalog),
    confidencePct: Number(r.confidence_pct || 0),
    matchStatus: (r.match_status || 'inconclusive') as AiMatchStatus,
    top3,
    reasoningFr: r.reasoning_fr ?? null,
    durationMs: Number(r.duration_ms || 0),
    errorMessage: r.error_message ?? null,
    analyzedAt: r.analyzed_at ? new Date(r.analyzed_at).toISOString() : new Date().toISOString(),
    quarantineCleared: Boolean(r.quarantine_cleared),
    isAiQuarantined:
      r.status !== 'failed' &&
      String(r.match_status || '') === 'no_animal' &&
      !Boolean(r.quarantine_cleared),
    invalidCategory: r.invalid_category ?? null,
    invalidLabelFr: r.invalid_label_fr ?? null,
    recaptureSuspect: Boolean(r.recapture_suspect),
    recaptureType: r.recapture_type ?? null,
    recaptureScorePct: Number(r.recapture_score_pct || 0),
    recaptureReasonFr: r.recapture_reason_fr ?? null,
    imageDhash: r.image_dhash ?? null,
    duplicateOfSource: r.duplicate_of_source ?? null,
    duplicateOfId: r.duplicate_of_id != null ? Number(r.duplicate_of_id) : null,
    duplicateDistance: r.duplicate_distance != null ? Number(r.duplicate_distance) : null,
    duplicateWarningFr: r.duplicate_warning_fr ?? null,
  };
}

export async function clearPrelevementAiQuarantine(
  recordSource: 'activity' | 'declaration',
  recordId: number,
  clearedByUserId?: number | null
): Promise<boolean> {
  await ensureAiSpeciesTables();
  const res = await pg.query(
    `
      UPDATE prelevement_ai_analyses
      SET
        quarantine_cleared = true,
        quarantine_cleared_at = NOW(),
        quarantine_cleared_by = $3
      WHERE record_source = $1 AND record_id = $2
      RETURNING id
    `,
    [recordSource, recordId, clearedByUserId ?? null]
  );
  return Boolean(res.rows && res.rows.length > 0);
}

export async function analyzePrelevementById(
  recordSource: 'activity' | 'declaration',
  recordId: number,
  opts?: { force?: boolean; triggeredByUserId?: number | null }
): Promise<PrelevementAiAnalysisRecord> {
  await ensureAiSpeciesTables();
  const cfg = await getInternalAiConfig();
  if (!cfg.enabled && !opts?.force) {
    throw new Error('Le module IA de vérification des espèces est désactivé dans le SuperAdmin.');
  }
  if (!opts?.force && (await isDailyQuotaExceeded(cfg.dailyQuotaLimit))) {
    throw new Error(`Quota journalier IA atteint (${cfg.dailyQuotaLimit} analyses/jour).`);
  }

  const rowRes =
    recordSource === 'activity'
      ? await pg.query(
          `SELECT id, hunter_id, species_id, species_name AS declared_name, scientific_name, photo_data, photo_mime FROM hunting_activities WHERE id = $1 LIMIT 1`,
          [recordId]
        )
      : await pg.query(
          `SELECT id, hunter_id, espece_id AS species_id, nom_espece AS declared_name, nom_scientifique AS scientific_name, photo_data, photo_mime FROM declaration_especes WHERE id = $1 LIMIT 1`,
          [recordId]
        );
  const row = rowRes.rows?.[0];
  if (!row) {
    throw new Error('Prélèvement introuvable pour analyse IA.');
  }

  const declaredName = row.declared_name ? String(row.declared_name).trim() : null;
  const isDefaultPhoto = !Boolean(row.photo_data);
  let binary: Buffer | null = null;
  let imageMime = String(row.photo_mime || 'image/webp');

  if (row.photo_data) {
    binary = await resolveStoredBinary(row.photo_data);
  } else {
    // Prise en charge complète des déclarations avec photo par défaut de l'espèce (table `especes`)
    const defaultPhoto = await resolveSpeciesDefaultPhoto({
      speciesId: row.species_id ?? null,
      speciesName: declaredName,
      scientificName: row.scientific_name ? String(row.scientific_name).trim() : null,
    });
    if (defaultPhoto?.binary && defaultPhoto.binary.length > 0) {
      binary = defaultPhoto.binary;
      imageMime = defaultPhoto.mime || 'image/jpeg';
    }
  }

  if (!binary || binary.length === 0) {
    throw new Error("Aucune photo disponible sur ce prélèvement (ni photo caméra ni photo par défaut d'espèce).");
  }

  try {
    const result = await analyzePhotoBufferWithAi(binary, imageMime, declaredName, undefined, {
      skipDuplicateCheck: isDefaultPhoto,
      exclude: { recordSource, recordId },
      hunterId: row.hunter_id != null ? Number(row.hunter_id) : null,
    });
    const upserted = await pg.query(
      `
        INSERT INTO prelevement_ai_analyses (
          record_source, record_id, status, provider_used, model_used,
          declared_species_name, is_unknown_declared,
          primary_species_fr, primary_scientific_name,
          matched_espece_id, matched_espece_nom, in_catalog,
          confidence_pct, match_status, top3_json, reasoning_fr,
          invalid_category, invalid_label_fr,
          recapture_suspect, recapture_type, recapture_score_pct, recapture_reason_fr,
          image_sha256, image_dhash,
          duplicate_of_source, duplicate_of_id, duplicate_distance, duplicate_warning_fr,
          duration_ms, error_message, triggered_by_user_id, analyzed_at
        ) VALUES (
          $1, $2, 'completed', $3, $4,
          $5, $6,
          $7, $8,
          $9, $10, $11,
          $12, $13, $14::jsonb, $15,
          $16, $17,
          $18, $19, $20, $21,
          $22, $23,
          $24, $25, $26, $27,
          $28, NULL, $29, NOW()
        )
        ON CONFLICT (record_source, record_id)
        DO UPDATE SET
          status = 'completed',
          provider_used = EXCLUDED.provider_used,
          model_used = EXCLUDED.model_used,
          declared_species_name = EXCLUDED.declared_species_name,
          is_unknown_declared = EXCLUDED.is_unknown_declared,
          primary_species_fr = EXCLUDED.primary_species_fr,
          primary_scientific_name = EXCLUDED.primary_scientific_name,
          matched_espece_id = EXCLUDED.matched_espece_id,
          matched_espece_nom = EXCLUDED.matched_espece_nom,
          in_catalog = EXCLUDED.in_catalog,
          confidence_pct = EXCLUDED.confidence_pct,
          match_status = EXCLUDED.match_status,
          top3_json = EXCLUDED.top3_json,
          reasoning_fr = EXCLUDED.reasoning_fr,
          invalid_category = EXCLUDED.invalid_category,
          invalid_label_fr = EXCLUDED.invalid_label_fr,
          recapture_suspect = EXCLUDED.recapture_suspect,
          recapture_type = EXCLUDED.recapture_type,
          recapture_score_pct = EXCLUDED.recapture_score_pct,
          recapture_reason_fr = EXCLUDED.recapture_reason_fr,
          image_sha256 = EXCLUDED.image_sha256,
          image_dhash = EXCLUDED.image_dhash,
          duplicate_of_source = EXCLUDED.duplicate_of_source,
          duplicate_of_id = EXCLUDED.duplicate_of_id,
          duplicate_distance = EXCLUDED.duplicate_distance,
          duplicate_warning_fr = EXCLUDED.duplicate_warning_fr,
          duration_ms = EXCLUDED.duration_ms,
          error_message = NULL,
          quarantine_cleared = false,
          quarantine_cleared_at = NULL,
          quarantine_cleared_by = NULL,
          triggered_by_user_id = EXCLUDED.triggered_by_user_id,
          analyzed_at = NOW()
        RETURNING *
      `,
      [
        recordSource,
        recordId,
        result.providerUsed,
        result.modelUsed,
        declaredName,
        result.isUnknownDeclared,
        result.primarySpeciesFr,
        result.primaryScientificName,
        result.matchedEspeceId,
        result.matchedEspeceNom,
        result.inCatalog,
        result.confidencePct,
        result.matchStatus,
        JSON.stringify(result.top3),
        result.reasoningFr,
        result.invalidCategory,
        result.invalidLabelFr,
        result.recaptureSuspect,
        result.recaptureType,
        result.recaptureScorePct,
        result.recaptureReasonFr,
        isDefaultPhoto ? null : result.imageSha256,
        isDefaultPhoto ? null : result.imageDhash,
        result.duplicateOfSource,
        result.duplicateOfId,
        result.duplicateDistance,
        result.duplicateWarningFr,
        result.durationMs,
        opts?.triggeredByUserId ?? null,
      ]
    );
    return mapAnalysisDbRow(upserted.rows[0]);
  } catch (err: any) {
    const errMsg = String(err?.message || 'Erreur analyse IA').slice(0, 500);
    await pg.query(
      `
        INSERT INTO prelevement_ai_analyses (
          record_source, record_id, status, provider_used, model_used,
          declared_species_name, is_unknown_declared,
          confidence_pct, match_status, error_message, triggered_by_user_id, analyzed_at
        ) VALUES (
          $1, $2, 'failed', $3, $4, $5, $6, 0, 'error', $7, $8, NOW()
        )
        ON CONFLICT (record_source, record_id)
        DO UPDATE SET
          status = 'failed',
          provider_used = EXCLUDED.provider_used,
          model_used = EXCLUDED.model_used,
          match_status = 'error',
          error_message = EXCLUDED.error_message,
          triggered_by_user_id = EXCLUDED.triggered_by_user_id,
          analyzed_at = NOW()
      `,
      [
        recordSource,
        recordId,
        cfg.mode,
        cfg.visionModel,
        declaredName,
        isUnknownSpeciesName(declaredName),
        errMsg,
        opts?.triggeredByUserId ?? null,
      ]
    );
    throw err;
  }
}

/**
 * Déclenchement asynchrone non bloquant après une soumission de prélèvement sur le terrain.
 * Ne ralentit jamais la réponse HTTP ni l'outbox APK.
 */
export function enqueuePrelevementAiAnalysis(
  recordSource: 'activity' | 'declaration',
  recordId: number | null | undefined,
  declaredSpeciesName?: string | null,
  onCompleted?: () => void
): void {
  const id = Number(recordId);
  if (!Number.isInteger(id) || id <= 0) return;
  const key = `${recordSource}:${id}`;
  if (activeJobs.has(key)) return;
  activeJobs.add(key);

  setImmediate(() => {
    void (async () => {
      try {
        const cfg = await getInternalAiConfig();
        if (!cfg.enabled || !cfg.autoAnalyzeOnSubmit) return;
        const unknown = isUnknownSpeciesName(declaredSpeciesName);
        if (cfg.autoAnalyzeUnknownOnly && !unknown) return;
        if (await isDailyQuotaExceeded(cfg.dailyQuotaLimit)) return;
        await analyzePrelevementById(recordSource, id, { force: false });
        try {
          onCompleted?.();
        } catch {}
      } catch (err: any) {
        console.warn(`[speciesAiService] Analyse asynchrone ignorée (${key}):`, err?.message || err);
      } finally {
        activeJobs.delete(key);
      }
    })();
  });
}

export async function loadAiAnalysesMapForRecords(
  records: Array<{ recordSource: 'activity' | 'declaration'; id: number }>
): Promise<Map<string, PrelevementAiAnalysisRecord>> {
  const map = new Map<string, PrelevementAiAnalysisRecord>();
  if (records.length === 0) return map;
  try {
    await ensureAiSpeciesTables();
    const actIds = records.filter((r) => r.recordSource === 'activity').map((r) => r.id);
    const declIds = records.filter((r) => r.recordSource === 'declaration').map((r) => r.id);
    const clauses: string[] = [];
    const params: any[] = [];
    if (actIds.length > 0) {
      params.push(actIds);
      clauses.push(`(record_source = 'activity' AND record_id = ANY($${params.length}::int[]))`);
    }
    if (declIds.length > 0) {
      params.push(declIds);
      clauses.push(`(record_source = 'declaration' AND record_id = ANY($${params.length}::int[]))`);
    }
    if (clauses.length === 0) return map;
    const res = await pg.query(
      `SELECT * FROM prelevement_ai_analyses WHERE ${clauses.join(' OR ')}`,
      params
    );
    for (const row of res.rows || []) {
      const mapped = mapAnalysisDbRow(row);
      map.set(`${mapped.recordSource}-${mapped.recordId}`, mapped);
    }
  } catch (err: any) {
    console.warn('[speciesAiService] Lecture batch analyses IA ignorée:', err?.message || err);
  }
  return map;
}

export async function recordPrelevementCorrectionLog(
  input: PrelevementCorrectionLogInput
): Promise<number | null> {
  try {
    await ensureAiSpeciesTables();
    // Récupérer la dernière analyse IA associée si non fournie explicitement
    let aiFr = input.aiSuggestedSpeciesFr ?? null;
    let aiSci = input.aiSuggestedScientificName ?? null;
    let aiConf = input.aiConfidencePct ?? null;
    let aiStatus = input.aiMatchStatus ?? null;
    if (!aiFr && !aiStatus) {
      const aiRes = await pg.query(
        `SELECT primary_species_fr, primary_scientific_name, confidence_pct, match_status
         FROM prelevement_ai_analyses
         WHERE record_source = $1 AND record_id = $2
         LIMIT 1`,
        [input.recordSource, input.recordId]
      );
      const aiRow = aiRes.rows?.[0];
      if (aiRow) {
        aiFr = aiRow.primary_species_fr ?? null;
        aiSci = aiRow.primary_scientific_name ?? null;
        aiConf = aiRow.confidence_pct != null ? Number(aiRow.confidence_pct) : null;
        aiStatus = aiRow.match_status ?? null;
      }
    }

    // Si une photo vient d'être remplacée via le sablier (< 15 min) par le même utilisateur, enrichir cette entrée au lieu de dupliquer
    if (input.mergeRecentPhotoOnly && input.correctedByUserId != null) {
      const recentRes = await pg.query(
        `
          SELECT id, original_photo_data, original_photo_mime, original_ai_flag_status,
                 original_species_name, original_scientific_name, original_quantity, original_sex, original_hunting_date
          FROM prelevement_correction_logs
          WHERE record_source = $1
            AND record_id = $2
            AND corrected_by_user_id = $3
            AND correction_note = 'Remplacement de la photo du prélèvement'
            AND created_at >= NOW() - INTERVAL '15 minutes'
          ORDER BY created_at DESC
          LIMIT 1
        `,
        [input.recordSource, input.recordId, input.correctedByUserId]
      );
      const recentRow = recentRes.rows?.[0];
      if (recentRow) {
        await pg.query(
          `
            UPDATE prelevement_correction_logs
            SET
              region = COALESCE($2, region),
              photo_name = COALESCE($3, photo_name),
              original_photo_data = COALESCE(original_photo_data, $4),
              original_photo_mime = COALESCE(original_photo_mime, $5),
              corrected_photo_data = COALESCE($6, corrected_photo_data),
              corrected_photo_mime = COALESCE($7, corrected_photo_mime),
              original_ai_flag_status = COALESCE(original_ai_flag_status, $8),
              corrected_species_name = $9,
              corrected_scientific_name = $10,
              corrected_quantity = $11,
              corrected_sex = $12,
              corrected_hunting_date = $13,
              ai_suggested_species_fr = COALESCE($14, ai_suggested_species_fr),
              ai_suggested_scientific_name = COALESCE($15, ai_suggested_scientific_name),
              ai_confidence_pct = COALESCE($16, ai_confidence_pct),
              ai_match_status = COALESCE($17, ai_match_status),
              applied_ai_suggestion = $18,
              correction_note = $19,
              created_at = NOW()
            WHERE id = $1
          `,
          [
            Number(recentRow.id),
            input.region ?? null,
            input.photoName ?? null,
            input.originalPhotoData ?? null,
            input.originalPhotoMime ?? null,
            input.correctedPhotoData ?? null,
            input.correctedPhotoMime ?? null,
            input.originalAiFlagStatus ?? null,
            input.correctedSpeciesName ?? null,
            input.correctedScientificName ?? null,
            input.correctedQuantity ?? null,
            input.correctedSex ?? null,
            input.correctedHuntingDate ?? null,
            aiFr,
            aiSci,
            aiConf,
            aiStatus,
            Boolean(input.appliedAiSuggestion),
            input.correctionNote ?? null,
          ]
        );
        return Number(recentRow.id);
      }
    }

    const res = await pg.query(
      `
        INSERT INTO prelevement_correction_logs (
          record_source, record_id, hunter_id, hunter_name, guide_id, guide_name,
          permit_number, region, photo_name,
          original_photo_data, original_photo_mime, corrected_photo_data, corrected_photo_mime, original_ai_flag_status,
          original_species_name, original_scientific_name, original_quantity, original_sex, original_hunting_date,
          corrected_species_name, corrected_scientific_name, corrected_quantity, corrected_sex, corrected_hunting_date,
          ai_suggested_species_fr, ai_suggested_scientific_name, ai_confidence_pct, ai_match_status,
          applied_ai_suggestion, correction_note,
          corrected_by_user_id, corrected_by_name, corrected_by_role
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9,
          $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19,
          $20, $21, $22, $23, $24,
          $25, $26, $27, $28,
          $29, $30,
          $31, $32, $33
        )
        RETURNING id
      `,
      [
        input.recordSource,
        input.recordId,
        input.hunterId ?? null,
        input.hunterName ?? null,
        input.guideId ?? null,
        input.guideName ?? null,
        input.permitNumber ?? null,
        input.region ?? null,
        input.photoName ?? null,
        input.originalPhotoData ?? null,
        input.originalPhotoMime ?? null,
        input.correctedPhotoData ?? null,
        input.correctedPhotoMime ?? null,
        input.originalAiFlagStatus ?? null,
        input.originalSpeciesName ?? null,
        input.originalScientificName ?? null,
        input.originalQuantity ?? null,
        input.originalSex ?? null,
        input.originalHuntingDate ?? null,
        input.correctedSpeciesName ?? null,
        input.correctedScientificName ?? null,
        input.correctedQuantity ?? null,
        input.correctedSex ?? null,
        input.correctedHuntingDate ?? null,
        aiFr,
        aiSci,
        aiConf,
        aiStatus,
        Boolean(input.appliedAiSuggestion),
        input.correctionNote ?? null,
        input.correctedByUserId ?? null,
        input.correctedByName ?? null,
        input.correctedByRole ?? null,
      ]
    );
    return res.rows?.[0]?.id != null ? Number(res.rows[0].id) : null;
  } catch (err: any) {
    console.error('[speciesAiService] Erreur journalisation correction:', err?.message || err);
    return null;
  }
}

export async function getPrelevementCorrectionLogMeta(
  logId: number
): Promise<{ id: number; correctedByUserId: number | null } | null> {
  await ensureAiSpeciesTables();
  const res = await pg.query(
    `SELECT id, corrected_by_user_id FROM prelevement_correction_logs WHERE id = $1 LIMIT 1`,
    [logId]
  );
  const row = res.rows?.[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    correctedByUserId: row.corrected_by_user_id != null ? Number(row.corrected_by_user_id) : null,
  };
}

export async function deletePrelevementCorrectionLog(logId: number): Promise<boolean> {
  await ensureAiSpeciesTables();
  const res = await pg.query(
    `DELETE FROM prelevement_correction_logs WHERE id = $1 RETURNING id`,
    [logId]
  );
  return Boolean(res.rows?.[0]?.id);
}

export async function listPrelevementCorrectionLogs(filters?: {
  limit?: number;
  search?: string;
  onlyAiAssisted?: boolean;
  alertStatus?: string;
  region?: string;
  minConfidence?: number;
  maxConfidence?: number;
  correctedByUserId?: number | null;
}) {
  await ensureAiSpeciesTables();
  const safeLimit = Math.max(1, Math.min(500, Number(filters?.limit) || 200));
  const clauses: string[] = [];
  const params: any[] = [];

  if (filters?.correctedByUserId != null && Number.isFinite(Number(filters.correctedByUserId))) {
    params.push(Number(filters.correctedByUserId));
    clauses.push(`l.corrected_by_user_id = $${params.length}`);
  }
  if (filters?.onlyAiAssisted) {
    clauses.push('l.applied_ai_suggestion = true');
  }
  if (filters?.alertStatus && filters.alertStatus !== 'all') {
    if (filters.alertStatus === 'alerts_only') {
      clauses.push(`COALESCE(l.ai_match_status, pa.match_status) IN ('no_animal', 'mismatch', 'unknown_identified')`);
    } else if (filters.alertStatus === 'none') {
      clauses.push(`COALESCE(l.ai_match_status, pa.match_status) IS NULL`);
    } else {
      params.push(filters.alertStatus);
      clauses.push(`COALESCE(l.ai_match_status, pa.match_status) = $${params.length}`);
    }
  }
  if (filters?.region && filters.region !== 'all') {
    params.push(filters.region.trim().toLowerCase());
    clauses.push(
      `LOWER(TRIM(COALESCE(NULLIF(l.region, ''), NULLIF(ha.region, ''), NULLIF(de.region, ''), ''))) = $${params.length}`
    );
  }
  if (filters?.minConfidence != null && Number.isFinite(Number(filters.minConfidence))) {
    params.push(Number(filters.minConfidence));
    clauses.push(`COALESCE(l.ai_confidence_pct, pa.confidence_pct) >= $${params.length}`);
  }
  if (filters?.maxConfidence != null && Number.isFinite(Number(filters.maxConfidence))) {
    params.push(Number(filters.maxConfidence));
    clauses.push(`COALESCE(l.ai_confidence_pct, pa.confidence_pct) <= $${params.length}`);
  }
  if (filters?.search && filters.search.trim()) {
    params.push(`%${filters.search.trim().toLowerCase()}%`);
    const p = `$${params.length}`;
    clauses.push(
      `(LOWER(COALESCE(l.hunter_name, '')) LIKE ${p}
        OR LOWER(COALESCE(l.permit_number, '')) LIKE ${p}
        OR LOWER(COALESCE(l.original_species_name, '')) LIKE ${p}
        OR LOWER(COALESCE(l.corrected_species_name, '')) LIKE ${p}
        OR LOWER(COALESCE(l.ai_suggested_species_fr, pa.primary_species_fr, '')) LIKE ${p}
        OR LOWER(COALESCE(l.corrected_by_name, '')) LIKE ${p}
        OR LOWER(COALESCE(NULLIF(l.region, ''), NULLIF(ha.region, ''), NULLIF(de.region, ''), '')) LIKE ${p})`
    );
  }

  params.push(safeLimit);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await pg.query(
    `
      SELECT
        l.*,
        COALESCE(NULLIF(l.region, ''), NULLIF(ha.region, ''), NULLIF(de.region, '')) AS resolved_region,
        COALESCE(l.ai_suggested_species_fr, pa.primary_species_fr) AS resolved_ai_fr,
        COALESCE(l.ai_suggested_scientific_name, pa.primary_scientific_name) AS resolved_ai_sci,
        COALESCE(l.ai_confidence_pct, pa.confidence_pct) AS resolved_ai_conf,
        COALESCE(l.ai_match_status, pa.match_status) AS resolved_ai_status,
        COALESCE(l.original_ai_flag_status, ha.initial_photo_flag_status, de.initial_photo_flag_status) AS resolved_original_flag_status,
        (COALESCE(l.original_photo_data, ha.initial_photo_data, de.initial_photo_data, ha.photo_data, de.photo_data) IS NOT NULL) AS has_before_photo,
        (COALESCE(l.corrected_photo_data, ha.photo_data, de.photo_data) IS NOT NULL) AS has_after_photo,
        (
          COALESCE(l.original_photo_data, ha.initial_photo_data, de.initial_photo_data) IS NOT NULL
          AND COALESCE(l.corrected_photo_data, ha.photo_data, de.photo_data) IS NOT NULL
          AND COALESCE(l.original_photo_data, ha.initial_photo_data, de.initial_photo_data) <> COALESCE(l.corrected_photo_data, ha.photo_data, de.photo_data)
        ) AS photo_was_replaced
      FROM prelevement_correction_logs l
      LEFT JOIN hunting_activities ha ON l.record_source = 'activity' AND ha.id = l.record_id
      LEFT JOIN declaration_especes de ON l.record_source = 'declaration' AND de.id = l.record_id
      LEFT JOIN prelevement_ai_analyses pa ON pa.record_source = l.record_source AND pa.record_id = l.record_id
      ${whereSql}
      ORDER BY l.created_at DESC
      LIMIT $${params.length}
    `,
    params
  );

  return (res.rows || []).map((r: any) => ({
    id: Number(r.id),
    recordSource: r.record_source,
    recordId: Number(r.record_id),
    hunterId: r.hunter_id != null ? Number(r.hunter_id) : null,
    hunterName: r.hunter_name || null,
    guideId: r.guide_id != null ? Number(r.guide_id) : null,
    guideName: r.guide_name || null,
    permitNumber: r.permit_number || null,
    region: r.resolved_region || null,
    photoName: r.photo_name || null,
    hasBeforePhoto: Boolean(r.has_before_photo),
    hasAfterPhoto: Boolean(r.has_after_photo),
    photoWasReplaced: Boolean(r.photo_was_replaced),
    originalAiFlagStatus: r.resolved_original_flag_status || null,
    beforePhotoUrl: `/api/superadmin/ai-species/correction-logs/${Number(r.id)}/photo/before`,
    afterPhotoUrl: `/api/superadmin/ai-species/correction-logs/${Number(r.id)}/photo/after`,
    originalSpeciesName: r.original_species_name || null,
    originalScientificName: r.original_scientific_name || null,
    originalQuantity: r.original_quantity != null ? Number(r.original_quantity) : null,
    originalSex: r.original_sex || null,
    originalHuntingDate: r.original_hunting_date ? new Date(r.original_hunting_date).toISOString() : null,
    correctedSpeciesName: r.corrected_species_name || null,
    correctedScientificName: r.corrected_scientific_name || null,
    correctedQuantity: r.corrected_quantity != null ? Number(r.corrected_quantity) : null,
    correctedSex: r.corrected_sex || null,
    correctedHuntingDate: r.corrected_hunting_date ? new Date(r.corrected_hunting_date).toISOString() : null,
    aiSuggestedSpeciesFr: r.resolved_ai_fr || null,
    aiSuggestedScientificName: r.resolved_ai_sci || null,
    aiConfidencePct: r.resolved_ai_conf != null ? Number(r.resolved_ai_conf) : null,
    aiMatchStatus: r.resolved_ai_status || null,
    appliedAiSuggestion: Boolean(r.applied_ai_suggestion),
    correctionNote: r.correction_note || null,
    correctedByUserId: r.corrected_by_user_id != null ? Number(r.corrected_by_user_id) : null,
    correctedByName: r.corrected_by_name || null,
    correctedByRole: r.corrected_by_role || null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
  }));
}

export async function getCorrectionLogPhotoBinary(
  logId: number,
  side: 'before' | 'after'
): Promise<{ buffer: Buffer; mime: string } | null> {
  await ensureAiSpeciesTables();
  const res = await pg.query(
    `
      SELECT
        l.record_source, l.record_id,
        l.original_species_name, l.corrected_species_name,
        l.original_photo_data, l.original_photo_mime,
        l.corrected_photo_data, l.corrected_photo_mime,
        ha.initial_photo_data AS ha_initial_photo_data, ha.initial_photo_mime AS ha_initial_photo_mime,
        de.initial_photo_data AS de_initial_photo_data, de.initial_photo_mime AS de_initial_photo_mime,
        ha.photo_data AS ha_photo_data, ha.photo_mime AS ha_photo_mime,
        de.photo_data AS de_photo_data, de.photo_mime AS de_photo_mime
      FROM prelevement_correction_logs l
      LEFT JOIN hunting_activities ha ON l.record_source = 'activity' AND ha.id = l.record_id
      LEFT JOIN declaration_especes de ON l.record_source = 'declaration' AND de.id = l.record_id
      WHERE l.id = $1
      LIMIT 1
    `,
    [logId]
  );
  const r = res.rows?.[0];
  if (!r) return null;

  const liveData = r.record_source === 'declaration' ? r.de_photo_data : r.ha_photo_data;
  const liveMime = r.record_source === 'declaration' ? r.de_photo_mime : r.ha_photo_mime;
  const archivedInitialData = r.record_source === 'declaration' ? r.de_initial_photo_data : r.ha_initial_photo_data;
  const archivedInitialMime = r.record_source === 'declaration' ? r.de_initial_photo_mime : r.ha_initial_photo_mime;

  const chosenData =
    side === 'before'
      ? r.original_photo_data || archivedInitialData || liveData
      : r.corrected_photo_data || liveData;
  const chosenMime =
    side === 'before'
      ? r.original_photo_mime || archivedInitialMime || liveMime || 'image/webp'
      : r.corrected_photo_mime || liveMime || 'image/webp';

  if (chosenData) {
    const bin = await resolveStoredBinary(chosenData);
    if (bin && bin.length > 0) {
      return { buffer: bin, mime: String(chosenMime || 'image/webp') };
    }
  }

  // Fallback sur la photo par défaut de l'espèce (règle 4 AGENTS.md)
  const speciesName = side === 'before' ? r.original_species_name : r.corrected_species_name;
  if (speciesName) {
    const fallback = await resolveSpeciesDefaultPhoto({ speciesName });
    if (fallback?.binary && fallback.binary.length > 0) {
      return { buffer: fallback.binary, mime: fallback.mime || 'image/jpeg' };
    }
  }
  return null;
}

export async function getAiSpeciesDashboardStats() {
  await ensureAiSpeciesTables();
  const [aiRes, corrRes, regionRes] = await Promise.all([
    pg.query(`
      SELECT
        COUNT(*)::int AS total_analyses,
        COUNT(*) FILTER (WHERE analyzed_at >= CURRENT_DATE)::int AS today_analyses,
        COUNT(*) FILTER (WHERE match_status = 'match')::int AS match_count,
        COUNT(*) FILTER (WHERE match_status = 'mismatch')::int AS mismatch_count,
        COUNT(*) FILTER (WHERE match_status = 'unknown_identified')::int AS unknown_identified_count,
        COUNT(*) FILTER (WHERE match_status = 'no_animal')::int AS no_animal_count,
        COUNT(*) FILTER (WHERE match_status IN ('inconclusive', 'no_animal'))::int AS inconclusive_count,
        COALESCE(ROUND(AVG(confidence_pct) FILTER (WHERE status = 'completed' AND match_status <> 'no_animal')), 0)::int AS avg_confidence_pct
      FROM prelevement_ai_analyses
    `),
    pg.query(`
      SELECT
        COUNT(*)::int AS total_corrections,
        COUNT(*) FILTER (WHERE applied_ai_suggestion = true)::int AS ai_assisted_corrections,
        COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS today_corrections
      FROM prelevement_correction_logs
    `),
    pg.query(`
      SELECT
        COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(de.region), ''), 'Non renseignée') AS region,
        COUNT(*) FILTER (WHERE pa.match_status IN ('no_animal', 'mismatch', 'unknown_identified'))::int AS alerts_count,
        COUNT(*) FILTER (WHERE pa.match_status = 'no_animal')::int AS non_conforme_count,
        COUNT(*) FILTER (WHERE pa.match_status = 'mismatch')::int AS mismatch_count,
        COUNT(*) FILTER (WHERE pa.match_status = 'unknown_identified')::int AS unknown_count,
        COUNT(*)::int AS total_count
      FROM prelevement_ai_analyses pa
      LEFT JOIN hunting_activities ha ON pa.record_source = 'activity' AND ha.id = pa.record_id
      LEFT JOIN declaration_especes de ON pa.record_source = 'declaration' AND de.id = pa.record_id
      GROUP BY 1
      HAVING COUNT(*) FILTER (WHERE pa.match_status IN ('no_animal', 'mismatch', 'unknown_identified')) > 0
      ORDER BY alerts_count DESC, total_count DESC
      LIMIT 12
    `),
  ]);

  const a = aiRes.rows?.[0] || {};
  const c = corrRes.rows?.[0] || {};
  const topAlertRegions = (regionRes.rows || []).map((r: any) => ({
    region: String(r.region || 'Non renseignée'),
    alertsCount: Number(r.alerts_count || 0),
    nonConformeCount: Number(r.non_conforme_count || 0),
    mismatchCount: Number(r.mismatch_count || 0),
    unknownCount: Number(r.unknown_count || 0),
    totalCount: Number(r.total_count || 0),
  }));

  return {
    totalAnalyses: Number(a.total_analyses || 0),
    todayAnalyses: Number(a.today_analyses || 0),
    matchCount: Number(a.match_count || 0),
    mismatchCount: Number(a.mismatch_count || 0),
    unknownIdentifiedCount: Number(a.unknown_identified_count || 0),
    noAnimalCount: Number(a.no_animal_count || 0),
    inconclusiveCount: Number(a.inconclusive_count || 0),
    avgConfidencePct: Number(a.avg_confidence_pct || 0),
    totalCorrections: Number(c.total_corrections || 0),
    aiAssistedCorrections: Number(c.ai_assisted_corrections || 0),
    todayCorrections: Number(c.today_corrections || 0),
    topAlertRegions,
  };
}

export async function discoverAvailableAiModels(params: {
  engineType: CustomAiEngineType;
  endpointUrl?: string;
  apiKey?: string;
}): Promise<{
  ok: boolean;
  models: Array<{ id: string; label: string; details?: string }>;
  resolvedEndpoint: string;
  message?: string;
}> {
  const baseCfg = await getInternalAiConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    if (params.engineType === 'ollama') {
      const rawUrl = (params.endpointUrl || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
      const rootUrl = rawUrl.replace(/\/v1$/i, '');
      const openaiEndpoint = `${rootUrl}/v1`;
      try {
        const resp = await fetch(`${rootUrl}/api/tags`, { signal: controller.signal });
        if (resp.ok) {
          const data: any = await resp.json();
          const list = Array.isArray(data?.models) ? data.models : [];
          const models = list
            .map((m: any) => {
              const id = String(m?.name || m?.model || '').trim();
              if (!id) return null;
              const sizeGb =
                typeof m?.size === 'number' && m.size > 0
                  ? `${(m.size / (1024 * 1024 * 1024)).toFixed(1)} Go`
                  : '';
              const paramSize = m?.details?.parameter_size ? String(m.details.parameter_size) : '';
              const details = [paramSize, sizeGb].filter(Boolean).join(' - ');
              return { id, label: id, details: details || undefined };
            })
            .filter(Boolean) as Array<{ id: string; label: string; details?: string }>;
          return {
            ok: true,
            models,
            resolvedEndpoint: openaiEndpoint,
            message:
              models.length > 0
                ? `${models.length} modèle(s) détecté(s) sur Ollama (${rootUrl}).`
                : `Ollama est actif sur ${rootUrl}, mais aucun modèle n'est encore téléchargé (ex. ollama pull qwen2.5vl).`,
          };
        }
      } catch (err: any) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: openaiEndpoint,
          message: `Ollama non détecté sur ${rootUrl} (${err?.message || 'service arrêté ou non installé'}).`,
        };
      }
      return {
        ok: false,
        models: [],
        resolvedEndpoint: openaiEndpoint,
        message: `Impossible de lire les modèles Ollama sur ${rootUrl}.`,
      };
    }

    if (params.engineType === 'bioclip_local') {
      const url = (params.endpointUrl || baseCfg.bioclipUrl || 'http://127.0.0.1:8091')
        .trim()
        .replace(/\/+$/, '');
      const resp = await fetch(`${url}/health`, { signal: controller.signal });
      if (!resp.ok) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: url,
          message: `Service local injoignable (HTTP ${resp.status}) sur ${url}.`,
        };
      }
      const data: any = await resp.json().catch(() => ({}));
      const modelId = String(data?.model || 'bioclip-local');
      const gate = data?.gatekeeper ? ` + ${data.gatekeeper}` : '';
      return {
        ok: true,
        models: [{ id: modelId, label: modelId, details: `Actif sur ${url}${gate}` }],
        resolvedEndpoint: url,
        message: `Service local détecté : ${modelId}.`,
      };
    }

    if (params.engineType === 'gemini') {
      const baseUrl = (params.endpointUrl || 'https://generativelanguage.googleapis.com')
        .trim()
        .replace(/\/+$/, '');
      const key = (params.apiKey || baseCfg.visionApiKey || '').trim();
      if (!key) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: baseUrl,
          message: 'Saisissez une clé API Gemini pour charger la liste des modèles disponibles.',
        };
      }
      const resp = await fetch(
        `${baseUrl}/v1beta/models?key=${encodeURIComponent(key)}`,
        { signal: controller.signal }
      );
      if (!resp.ok) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: baseUrl,
          message: `Gemini HTTP ${resp.status} : vérifiez votre clé API.`,
        };
      }
      const data: any = await resp.json();
      const rawList = Array.isArray(data?.models) ? data.models : [];
      const models = rawList
        .filter((m: any) =>
          Array.isArray(m?.supportedGenerationMethods)
            ? m.supportedGenerationMethods.includes('generateContent')
            : true
        )
        .map((m: any) => {
          const id = String(m?.name || '').replace(/^models\//, '').trim();
          if (!id) return null;
          return {
            id,
            label: String(m?.displayName || id),
            details: id,
          };
        })
        .filter(Boolean)
        .slice(0, 40) as Array<{ id: string; label: string; details?: string }>;
      return {
        ok: true,
        models,
        resolvedEndpoint: baseUrl,
        message: `${models.length} modèle(s) Gemini disponible(s).`,
      };
    }

    if (params.engineType === 'huggingface') {
      const baseUrl = (params.endpointUrl || 'https://router.huggingface.co/v1').trim().replace(/\/+$/, '');
      const key = (params.apiKey || baseCfg.visionApiKey || '').trim();
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;

      // Si l'utilisateur a saisi un dépôt spécifique owner/model (ex. imageomics/bioclip-2), vérifier directement ce dépôt HF
      const repoCandidate = baseUrl.replace(/^https?:\/\/huggingface\.co\//i, '');
      const isDirectHfRepo =
        !baseUrl.includes('router.huggingface.co') &&
        /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoCandidate);
      if (isDirectHfRepo) {
        const resp = await fetch(`https://huggingface.co/api/models/${repoCandidate}`, {
          headers,
          signal: controller.signal,
        });
        if (!resp.ok) {
          return {
            ok: false,
            models: [],
            resolvedEndpoint: baseUrl,
            message: `Dépôt Hugging Face introuvable ou accès refusé (HTTP ${resp.status}). Vérifiez votre token hf_...`,
          };
        }
        const info: any = await resp.json();
        const modelId = String(info?.id || repoCandidate);
        const tag = info?.pipeline_tag ? String(info.pipeline_tag) : 'Hugging Face Hub';
        return {
          ok: true,
          models: [{ id: modelId, label: modelId, details: `${tag}${info?.private ? ' - Privé' : ''}` }],
          resolvedEndpoint: 'https://router.huggingface.co/v1',
          message: `Dépôt Hugging Face vérifié : ${modelId}.`,
        };
      }

      // Lister les modèles du routeur d'inférence Hugging Face (compatible OpenAI)
      const routerResp = await fetch(`${baseUrl}/models`, { headers, signal: controller.signal }).catch(() => null);
      if (routerResp && routerResp.ok) {
        const data: any = await routerResp.json();
        const rawList = Array.isArray(data?.data) ? data.data : [];
        const models = rawList
          .map((m: any) => {
            const id = String(m?.id || '').trim();
            if (!id) return null;
            return { id, label: id, details: 'HF Inference Router' };
          })
          .filter(Boolean)
          .slice(0, 60) as Array<{ id: string; label: string; details?: string }>;
        if (models.length > 0) {
          return {
            ok: true,
            models,
            resolvedEndpoint: baseUrl,
            message: `${models.length} modèle(s) Hugging Face Inference disponible(s).`,
          };
        }
      }

      // Repli sur l'API publique HF Hub pour les modèles Vision chauds
      const hubResp = await fetch(
        'https://huggingface.co/api/models?pipeline_tag=image-text-to-text&sort=downloads&direction=-1&limit=25',
        { headers, signal: controller.signal }
      );
      if (!hubResp.ok) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: baseUrl,
          message: `Hugging Face HTTP ${hubResp.status} : vérifiez votre token hf_...`,
        };
      }
      const hubList: any[] = (await hubResp.json().catch(() => [])) as any[];
      const models = hubList
        .map((m: any) => {
          const id = String(m?.id || '').trim();
          if (!id) return null;
          return { id, label: id, details: 'Vision (HF Hub)' };
        })
        .filter(Boolean) as Array<{ id: string; label: string; details?: string }>;
      return {
        ok: true,
        models,
        resolvedEndpoint: 'https://router.huggingface.co/v1',
        message: `${models.length} modèle(s) Vision Hugging Face trouvés.`,
      };
    }

    if (params.engineType === 'github') {
      const rawEndpoint = (params.endpointUrl || 'https://models.inference.ai.azure.com').trim().replace(/\/+$/, '');
      const key = (params.apiKey || baseCfg.visionApiKey || '').trim();
      if (!key) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: rawEndpoint,
          message: 'Collez votre token GitHub (ghp_... ou github_pat_...) pour vérifier le dépôt ou GitHub Models.',
        };
      }

      // Cas 1 : l'utilisateur indique un dépôt GitHub (owner/repo ou https://github.com/owner/repo)
      const ghRepoMatch = rawEndpoint.match(/^(?:https?:\/\/github\.com\/)?([a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+?)(?:\.git)?$/i);
      if (ghRepoMatch && !rawEndpoint.includes('models.inference.ai.azure.com') && !rawEndpoint.includes('models.github.ai')) {
        const repoSlug = ghRepoMatch[1];
        const ghHeaders = {
          Authorization: `Bearer ${key}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'SYSCoDi-AI-Registry',
        };
        const repoResp = await fetch(`https://api.github.com/repos/${repoSlug}`, {
          headers: ghHeaders,
          signal: controller.signal,
        });
        if (!repoResp.ok) {
          return {
            ok: false,
            models: [],
            resolvedEndpoint: `https://github.com/${repoSlug}`,
            message: `Accès dépôt GitHub refusé ou introuvable (HTTP ${repoResp.status}). Vérifiez le token et le nom owner/repo.`,
          };
        }
        const repoInfo: any = await repoResp.json();
        const defaultBranch = String(repoInfo?.default_branch || 'main');
        const treeResp = await fetch(
          `https://api.github.com/repos/${repoSlug}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
          { headers: ghHeaders, signal: controller.signal }
        ).catch(() => null);
        const foundArtifacts: Array<{ id: string; label: string; details?: string }> = [];
        if (treeResp && treeResp.ok) {
          const treeData: any = await treeResp.json().catch(() => ({}));
          const entries = Array.isArray(treeData?.tree) ? treeData.tree : [];
          for (const f of entries) {
            const p = String(f?.path || '');
            if (/\.(pkl|joblib|pt|pth|onnx|safetensors|gguf|h5)$/i.test(p)) {
              foundArtifacts.push({
                id: `${repoSlug}@${defaultBranch}:${p}`,
                label: p.split('/').pop() || p,
                details: `${repoSlug} (${defaultBranch})`,
              });
              if (foundArtifacts.length >= 25) break;
            }
          }
        }
        if (foundArtifacts.length === 0) {
          foundArtifacts.push({
            id: `${repoSlug}@${defaultBranch}`,
            label: repoSlug,
            details: `Dépôt GitHub vérifié (branche ${defaultBranch}${repoInfo?.private ? ' - Privé' : ''})`,
          });
        }
        return {
          ok: true,
          models: foundArtifacts,
          resolvedEndpoint: `https://github.com/${repoSlug}`,
          message: `Dépôt GitHub ${repoSlug} vérifié (${foundArtifacts.length} entrée(s) détectée(s)).`,
        };
      }

      // Cas 2 : GitHub Models Inference API (directement utilisable en vision temps réel avec token GitHub)
      const ghUserResp = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'SYSCoDi-AI-Registry' },
        signal: controller.signal,
      }).catch(() => null);
      if (!ghUserResp || !ghUserResp.ok) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: rawEndpoint,
          message: `Token GitHub invalide ou expiré (HTTP ${ghUserResp?.status || 'erreur'}).`,
        };
      }
      const ghUser: any = await ghUserResp.json().catch(() => ({}));
      const curatedGhVisionModels = [
        { id: 'gpt-4o-mini', label: 'GPT-4o-mini (GitHub Models)', details: 'Vision rapide' },
        { id: 'gpt-4o', label: 'GPT-4o (GitHub Models)', details: 'Vision haute précision' },
        { id: 'Llama-3.2-11B-Vision-Instruct', label: 'Llama 3.2 11B Vision (GitHub Models)', details: 'Open-weights Vision' },
        { id: 'Llama-3.2-90B-Vision-Instruct', label: 'Llama 3.2 90B Vision (GitHub Models)', details: 'Open-weights Vision' },
        { id: 'Phi-3.5-vision-instruct', label: 'Phi-3.5 Vision (GitHub Models)', details: 'Vision léger' },
      ];
      return {
        ok: true,
        models: curatedGhVisionModels,
        resolvedEndpoint: 'https://models.inference.ai.azure.com',
        message: `Token GitHub vérifié (@${ghUser?.login || 'compte'}). Modèles GitHub Vision prêts à l'emploi.`,
      };
    }

    if (params.engineType === 'kaggle') {
      const rawEndpoint = (params.endpointUrl || 'https://www.kaggle.com/api/v1').trim().replace(/\/+$/, '');
      const rawKey = (params.apiKey || '').trim();
      if (!rawKey) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: rawEndpoint,
          message: 'Collez votre clé Kaggle au format « utilisateur:cle_api » ou votre token API Kaggle.',
        };
      }
      const authHeader = rawKey.includes(':')
        ? `Basic ${Buffer.from(rawKey, 'utf8').toString('base64')}`
        : `Bearer ${rawKey}`;
      const resp = await fetch('https://www.kaggle.com/api/v1/models/list?pageSize=20', {
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) {
        return {
          ok: false,
          models: [],
          resolvedEndpoint: rawEndpoint,
          message: `Kaggle HTTP ${resp.status} : vérifiez le format « username:api_key » ou les droits du token.`,
        };
      }
      const data: any = await resp.json().catch(() => []);
      const list = Array.isArray(data) ? data : Array.isArray(data?.models) ? data.models : [];
      const models = list
        .map((m: any) => {
          const ref = String(m?.ref || m?.slug || m?.title || '').trim();
          if (!ref) return null;
          return {
            id: ref,
            label: String(m?.title || ref),
            details: 'Modèle Kaggle (poids à déployer sur worker Python)',
          };
        })
        .filter(Boolean)
        .slice(0, 30) as Array<{ id: string; label: string; details?: string }>;
      return {
        ok: true,
        models,
        resolvedEndpoint: 'https://www.kaggle.com/api/v1',
        message: `Compte Kaggle vérifié (${models.length} modèle(s) listé(s)). Note : Kaggle sert de registre de poids/notebooks, pas d'API temps réel < 1 s.`,
      };
    }

    // OpenAI, DeepSeek, OpenRouter, Mistral, Groq ou tout fournisseur compatible OpenAI
    const defaultUrls: Record<string, string> = {
      openai: 'https://api.openai.com/v1',
      deepseek: 'https://api.deepseek.com/v1',
      openrouter: 'https://openrouter.ai/api/v1',
      mistral: 'https://api.mistral.ai/v1',
      groq: 'https://api.groq.com/openai/v1',
      openai_compatible: 'http://127.0.0.1:11434/v1',
    };
    const baseUrl = (params.endpointUrl || defaultUrls[params.engineType] || 'https://api.openai.com/v1')
      .trim()
      .replace(/\/+$/, '');
    const key = (params.apiKey || baseCfg.visionApiKey || '').trim();
    const headers: Record<string, string> = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    const resp = await fetch(`${baseUrl}/models`, { headers, signal: controller.signal });
    if (!resp.ok) {
      return {
        ok: false,
        models: [],
        resolvedEndpoint: baseUrl,
        message: `Erreur HTTP ${resp.status} sur ${baseUrl}/models. Vérifiez la clé API ou l'URL.`,
      };
    }
    const data: any = await resp.json();
    const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    const models = rawList
      .map((m: any) => {
        const id = String(m?.id || m?.name || '').trim();
        if (!id) return null;
        return { id, label: id };
      })
      .filter(Boolean)
      .slice(0, 80) as Array<{ id: string; label: string; details?: string }>;
    return {
      ok: true,
      models,
      resolvedEndpoint: baseUrl,
      message: `${models.length} modèle(s) détecté(s) sur ${baseUrl}.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      models: [],
      resolvedEndpoint: (params.endpointUrl || '').trim(),
      message: err?.message || 'Impossible de contacter ce fournisseur pour lister les modèles.',
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Enrichissement taxonomique BioCLIP (GBIF Backbone, iNaturalist et Pack Afrique de l'Ouest)
// ============================================================================

export interface AiTaxonomyEntry {
  id: number;
  scientificName: string;
  frenchName: string;
  aliases: string | null;
  groupe: string;
  taxonClass: string | null;
  taxonOrder: string | null;
  taxonFamily: string | null;
  source: string;
  externalTaxonId: string | null;
  chassable: boolean;
  active: boolean;
  addedByName: string | null;
  createdAt: string;
}

export interface ExternalTaxonCandidate {
  scientificName: string;
  frenchName: string;
  taxonClass: string | null;
  taxonOrder: string | null;
  taxonFamily: string | null;
  externalTaxonId: string;
  source: 'gbif' | 'inaturalist';
  alreadyPresent: boolean;
}

const WEST_AFRICA_WILDLIFE_PRESET: Array<{
  scientificName: string;
  frenchName: string;
  groupe: string;
  taxonClass: string;
  taxonOrder: string;
  taxonFamily: string;
  chassable: boolean;
}> = [
  // Mammifères Afrique de l'Ouest / Sahel
  { scientificName: 'Alcelaphus buselaphus', frenchName: 'Bubale major', groupe: 'grande-chasse', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Bovidae', chassable: false },
  { scientificName: 'Taurotragus derbianus', frenchName: 'Éland de Derby', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Bovidae', chassable: false },
  { scientificName: 'Redunca redunca', frenchName: 'Cobe des roseaux', groupe: 'grande-chasse', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Bovidae', chassable: false },
  { scientificName: 'Gazella dorcas', frenchName: 'Gazelle dorcas', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Bovidae', chassable: false },
  { scientificName: 'Potamochoerus porcus', frenchName: 'Potamochère roux', groupe: 'grande-chasse', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Suidae', chassable: false },
  { scientificName: 'Hippopotamus amphibius', frenchName: 'Hippopotame commun', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Artiodactyla', taxonFamily: 'Hippopotamidae', chassable: false },
  { scientificName: 'Papio papio', frenchName: 'Babouin de Guinée', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Primates', taxonFamily: 'Cercopithecidae', chassable: false },
  { scientificName: 'Panthera leo', frenchName: 'Lion d Afrique', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Felidae', chassable: false },
  { scientificName: 'Panthera pardus', frenchName: 'Léopard', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Felidae', chassable: false },
  { scientificName: 'Leptailurus serval', frenchName: 'Serval', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Felidae', chassable: false },
  { scientificName: 'Caracal caracal', frenchName: 'Caracal', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Felidae', chassable: false },
  { scientificName: 'Crocuta crocuta', frenchName: 'Hyène tachetée', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Hyaenidae', chassable: false },
  { scientificName: 'Civettictis civetta', frenchName: 'Civette africaine', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Viverridae', chassable: false },
  { scientificName: 'Genetta genetta', frenchName: 'Genette commune', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Viverridae', chassable: false },
  { scientificName: 'Mellivora capensis', frenchName: 'Ratel', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Carnivora', taxonFamily: 'Mustelidae', chassable: false },
  { scientificName: 'Hystrix cristata', frenchName: 'Porc-épic à crête', groupe: 'petite-chasse', taxonClass: 'Mammalia', taxonOrder: 'Rodentia', taxonFamily: 'Hystricidae', chassable: false },
  { scientificName: 'Thryonomys swinderianus', frenchName: 'Aulacode', groupe: 'petite-chasse', taxonClass: 'Mammalia', taxonOrder: 'Rodentia', taxonFamily: 'Thryonomyidae', chassable: true },
  { scientificName: 'Xerus erythropus', frenchName: 'Écureuil fossoyeur', groupe: 'petite-chasse', taxonClass: 'Mammalia', taxonOrder: 'Rodentia', taxonFamily: 'Sciuridae', chassable: false },
  { scientificName: 'Orycteropus afer', frenchName: 'Oryctérope', groupe: 'protegee', taxonClass: 'Mammalia', taxonOrder: 'Tubulidentata', taxonFamily: 'Orycteropodidae', chassable: false },
  // Gibier d'eau et oiseaux des zones humides
  { scientificName: 'Nettapus auritus', frenchName: 'Anserelle naine', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Anseriformes', taxonFamily: 'Anatidae', chassable: true },
  { scientificName: 'Spatula clypeata', frenchName: 'Canard souchet', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Anseriformes', taxonFamily: 'Anatidae', chassable: true },
  { scientificName: 'Mareca penelope', frenchName: 'Canard siffleur', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Anseriformes', taxonFamily: 'Anatidae', chassable: true },
  { scientificName: 'Aythya nyroca', frenchName: 'Fuligule nyroca', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Anseriformes', taxonFamily: 'Anatidae', chassable: false },
  { scientificName: 'Anas crecca', frenchName: 'Sarcelle d hiver', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Anseriformes', taxonFamily: 'Anatidae', chassable: true },
  { scientificName: 'Numenius phaeopus', frenchName: 'Courlis corlieu', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Charadriiformes', taxonFamily: 'Scolopacidae', chassable: false },
  { scientificName: 'Tringa nebularia', frenchName: 'Chevalier aboyeur', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Charadriiformes', taxonFamily: 'Scolopacidae', chassable: false },
  { scientificName: 'Vanellus spinosus', frenchName: 'Vanneau éperonné', groupe: 'gibier-eau', taxonClass: 'Aves', taxonOrder: 'Charadriiformes', taxonFamily: 'Charadriidae', chassable: false },
  { scientificName: 'Ardea cinerea', frenchName: 'Héron cendré', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Pelecaniformes', taxonFamily: 'Ardeidae', chassable: false },
  { scientificName: 'Egretta garzetta', frenchName: 'Aigrette garzette', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Pelecaniformes', taxonFamily: 'Ardeidae', chassable: false },
  { scientificName: 'Ephippiorhynchus senegalensis', frenchName: 'Jabiru d Afrique', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Ciconiiformes', taxonFamily: 'Ciconiidae', chassable: false },
  { scientificName: 'Leptoptilos crumenifer', frenchName: 'Marabout d Afrique', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Ciconiiformes', taxonFamily: 'Ciconiidae', chassable: false },
  // Petite chasse : gallinacés, colombidés, gangas, outardes
  { scientificName: 'Pternistis ahantensis', frenchName: 'Francolin d Ahanta', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Galliformes', taxonFamily: 'Phasianidae', chassable: true },
  { scientificName: 'Coturnix coturnix', frenchName: 'Caille des blés', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Galliformes', taxonFamily: 'Phasianidae', chassable: true },
  { scientificName: 'Pterocles exustus', frenchName: 'Ganga à ventre brun', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Pterocliformes', taxonFamily: 'Pteroclidae', chassable: true },
  { scientificName: 'Streptopelia turtur', frenchName: 'Tourterelle des bois', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Columbiformes', taxonFamily: 'Columbidae', chassable: true },
  { scientificName: 'Streptopelia roseogrisea', frenchName: 'Tourterelle rieuse', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Columbiformes', taxonFamily: 'Columbidae', chassable: true },
  { scientificName: 'Oena capensis', frenchName: 'Tourtelette masquée', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Columbiformes', taxonFamily: 'Columbidae', chassable: true },
  { scientificName: 'Treron waalia', frenchName: 'Colombar waalia', groupe: 'petite-chasse', taxonClass: 'Aves', taxonOrder: 'Columbiformes', taxonFamily: 'Columbidae', chassable: true },
  { scientificName: 'Neotis denhami', frenchName: 'Outarde de Denham', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Otidiformes', taxonFamily: 'Otididae', chassable: false },
  { scientificName: 'Ardeotis arabs', frenchName: 'Outarde arabe', groupe: 'protegee', taxonClass: 'Aves', taxonOrder: 'Otidiformes', taxonFamily: 'Otididae', chassable: false },
  // Reptiles protégés fréquents en contrôle faune
  { scientificName: 'Varanus niloticus', frenchName: 'Varan du Nil', groupe: 'protegee', taxonClass: 'Reptilia', taxonOrder: 'Squamata', taxonFamily: 'Varanidae', chassable: false },
  { scientificName: 'Python sebae', frenchName: 'Python de Seba', groupe: 'protegee', taxonClass: 'Reptilia', taxonOrder: 'Squamata', taxonFamily: 'Pythonidae', chassable: false },
  { scientificName: 'Centrochelys sulcata', frenchName: 'Tortue sillonnée', groupe: 'protegee', taxonClass: 'Reptilia', taxonOrder: 'Testudines', taxonFamily: 'Testudinidae', chassable: false },
  { scientificName: 'Crocodylus suchus', frenchName: 'Crocodile d Afrique de l Ouest', groupe: 'protegee', taxonClass: 'Reptilia', taxonOrder: 'Crocodylia', taxonFamily: 'Crocodylidae', chassable: false },
];

export async function listAiTaxonomyOverview() {
  await ensureAiSpeciesTables();
  const [taxRes, mergedCatalog, officialCountRes] = await Promise.all([
    pg.query(`SELECT * FROM ai_species_taxonomy ORDER BY active DESC, french_name ASC`),
    loadMergedSpeciesCatalog(),
    pg.query(`SELECT COUNT(*)::int AS cnt FROM especes`).catch(() => ({ rows: [{ cnt: 0 }] })),
  ]);

  const items: AiTaxonomyEntry[] = (taxRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    scientificName: String(r.scientific_name),
    frenchName: String(r.french_name),
    aliases: r.aliases ? String(r.aliases) : null,
    groupe: String(r.groupe || 'faune'),
    taxonClass: r.taxon_class ? String(r.taxon_class) : null,
    taxonOrder: r.taxon_order ? String(r.taxon_order) : null,
    taxonFamily: r.taxon_family ? String(r.taxon_family) : null,
    source: String(r.source || 'manual'),
    externalTaxonId: r.external_taxon_id ? String(r.external_taxon_id) : null,
    chassable: Boolean(r.chassable),
    active: Boolean(r.active),
    addedByName: r.added_by_name ? String(r.added_by_name) : null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
  }));

  return {
    items,
    stats: {
      officialCatalogCount: Number(officialCountRes.rows?.[0]?.cnt || 0),
      builtinReferenceCount: SENEGAL_REFERENCE_FAUNA.length,
      customTaxonomyCount: items.length,
      activeCustomCount: items.filter((i) => i.active).length,
      totalFedToAi: mergedCatalog.length,
      westAfricaPresetCount: WEST_AFRICA_WILDLIFE_PRESET.length,
    },
  };
}

export async function searchExternalTaxonomy(params: {
  source: 'gbif' | 'inaturalist';
  query: string;
  limit?: number;
}): Promise<{ ok: boolean; items: ExternalTaxonCandidate[]; message: string }> {
  const q = params.query.trim();
  if (q.length < 2) {
    return { ok: false, items: [], message: 'Saisissez au moins 2 caractères pour rechercher.' };
  }
  const limit = Math.max(1, Math.min(25, Number(params.limit) || 15));
  const merged = await loadMergedSpeciesCatalog();
  const existingSciSet = new Set(merged.map((c) => normalizeTaxonString(c.scientificName || c.nom)));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    if (params.source === 'inaturalist') {
      const url = `https://api.inaturalist.org/v1/taxa/autocomplete?q=${encodeURIComponent(q)}&locale=fr&rank=species&per_page=${limit}`;
      const resp = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'SYSCoDi-TaxonClient/1.0' },
        signal: controller.signal,
      });
      if (!resp.ok) {
        return { ok: false, items: [], message: `Erreur iNaturalist HTTP ${resp.status}.` };
      }
      const data: any = await resp.json();
      const raw = Array.isArray(data?.results) ? data.results : [];
      const items: ExternalTaxonCandidate[] = raw
        .filter((t: any) => t?.name && String(t.rank || '').toLowerCase() === 'species')
        .map((t: any) => {
          const sci = String(t.name).trim();
          const fr = String(t.preferred_common_name || t.matched_term || sci).trim();
          return {
            scientificName: sci,
            frenchName: fr,
            taxonClass: t.iconic_taxon_name ? String(t.iconic_taxon_name) : null,
            taxonOrder: null,
            taxonFamily: null,
            externalTaxonId: String(t.id || ''),
            source: 'inaturalist' as const,
            alreadyPresent: existingSciSet.has(normalizeTaxonString(sci)),
          };
        });
      return {
        ok: true,
        items,
        message: `${items.length} espèce(s) trouvée(s) sur iNaturalist.`,
      };
    }

    // GBIF Backbone Taxonomy (API publique gratuite, zéro clé requise)
    const gbifUrl =
      `https://api.gbif.org/v1/species/search?q=${encodeURIComponent(q)}` +
      `&rank=SPECIES&status=ACCEPTED&datasetKey=d7dddbf4-2cf0-4f39-9b2a-bb099caae36c&limit=${limit}`;
    const resp = await fetch(gbifUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'SYSCoDi-TaxonClient/1.0' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { ok: false, items: [], message: `Erreur GBIF HTTP ${resp.status}.` };
    }
    const data: any = await resp.json();
    const raw = Array.isArray(data?.results) ? data.results : [];
    const seen = new Set<string>();
    const items: ExternalTaxonCandidate[] = [];

    for (const r of raw) {
      const sci = String(r.canonicalName || r.species || r.scientificName || '').trim();
      if (!sci) continue;
      const norm = normalizeTaxonString(sci);
      if (seen.has(norm)) continue;
      seen.add(norm);

      const vernaculars = Array.isArray(r.vernacularNames) ? r.vernacularNames : [];
      const frEntry = vernaculars.find((v: any) => {
        const lang = String(v?.language || '').toLowerCase();
        return lang === 'fra' || lang === 'fr' || lang === 'fre';
      });
      const fallbackEntry = vernaculars.find((v: any) => v?.vernacularName);
      const frenchName = String(frEntry?.vernacularName || fallbackEntry?.vernacularName || sci).trim();

      items.push({
        scientificName: sci,
        frenchName,
        taxonClass: r.class ? String(r.class) : null,
        taxonOrder: r.order ? String(r.order) : null,
        taxonFamily: r.family ? String(r.family) : null,
        externalTaxonId: String(r.key || r.nubKey || ''),
        source: 'gbif',
        alreadyPresent: existingSciSet.has(norm),
      });
    }

    return {
      ok: true,
      items,
      message: `${items.length} espèce(s) trouvée(s) sur GBIF Backbone.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      items: [],
      message: err?.message || 'Impossible de contacter la base taxonomique externe.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function upsertAiTaxonomyEntry(
  input: {
    scientificName: string;
    frenchName: string;
    aliases?: string | null;
    groupe?: string;
    taxonClass?: string | null;
    taxonOrder?: string | null;
    taxonFamily?: string | null;
    source?: string;
    externalTaxonId?: string | null;
    chassable?: boolean;
  },
  actorName?: string | null
): Promise<void> {
  await ensureAiSpeciesTables();
  const sci = input.scientificName.trim();
  const fr = input.frenchName.trim() || sci;
  if (!sci) throw new Error('Le nom scientifique est obligatoire.');

  await pg.query(
    `
      INSERT INTO ai_species_taxonomy (
        scientific_name, french_name, aliases, groupe,
        taxon_class, taxon_order, taxon_family,
        source, external_taxon_id, chassable, active, added_by_name, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, NOW())
      ON CONFLICT (scientific_name) DO UPDATE SET
        french_name = EXCLUDED.french_name,
        aliases = COALESCE(EXCLUDED.aliases, ai_species_taxonomy.aliases),
        groupe = COALESCE(NULLIF(EXCLUDED.groupe, ''), ai_species_taxonomy.groupe),
        taxon_class = COALESCE(EXCLUDED.taxon_class, ai_species_taxonomy.taxon_class),
        taxon_order = COALESCE(EXCLUDED.taxon_order, ai_species_taxonomy.taxon_order),
        taxon_family = COALESCE(EXCLUDED.taxon_family, ai_species_taxonomy.taxon_family),
        active = true,
        updated_at = NOW()
    `,
    [
      sci,
      fr,
      input.aliases?.trim() || null,
      (input.groupe || 'faune').trim(),
      input.taxonClass?.trim() || null,
      input.taxonOrder?.trim() || null,
      input.taxonFamily?.trim() || null,
      (input.source || 'manual').trim(),
      input.externalTaxonId?.trim() || null,
      Boolean(input.chassable),
      actorName || 'SuperAdmin',
    ]
  );
}

export async function importWestAfricaTaxonomyPreset(actorName?: string | null): Promise<{
  inserted: number;
  totalPreset: number;
}> {
  await ensureAiSpeciesTables();
  let inserted = 0;
  for (const sp of WEST_AFRICA_WILDLIFE_PRESET) {
    const res = await pg.query(
      `
        INSERT INTO ai_species_taxonomy (
          scientific_name, french_name, groupe,
          taxon_class, taxon_order, taxon_family,
          source, chassable, active, added_by_name
        ) VALUES ($1, $2, $3, $4, $5, $6, 'preset_wa', $7, true, $8)
        ON CONFLICT (scientific_name) DO NOTHING
        RETURNING id
      `,
      [
        sp.scientificName,
        sp.frenchName,
        sp.groupe,
        sp.taxonClass,
        sp.taxonOrder,
        sp.taxonFamily,
        sp.chassable,
        actorName || 'SuperAdmin',
      ]
    );
    if (res.rows?.length) inserted += 1;
  }
  return { inserted, totalPreset: WEST_AFRICA_WILDLIFE_PRESET.length };
}

export async function updateAiTaxonomyEntry(
  id: number,
  patch: { frenchName?: string; aliases?: string | null; groupe?: string; active?: boolean; chassable?: boolean }
): Promise<void> {
  await ensureAiSpeciesTables();
  const sets: string[] = [];
  const params: any[] = [];
  if (patch.frenchName !== undefined) {
    params.push(patch.frenchName.trim());
    sets.push(`french_name = $${params.length}`);
  }
  if (patch.aliases !== undefined) {
    params.push(patch.aliases?.trim() || null);
    sets.push(`aliases = $${params.length}`);
  }
  if (patch.groupe !== undefined) {
    params.push(patch.groupe.trim() || 'faune');
    sets.push(`groupe = $${params.length}`);
  }
  if (patch.active !== undefined) {
    params.push(Boolean(patch.active));
    sets.push(`active = $${params.length}`);
  }
  if (patch.chassable !== undefined) {
    params.push(Boolean(patch.chassable));
    sets.push(`chassable = $${params.length}`);
  }
  if (sets.length === 0) return;
  params.push(id);
  sets.push('updated_at = NOW()');
  await pg.query(`UPDATE ai_species_taxonomy SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
}

export async function deleteAiTaxonomyEntry(id: number): Promise<void> {
  await ensureAiSpeciesTables();
  await pg.query(`DELETE FROM ai_species_taxonomy WHERE id = $1`, [id]);
}
