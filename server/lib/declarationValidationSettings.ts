import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { generateUniqueActivityNumber } from './activityNumber.js';
import { emitCarnetUpdated } from './socketEvents.js';

export const GUIDE_DECLARATION_AUTO_IMMEDIATE_KEY = 'guide_declaration_auto_approve_immediate';
export const GUIDE_DECLARATION_AUTO_DELAY_HOURS_KEY = 'guide_declaration_auto_approve_delay_hours';

export const DEFAULT_GUIDE_DECLARATION_AUTO_IMMEDIATE = false;
export const DEFAULT_GUIDE_DECLARATION_AUTO_DELAY_HOURS = 24;

const CACHE_TTL_MS = 30_000;

export interface GuideDeclarationValidationConfig {
  autoApproveImmediate: boolean;
  autoApproveDelayHours: number;
}

let cachedConfig: { value: GuideDeclarationValidationConfig; expiresAt: number } | null = null;

function extractRows<T = any>(res: any): T[] {
  if (Array.isArray(res)) return res as T[];
  if (Array.isArray(res?.rows)) return res.rows as T[];
  return [];
}

export function clampAutoApproveDelayHours(raw: unknown): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num < 1) return DEFAULT_GUIDE_DECLARATION_AUTO_DELAY_HOURS;
  return Math.min(168, Math.max(1, num));
}

export async function getGuideDeclarationValidationConfig(): Promise<GuideDeclarationValidationConfig> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }

  try {
    const rows = extractRows<{ setting_key?: string; setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_key, setting_value
        FROM system_settings
        WHERE setting_key IN (${GUIDE_DECLARATION_AUTO_IMMEDIATE_KEY}, ${GUIDE_DECLARATION_AUTO_DELAY_HOURS_KEY})
      `)
    );

    let autoApproveImmediate = DEFAULT_GUIDE_DECLARATION_AUTO_IMMEDIATE;
    let autoApproveDelayHours = DEFAULT_GUIDE_DECLARATION_AUTO_DELAY_HOURS;

    for (const row of rows) {
      if (row.setting_key === GUIDE_DECLARATION_AUTO_IMMEDIATE_KEY) {
        autoApproveImmediate = String(row.setting_value || '').trim().toLowerCase() === 'true';
      } else if (row.setting_key === GUIDE_DECLARATION_AUTO_DELAY_HOURS_KEY) {
        autoApproveDelayHours = clampAutoApproveDelayHours(row.setting_value);
      }
    }

    const value = { autoApproveImmediate, autoApproveDelayHours };
    cachedConfig = { value, expiresAt: now + CACHE_TTL_MS };
    return value;
  } catch (err) {
    console.error('[declarationValidationSettings] lecture impossible:', err);
    return {
      autoApproveImmediate: DEFAULT_GUIDE_DECLARATION_AUTO_IMMEDIATE,
      autoApproveDelayHours: DEFAULT_GUIDE_DECLARATION_AUTO_DELAY_HOURS,
    };
  }
}

export async function saveGuideDeclarationValidationConfig(input: {
  autoApproveImmediate: boolean;
  autoApproveDelayHours: number;
}): Promise<GuideDeclarationValidationConfig> {
  const autoApproveImmediate = Boolean(input.autoApproveImmediate);
  const autoApproveDelayHours = clampAutoApproveDelayHours(input.autoApproveDelayHours);

  await db.execute(sql`
    INSERT INTO system_settings(setting_key, setting_value, description)
    VALUES (
      ${GUIDE_DECLARATION_AUTO_IMMEDIATE_KEY},
      ${autoApproveImmediate ? 'true' : 'false'},
      'Valider automatiquement les déclarations soumises par un guide sans action préalable du chasseur'
    )
    ON CONFLICT (setting_key) DO UPDATE SET
      setting_value = EXCLUDED.setting_value,
      description = EXCLUDED.description,
      updated_at = CURRENT_TIMESTAMP
  `);

  await db.execute(sql`
    INSERT INTO system_settings(setting_key, setting_value, description)
    VALUES (
      ${GUIDE_DECLARATION_AUTO_DELAY_HOURS_KEY},
      ${String(autoApproveDelayHours)},
      'Délai en heures avant validation automatique d''une déclaration de guide en attente'
    )
    ON CONFLICT (setting_key) DO UPDATE SET
      setting_value = EXCLUDED.setting_value,
      description = EXCLUDED.description,
      updated_at = CURRENT_TIMESTAMP
  `);

  const value = { autoApproveImmediate, autoApproveDelayHours };
  cachedConfig = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

/**
 * Valide automatiquement les déclarations de guides en attente dont le délai configuré est dépassé.
 * Idempotent et sûr en exécution concurrente (UPDATE ... WHERE status = 'pending' RETURNING).
 */
export async function autoApproveExpiredGuideDeclarations(app?: any): Promise<number> {
  const config = await getGuideDeclarationValidationConfig();
  const delayHours = clampAutoApproveDelayHours(config.autoApproveDelayHours);

  const pendingRows = extractRows<any>(
    await db.execute(sql`
      SELECT id
      FROM declaration_especes
      WHERE status = 'pending'
        AND guide_id IS NOT NULL
        AND created_at <= NOW() - (${delayHours} * INTERVAL '1 hour')
      ORDER BY created_at ASC
      LIMIT 100
    `)
  );

  let approvedCount = 0;

  for (const candidate of pendingRows) {
    const declId = Number(candidate?.id);
    if (!Number.isInteger(declId) || declId <= 0) continue;

    const updatedRows = extractRows<any>(
      await db.execute(sql`
        UPDATE declaration_especes
        SET status = 'approved',
            reviewed_at = NOW(),
            review_notes = ${`Validation automatique après délai de ${delayHours}h`},
            version = COALESCE(version, 1) + 1
        WHERE id = ${declId}
          AND status = 'pending'
        RETURNING
          id, user_id, hunter_id, guide_id, permit_id, permit_number,
          espece_id, nom_espece, nom_scientifique, sexe, quantity,
          location, lat, lon, region, departement, arrondissement, commune,
          photo_data, photo_mime, photo_name, domain_id, created_at
      `)
    );

    const decl = updatedRows[0];
    if (!decl) continue;

    const existsRows = extractRows<any>(
      await db.execute(sql`
        SELECT id FROM hunting_activities
        WHERE source_type = 'guide_declaration' AND source_id = ${declId}
        LIMIT 1
      `)
    );

    if (!existsRows[0]) {
      const activityNumber = await generateUniqueActivityNumber(Number(decl.hunter_id));
      await db.execute(sql`
        INSERT INTO hunting_activities (
          activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
          scientific_name, sex, quantity, location, lat, lon,
          region, departement, arrondissement, commune,
          hunting_date, photo_data, photo_mime, photo_name,
          source_type, source_id, domain_id, created_at
        ) VALUES (
          ${activityNumber}, ${decl.hunter_id}, ${decl.permit_id}, ${decl.permit_number},
          ${decl.espece_id}, ${decl.nom_espece}, ${decl.nom_scientifique},
          ${decl.sexe}, ${decl.quantity || 1}, ${decl.location},
          ${decl.lat}, ${decl.lon},
          ${decl.region ?? null}, ${decl.departement ?? null}, ${decl.arrondissement ?? null}, ${decl.commune ?? null},
          ${decl.created_at}, ${decl.photo_data}, ${decl.photo_mime}, ${decl.photo_name},
          'guide_declaration', ${declId}, ${decl.domain_id ?? null}, COALESCE(${decl.created_at}, NOW())
        )
      `);
    }

    approvedCount += 1;

    if (app) {
      void emitCarnetUpdated(app, {
        userId: decl.user_id != null ? Number(decl.user_id) : null,
        hunterId: decl.hunter_id != null ? Number(decl.hunter_id) : null,
        guideId: decl.guide_id != null ? Number(decl.guide_id) : null,
        action: 'approved',
        activityId: declId,
      });
    }
  }

  return approvedCount;
}
