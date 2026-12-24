import crypto from 'node:crypto';
import type { Request } from 'express';
import { pg } from '../db.js';
import { detectClientChannelFromHeaders } from './clientChannel.js';
import { extractClientIp } from './clientIp.js';
import { getRedisClient } from './redisClient.js';
import {
  CLIENT_TYPES,
  DEFAULT_FIELD_ALLOWED_DEVICES,
  DEFAULT_MANAGEMENT_ALLOWED_DEVICES,
  UUID_SOURCES,
  getDefaultAllowedDevicesForRole,
  isOfficialDeviceType,
  sanitizeAllowedDevices,
  type ClientType,
  type DeviceInfoPayload,
  type DeviceSecurityPolicyConfig,
  type DeviceUuidSource,
  type EmulatorDetectionMode,
  type OfficialDeviceType,
  type StoredLastDeviceInfo,
} from '../../shared/deviceSecurity.js';

const REDIS_TOKEN_VERSION_PREFIX = 'scodi:user_tv:';
const TOKEN_VERSION_TTL_MS = 15_000;
const CONFIG_CACHE_TTL_MS = 15_000;

let ensureTablesPromise: Promise<void> | null = null;
let cachedConfig: { value: DeviceSecurityPolicyConfig; expiresAt: number } | null = null;
const tokenVersionMemCache = new Map<number, { version: number; expiresAt: number }>();

function parseEnvBoolean(raw: string | undefined): boolean | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return null;
}

function parseEnvEmulatorMode(raw: string | undefined): EmulatorDetectionMode | null {
  if (!raw) return null;
  const v = raw.trim().toUpperCase();
  if (v === 'ENFORCE' || v === 'CALIBRATION') return v;
  return null;
}

/**
 * Bootstrap SQL idempotent (exécuté une seule fois par processus).
 * Garantit la présence des colonnes sur users et des tables de sécurité terminaux
 * même si la migration 0095 n'a pas encore été jouée manuellement.
 */
export async function ensureDeviceSecurityTables(): Promise<void> {
  if (ensureTablesPromise) return ensureTablesPromise;
  ensureTablesPromise = (async () => {
    try {
      await pg.query(`
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS allowed_devices JSONB NOT NULL DEFAULT '["WEB_BROWSER", "PHONE", "TABLET"]'::jsonb,
          ADD COLUMN IF NOT EXISTS allow_screenshots BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS strict_device_binding BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS bound_device_uuid VARCHAR(255) NULL,
          ADD COLUMN IF NOT EXISTS last_device_info JSONB NULL,
          ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
      `);

      await pg.query(`
        UPDATE users
        SET allowed_devices = '["WEB_BROWSER", "DESKTOP_APP", "PHONE", "TABLET"]'::jsonb
        WHERE (
            is_super_admin = TRUE
            OR role IN ('admin', 'agent', 'amodiataire', 'cites-applicant')
          )
          AND NOT (allowed_devices ? 'DESKTOP_APP');
      `);

      await pg.query(`
        CREATE TABLE IF NOT EXISTS allowed_client_builds (
          id SERIAL PRIMARY KEY,
          client_type VARCHAR(24) NOT NULL CHECK (client_type IN ('APK', 'DESKTOP')),
          app_channel VARCHAR(48) NOT NULL DEFAULT 'all',
          version_label VARCHAR(80) NOT NULL,
          signature_hash VARCHAR(128) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT true,
          deprecated_at TIMESTAMP NULL,
          notes TEXT NULL,
          registered_by_user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_allowed_client_builds_type_hash UNIQUE (client_type, signature_hash)
        );
      `);

      await pg.query(`
        CREATE TABLE IF NOT EXISTS device_security_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          enforce_device_policy BOOLEAN NOT NULL DEFAULT false,
          emulator_detection_mode VARCHAR(24) NOT NULL DEFAULT 'CALIBRATION' CHECK (emulator_detection_mode IN ('CALIBRATION', 'ENFORCE')),
          emulator_score_threshold INTEGER NOT NULL DEFAULT 60,
          calibration_started_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_by_user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL
        );
      `);

      await pg.query(`
        INSERT INTO device_security_settings (id, enforce_device_policy, emulator_detection_mode, emulator_score_threshold)
        VALUES (1, false, 'CALIBRATION', 60)
        ON CONFLICT (id) DO NOTHING;
      `);

      await pg.query(`
        CREATE TABLE IF NOT EXISTS device_security_audit_logs (
          id BIGSERIAL PRIMARY KEY,
          user_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
          username VARCHAR(120) NULL,
          action VARCHAR(80) NOT NULL,
          severity VARCHAR(16) NOT NULL DEFAULT 'info',
          client_type VARCHAR(24) NULL,
          device_type VARCHAR(32) NULL,
          device_uuid VARCHAR(255) NULL,
          uuid_source VARCHAR(32) NULL,
          ip_address VARCHAR(80) NULL,
          details JSONB NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);

      await pg.query(`
        CREATE INDEX IF NOT EXISTS idx_device_security_audit_created_at
          ON device_security_audit_logs (created_at DESC);
      `);
      await pg.query(`
        CREATE INDEX IF NOT EXISTS idx_device_security_audit_action
          ON device_security_audit_logs (action, created_at DESC);
      `);
    } catch (err) {
      ensureTablesPromise = null;
      throw err;
    }
  })();
  return ensureTablesPromise;
}

export function invalidateDeviceSecurityConfigCache(): void {
  cachedConfig = null;
}

export async function getDeviceSecurityConfig(): Promise<DeviceSecurityPolicyConfig> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }
  await ensureDeviceSecurityTables();
  const res = await pg.query(
    `SELECT enforce_device_policy, emulator_detection_mode, emulator_score_threshold,
            calibration_started_at, updated_at, updated_by_user_id
     FROM device_security_settings
     WHERE id = 1
     LIMIT 1`
  );
  const row = res.rows[0] || {};
  const envEnforce = parseEnvBoolean(process.env.ENFORCE_DEVICE_POLICY);
  const envEmulatorMode = parseEnvEmulatorMode(process.env.EMULATOR_DETECTION_MODE);

  const config: DeviceSecurityPolicyConfig = {
    enforceDevicePolicy: envEnforce !== null ? envEnforce : Boolean(row.enforce_device_policy),
    emulatorDetectionMode:
      envEmulatorMode !== null
        ? envEmulatorMode
        : row.emulator_detection_mode === 'ENFORCE'
          ? 'ENFORCE'
          : 'CALIBRATION',
    emulatorScoreThreshold: Number(row.emulator_score_threshold) || 60,
    calibrationStartedAt: row.calibration_started_at
      ? new Date(row.calibration_started_at).toISOString()
      : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
    updatedByUserId: row.updated_by_user_id ? Number(row.updated_by_user_id) : null,
    envEnforceOverride: envEnforce,
    envEmulatorModeOverride: envEmulatorMode,
  };

  cachedConfig = { value: config, expiresAt: now + CONFIG_CACHE_TTL_MS };
  return config;
}

export async function updateDeviceSecurityConfig(params: {
  enforceDevicePolicy?: boolean;
  emulatorDetectionMode?: EmulatorDetectionMode;
  emulatorScoreThreshold?: number;
  updatedByUserId: number;
}): Promise<DeviceSecurityPolicyConfig> {
  await ensureDeviceSecurityTables();
  const current = await getDeviceSecurityConfig();
  const nextEnforce =
    typeof params.enforceDevicePolicy === 'boolean'
      ? params.enforceDevicePolicy
      : current.enforceDevicePolicy;
  const nextMode: EmulatorDetectionMode =
    params.emulatorDetectionMode === 'ENFORCE' || params.emulatorDetectionMode === 'CALIBRATION'
      ? params.emulatorDetectionMode
      : current.emulatorDetectionMode;
  const nextThreshold =
    typeof params.emulatorScoreThreshold === 'number' &&
    Number.isFinite(params.emulatorScoreThreshold) &&
    params.emulatorScoreThreshold >= 20 &&
    params.emulatorScoreThreshold <= 100
      ? Math.round(params.emulatorScoreThreshold)
      : current.emulatorScoreThreshold;

  await pg.query(
    `UPDATE device_security_settings
     SET enforce_device_policy = $1,
         emulator_detection_mode = $2,
         emulator_score_threshold = $3,
         updated_at = NOW(),
         updated_by_user_id = $4
     WHERE id = 1`,
    [nextEnforce, nextMode, nextThreshold, params.updatedByUserId]
  );

  invalidateDeviceSecurityConfigCache();
  return getDeviceSecurityConfig();
}

export async function recordDeviceSecurityAudit(entry: {
  userId?: number | null;
  username?: string | null;
  action: string;
  severity?: 'info' | 'warning' | 'critical';
  clientType?: string | null;
  deviceType?: string | null;
  deviceUuid?: string | null;
  uuidSource?: string | null;
  ipAddress?: string | null;
  details?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    await ensureDeviceSecurityTables();
    await pg.query(
      `INSERT INTO device_security_audit_logs (
         user_id, username, action, severity,
         client_type, device_type, device_uuid, uuid_source,
         ip_address, details
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        entry.userId ?? null,
        entry.username ? String(entry.username).slice(0, 120) : null,
        String(entry.action || 'UNKNOWN').slice(0, 80),
        entry.severity || 'info',
        entry.clientType ? String(entry.clientType).slice(0, 24) : null,
        entry.deviceType ? String(entry.deviceType).slice(0, 32) : null,
        entry.deviceUuid ? String(entry.deviceUuid).slice(0, 255) : null,
        entry.uuidSource ? String(entry.uuidSource).slice(0, 32) : null,
        entry.ipAddress ? String(entry.ipAddress).slice(0, 80) : null,
        entry.details ? JSON.stringify(entry.details) : null,
      ]
    );
  } catch (err) {
    console.warn('[DEVICE-SECURITY] Erreur écriture audit_log:', err);
  }
}

/**
 * Purge de rétention : conserve indéfiniment toutes les actions ADMIN_%,
 * nettoie les journaux télémétriques non-admin plus anciens que retentionDays (90j par défaut).
 */
export async function pruneOldDeviceAuditLogs(retentionDays = 90): Promise<number> {
  try {
    await ensureDeviceSecurityTables();
    const safeDays = Math.max(30, Math.min(365, Math.round(retentionDays)));
    const res = await pg.query(
      `DELETE FROM device_security_audit_logs
       WHERE action NOT LIKE 'ADMIN_%'
         AND created_at < NOW() - ($1 || ' days')::interval
       RETURNING id`,
      [String(safeDays)]
    );
    return Array.isArray(res.rows) ? res.rows.length : 0;
  } catch {
    return 0;
  }
}

export async function getUserTokenVersion(userId: number): Promise<number> {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return 1;

  const now = Date.now();
  const mem = tokenVersionMemCache.get(uid);
  if (mem && mem.expiresAt > now) {
    return mem.version;
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.call('GET', `${REDIS_TOKEN_VERSION_PREFIX}${uid}`);
      if (raw !== null && raw !== undefined) {
        const parsed = Number(raw);
        if (Number.isInteger(parsed) && parsed > 0) {
          tokenVersionMemCache.set(uid, { version: parsed, expiresAt: now + TOKEN_VERSION_TTL_MS });
          return parsed;
        }
      }
    } catch {
      // Fallback PostgreSQL
    }
  }

  await ensureDeviceSecurityTables();
  const res = await pg.query(`SELECT token_version FROM users WHERE id = $1 LIMIT 1`, [uid]);
  const version = Math.max(1, Number(res.rows[0]?.token_version || 1));

  tokenVersionMemCache.set(uid, { version, expiresAt: now + TOKEN_VERSION_TTL_MS });
  if (redis) {
    try {
      await redis.call('SET', `${REDIS_TOKEN_VERSION_PREFIX}${uid}`, String(version), 'EX', '3600');
    } catch {
      // ignore
    }
  }
  return version;
}

export async function bumpUserTokenVersion(userId: number): Promise<number> {
  const uid = Number(userId);
  await ensureDeviceSecurityTables();
  const res = await pg.query(
    `UPDATE users
     SET token_version = COALESCE(token_version, 1) + 1,
         updated_at = NOW()
     WHERE id = $1
     RETURNING token_version`,
    [uid]
  );
  const nextVersion = Math.max(1, Number(res.rows[0]?.token_version || 1));
  tokenVersionMemCache.delete(uid);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.call('SET', `${REDIS_TOKEN_VERSION_PREFIX}${uid}`, String(nextVersion), 'EX', '3600');
    } catch {
      // ignore
    }
  }
  return nextVersion;
}

function inferDeviceTypeFromRequest(req: Request, clientType: ClientType): OfficialDeviceType {
  if (clientType === 'DESKTOP') return 'DESKTOP_APP';
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  if (clientType === 'WEB') return 'WEB_BROWSER';
  // APK heuristique de repli (quand un ancien APK n'envoie pas encore device_info)
  if (ua.includes('ipad') || ua.includes('tablet') || (ua.includes('android') && !ua.includes('mobile'))) {
    return 'TABLET';
  }
  return 'PHONE';
}

export function extractNormalizedDeviceInfo(req: Request): {
  info: DeviceInfoPayload;
  hasExplicitPayload: boolean;
} {
  const channelInfo = detectClientChannelFromHeaders(req.headers);
  const rawBodyDevice = (req.body as any)?.device_info;
  const hasExplicitPayload = Boolean(rawBodyDevice && typeof rawBodyDevice === 'object' && !Array.isArray(rawBodyDevice));

  const headerClientType = String(req.headers['x-client-type'] || '').trim().toUpperCase();
  let clientType: ClientType =
    channelInfo.channel === 'apk'
      ? 'APK'
      : channelInfo.channel === 'desktop'
        ? 'DESKTOP'
        : 'WEB';

  if (
    hasExplicitPayload &&
    typeof rawBodyDevice.client_type === 'string' &&
    (CLIENT_TYPES as readonly string[]).includes(rawBodyDevice.client_type.toUpperCase())
  ) {
    clientType = rawBodyDevice.client_type.toUpperCase() as ClientType;
  } else if ((CLIENT_TYPES as readonly string[]).includes(headerClientType)) {
    clientType = headerClientType as ClientType;
  }

  let deviceType: OfficialDeviceType = inferDeviceTypeFromRequest(req, clientType);
  if (hasExplicitPayload && isOfficialDeviceType(rawBodyDevice.device_type)) {
    deviceType = rawBodyDevice.device_type;
  }

  const rawUuidSource = hasExplicitPayload && typeof rawBodyDevice.uuid_source === 'string'
    ? rawBodyDevice.uuid_source.trim().toUpperCase()
    : '';
  const uuidSource: DeviceUuidSource | null = (UUID_SOURCES as readonly string[]).includes(rawUuidSource)
    ? (rawUuidSource as DeviceUuidSource)
    : clientType === 'WEB'
      ? 'WEB_FINGERPRINT'
      : null;

  const rawScore = hasExplicitPayload ? Number(rawBodyDevice.emulator_score ?? 0) : 0;
  const emulatorScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;

  const emulatorTriggers =
    hasExplicitPayload && Array.isArray(rawBodyDevice.emulator_triggers)
      ? rawBodyDevice.emulator_triggers
          .map((t: unknown) => String(t || '').trim().slice(0, 64))
          .filter(Boolean)
          .slice(0, 20)
      : [];

  const screenProtection =
    hasExplicitPayload && typeof rawBodyDevice.screen_protection_enabled === 'boolean'
      ? rawBodyDevice.screen_protection_enabled
      : null;

  const info: DeviceInfoPayload = {
    client_type: clientType,
    device_type: deviceType,
    device_uuid:
      hasExplicitPayload && typeof rawBodyDevice.device_uuid === 'string' && rawBodyDevice.device_uuid.trim()
        ? rawBodyDevice.device_uuid.trim().slice(0, 255)
        : null,
    uuid_source: uuidSource,
    device_name:
      hasExplicitPayload && typeof rawBodyDevice.device_name === 'string' && rawBodyDevice.device_name.trim()
        ? rawBodyDevice.device_name.trim().slice(0, 120)
        : null,
    os_info:
      hasExplicitPayload && typeof rawBodyDevice.os_info === 'string' && rawBodyDevice.os_info.trim()
        ? rawBodyDevice.os_info.trim().slice(0, 120)
        : null,
    app_signature_hash:
      hasExplicitPayload && typeof rawBodyDevice.app_signature_hash === 'string' && rawBodyDevice.app_signature_hash.trim()
        ? rawBodyDevice.app_signature_hash.trim().toLowerCase().slice(0, 128)
        : null,
    app_channel:
      hasExplicitPayload && typeof rawBodyDevice.app_channel === 'string' && rawBodyDevice.app_channel.trim()
        ? rawBodyDevice.app_channel.trim().slice(0, 48)
        : null,
    emulator_score: emulatorScore,
    emulator_triggers: emulatorTriggers,
    screen_protection_enabled: screenProtection,
  };

  return { info, hasExplicitPayload };
}

export interface LoginDeviceEvaluationResult {
  allowed: boolean;
  httpStatus?: number;
  errorCode?: string;
  errorMessage?: string;
  allowScreenshots: boolean;
  tokenVersion: number;
  updateRecommended: boolean;
  normalizedDeviceInfo: StoredLastDeviceInfo;
}

export async function evaluateLoginDeviceSecurity(params: {
  userId: number;
  username: string;
  role: string;
  isSuperAdmin: boolean;
  req: Request;
}): Promise<LoginDeviceEvaluationResult> {
  await ensureDeviceSecurityTables();
  const config = await getDeviceSecurityConfig();
  const ipAddress = extractClientIp(params.req);
  const userAgent = String(params.req.headers['user-agent'] || 'Unknown').slice(0, 320);

  const userRes = await pg.query(
    `SELECT allowed_devices, allow_screenshots, strict_device_binding,
            bound_device_uuid, token_version
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [params.userId]
  );
  const uRow = userRes.rows[0] || {};
  const defaultDevices = getDefaultAllowedDevicesForRole(params.role, params.isSuperAdmin);
  const allowedDevices = sanitizeAllowedDevices(uRow.allowed_devices, defaultDevices);
  const allowScreenshots = Boolean(uRow.allow_screenshots);
  const strictDeviceBinding = Boolean(uRow.strict_device_binding);
  const boundDeviceUuid: string | null =
    typeof uRow.bound_device_uuid === 'string' && uRow.bound_device_uuid.trim()
      ? uRow.bound_device_uuid.trim()
      : null;
  const tokenVersion = Math.max(1, Number(uRow.token_version || 1));

  const { info, hasExplicitPayload } = extractNormalizedDeviceInfo(params.req);
  let effectiveDeviceType: OfficialDeviceType = info.device_type;
  let updateRecommended = false;

  // 1. Calibration / Détection d'émulateur Android
  if (info.client_type === 'APK' && (info.emulator_score ?? 0) >= config.emulatorScoreThreshold) {
    if (config.emulatorDetectionMode === 'ENFORCE') {
      effectiveDeviceType = 'ANDROID_EMULATOR';
    } else {
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'EMULATOR_CALIBRATION_HIT',
        severity: 'warning',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        deviceUuid: info.device_uuid,
        uuidSource: info.uuid_source,
        ipAddress,
        details: {
          emulator_score: info.emulator_score,
          emulator_triggers: info.emulator_triggers,
          threshold: config.emulatorScoreThreshold,
          device_name: info.device_name,
        },
      });
    }
  }

  const storedInfo: StoredLastDeviceInfo = {
    ...info,
    device_type: effectiveDeviceType,
    ip: ipAddress,
    user_agent: userAgent,
    seen_at: new Date().toISOString(),
    update_recommended: false,
    is_inferred: !hasExplicitPayload,
  };

  // Garde-fou anti-lockout : le SuperAdmin sur Web/Desktop n'est jamais verrouillé hors de son compte
  const isSuperAdminSafeChannel =
    params.isSuperAdmin &&
    (effectiveDeviceType === 'WEB_BROWSER' || effectiveDeviceType === 'DESKTOP_APP');

  // 2. Vérification de signature de build (APK / DESKTOP uniquement)
  if (info.client_type === 'APK' || info.client_type === 'DESKTOP') {
    const activeCountRes = await pg.query(
      `SELECT COUNT(*)::int AS total
       FROM allowed_client_builds
       WHERE client_type = $1 AND is_active = true`,
      [info.client_type]
    );
    const activeBuildsCount = Number(activeCountRes.rows[0]?.total || 0);

    if (activeBuildsCount > 0) {
      if (!info.app_signature_hash) {
        if (config.enforceDevicePolicy && !isSuperAdminSafeChannel) {
          void recordDeviceSecurityAudit({
            userId: params.userId,
            username: params.username,
            action: 'BUILD_SIGNATURE_MISSING_BLOCKED',
            severity: 'critical',
            clientType: info.client_type,
            deviceType: effectiveDeviceType,
            deviceUuid: info.device_uuid,
            uuidSource: info.uuid_source,
            ipAddress,
            details: { reason: 'missing_app_signature_hash' },
          });
          return {
            allowed: false,
            httpStatus: 403,
            errorCode: 'BUILD_SIGNATURE_REQUIRED',
            errorMessage: "Version de l'application non vérifiée. Veuillez installer la version officielle à jour.",
            allowScreenshots,
            tokenVersion,
            updateRecommended: true,
            normalizedDeviceInfo: storedInfo,
          };
        }
        void recordDeviceSecurityAudit({
          userId: params.userId,
          username: params.username,
          action: 'POLICY_DRY_RUN',
          severity: 'warning',
          clientType: info.client_type,
          deviceType: effectiveDeviceType,
          deviceUuid: info.device_uuid,
          uuidSource: info.uuid_source,
          ipAddress,
          details: { reason: 'missing_app_signature_hash' },
        });
      } else {
        const buildRes = await pg.query(
          `SELECT id, version_label, deprecated_at
           FROM allowed_client_builds
           WHERE client_type = $1
             AND LOWER(signature_hash) = LOWER($2)
             AND is_active = true
           LIMIT 1`,
          [info.client_type, info.app_signature_hash]
        );
        if (buildRes.rows.length === 0) {
          if (config.enforceDevicePolicy && !isSuperAdminSafeChannel) {
            void recordDeviceSecurityAudit({
              userId: params.userId,
              username: params.username,
              action: 'BUILD_SIGNATURE_INVALID_BLOCKED',
              severity: 'critical',
              clientType: info.client_type,
              deviceType: effectiveDeviceType,
              deviceUuid: info.device_uuid,
              uuidSource: info.uuid_source,
              ipAddress,
              details: { signature_hash: info.app_signature_hash },
            });
            return {
              allowed: false,
              httpStatus: 403,
              errorCode: 'BUILD_SIGNATURE_INVALID',
              errorMessage: "Signature de l'application non autorisée. Veuillez télécharger l'application officielle SYSCoDi.",
              allowScreenshots,
              tokenVersion,
              updateRecommended: true,
              normalizedDeviceInfo: storedInfo,
            };
          }
          void recordDeviceSecurityAudit({
            userId: params.userId,
            username: params.username,
            action: 'POLICY_DRY_RUN',
            severity: 'warning',
            clientType: info.client_type,
            deviceType: effectiveDeviceType,
            deviceUuid: info.device_uuid,
            uuidSource: info.uuid_source,
            ipAddress,
            details: { reason: 'unregistered_signature_hash', signature_hash: info.app_signature_hash },
          });
        } else {
          const depAt = buildRes.rows[0].deprecated_at ? new Date(buildRes.rows[0].deprecated_at) : null;
          if (depAt && !Number.isNaN(depAt.getTime()) && depAt.getTime() <= Date.now()) {
            updateRecommended = true;
            storedInfo.update_recommended = true;
          }
        }
      }
    }
  }

  // 3. Absence de device_info explicite sur APK/DESKTOP en mode strict
  if (!hasExplicitPayload && (info.client_type === 'APK' || info.client_type === 'DESKTOP')) {
    if (config.enforceDevicePolicy && !isSuperAdminSafeChannel) {
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'DEVICE_INFO_REQUIRED_BLOCKED',
        severity: 'warning',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        ipAddress,
        details: { user_agent: userAgent },
      });
      return {
        allowed: false,
        httpStatus: 400,
        errorCode: 'DEVICE_INFO_REQUIRED',
        errorMessage: "Votre application doit être mise à jour pour transmettre l'empreinte de sécurité du terminal.",
        allowScreenshots,
        tokenVersion,
        updateRecommended: true,
        normalizedDeviceInfo: storedInfo,
      };
    }
    void recordDeviceSecurityAudit({
      userId: params.userId,
      username: params.username,
      action: 'POLICY_DRY_RUN',
      severity: 'info',
      clientType: info.client_type,
      deviceType: effectiveDeviceType,
      ipAddress,
      details: { reason: 'legacy_client_without_device_info' },
    });
  }

  // 4. Contrôle du type de terminal autorisé (allowed_devices)
  if (!allowedDevices.includes(effectiveDeviceType) && !isSuperAdminSafeChannel) {
    if (config.enforceDevicePolicy) {
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'DEVICE_TYPE_BLOCKED',
        severity: 'warning',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        deviceUuid: info.device_uuid,
        uuidSource: info.uuid_source,
        ipAddress,
        details: { allowed_devices: allowedDevices },
      });
      return {
        allowed: false,
        httpStatus: 403,
        errorCode:
          effectiveDeviceType === 'ANDROID_EMULATOR'
            ? 'EMULATOR_NOT_ALLOWED'
            : 'DEVICE_TYPE_NOT_ALLOWED',
        errorMessage:
          effectiveDeviceType === 'ANDROID_EMULATOR'
            ? "L'exécution sur émulateur Android n'est pas autorisée pour ce compte."
            : "Ce type de terminal n'est pas autorisé pour votre compte. Contactez le Super-Administrateur.",
        allowScreenshots,
        tokenVersion,
        updateRecommended,
        normalizedDeviceInfo: storedInfo,
      };
    }
    void recordDeviceSecurityAudit({
      userId: params.userId,
      username: params.username,
      action: 'POLICY_DRY_RUN',
      severity: 'warning',
      clientType: info.client_type,
      deviceType: effectiveDeviceType,
      deviceUuid: info.device_uuid,
      uuidSource: info.uuid_source,
      ipAddress,
      details: { reason: 'device_type_not_in_allowed_devices', allowed_devices: allowedDevices },
    });
  }

  // 5. Contrôle de protection anti-capture d'écran côté client (APK / DESKTOP)
  if (
    !allowScreenshots &&
    hasExplicitPayload &&
    (info.client_type === 'APK' || info.client_type === 'DESKTOP') &&
    info.screen_protection_enabled !== true &&
    !isSuperAdminSafeChannel
  ) {
    if (config.enforceDevicePolicy) {
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'SCREEN_PROTECTION_REQUIRED_BLOCKED',
        severity: 'critical',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        deviceUuid: info.device_uuid,
        uuidSource: info.uuid_source,
        ipAddress,
        details: { screen_protection_enabled: info.screen_protection_enabled },
      });
      return {
        allowed: false,
        httpStatus: 403,
        errorCode: 'SCREEN_PROTECTION_REQUIRED',
        errorMessage: "La protection d'écran doit être active sur votre terminal.",
        allowScreenshots,
        tokenVersion,
        updateRecommended,
        normalizedDeviceInfo: storedInfo,
      };
    }
    void recordDeviceSecurityAudit({
      userId: params.userId,
      username: params.username,
      action: 'POLICY_DRY_RUN',
      severity: 'warning',
      clientType: info.client_type,
      deviceType: effectiveDeviceType,
      deviceUuid: info.device_uuid,
      uuidSource: info.uuid_source,
      ipAddress,
      details: { reason: 'screen_protection_not_enabled' },
    });
  }

  // 6. Liaison stricte à un appareil unique (strict_device_binding)
  let newlyBoundUuid: string | null = null;
  if (strictDeviceBinding && info.device_uuid && !isSuperAdminSafeChannel) {
    if (!boundDeviceUuid) {
      newlyBoundUuid = info.device_uuid;
    } else if (boundDeviceUuid !== info.device_uuid) {
      if (config.enforceDevicePolicy) {
        void recordDeviceSecurityAudit({
          userId: params.userId,
          username: params.username,
          action: 'DEVICE_BINDING_MISMATCH_BLOCKED',
          severity: 'critical',
          clientType: info.client_type,
          deviceType: effectiveDeviceType,
          deviceUuid: info.device_uuid,
          uuidSource: info.uuid_source,
          ipAddress,
          details: { bound_device_uuid: boundDeviceUuid },
        });
        return {
          allowed: false,
          httpStatus: 403,
          errorCode: 'DEVICE_BINDING_MISMATCH',
          errorMessage:
            "Ce compte est lié à un autre appareil autorisé. Demandez au Super-Administrateur de délier l'ancien terminal.",
          allowScreenshots,
          tokenVersion,
          updateRecommended,
          normalizedDeviceInfo: storedInfo,
        };
      }
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'POLICY_DRY_RUN',
        severity: 'warning',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        deviceUuid: info.device_uuid,
        uuidSource: info.uuid_source,
        ipAddress,
        details: { reason: 'device_binding_mismatch', bound_device_uuid: boundDeviceUuid },
      });
    }
  }

  // Enregistrement non-bloquant de last_device_info (+ auto-liaison si premier appareil)
  try {
    if (newlyBoundUuid) {
      await pg.query(
        `UPDATE users
         SET last_device_info = $1::jsonb,
             bound_device_uuid = COALESCE(bound_device_uuid, $2),
             updated_at = NOW()
         WHERE id = $3`,
        [JSON.stringify(storedInfo), newlyBoundUuid, params.userId]
      );
      void recordDeviceSecurityAudit({
        userId: params.userId,
        username: params.username,
        action: 'DEVICE_AUTO_BOUND',
        severity: 'info',
        clientType: info.client_type,
        deviceType: effectiveDeviceType,
        deviceUuid: newlyBoundUuid,
        uuidSource: info.uuid_source,
        ipAddress,
      });
    } else {
      await pg.query(
        `UPDATE users
         SET last_device_info = $1::jsonb
         WHERE id = $2`,
        [JSON.stringify(storedInfo), params.userId]
      );
    }
  } catch (err) {
    console.warn('[DEVICE-SECURITY] Erreur mise à jour last_device_info:', err);
  }

  return {
    allowed: true,
    allowScreenshots,
    tokenVersion,
    updateRecommended,
    normalizedDeviceInfo: storedInfo,
  };
}

/**
 * Vérification temps-constant du jeton de déploiement CI/CD (X-Deploy-Token)
 * pour l'enregistrement automatisé des hashs app.asar / APK.
 */
export function verifyDeployBuildToken(rawHeaderToken: string | undefined): {
  valid: boolean;
  environment?: 'production' | 'staging';
} {
  if (!rawHeaderToken || typeof rawHeaderToken !== 'string') return { valid: false };
  const candidate = Buffer.from(rawHeaderToken.trim(), 'utf8');
  if (candidate.length < 16) return { valid: false };

  const candidates: Array<{ env: 'production' | 'staging'; secret: string | undefined }> = [
    { env: 'production', secret: process.env.DEPLOY_BUILD_TOKEN_PROD },
    { env: 'staging', secret: process.env.DEPLOY_BUILD_TOKEN_STAGING },
  ];

  for (const item of candidates) {
    if (!item.secret || item.secret.trim().length < 16) continue;
    const expected = Buffer.from(item.secret.trim(), 'utf8');
    if (expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate)) {
      return { valid: true, environment: item.env };
    }
  }
  return { valid: false };
}

export { DEFAULT_FIELD_ALLOWED_DEVICES, DEFAULT_MANAGEMENT_ALLOWED_DEVICES };
