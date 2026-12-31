import fs from 'node:fs';
import path from 'node:path';
import { pg } from '../db.js';

export type OtaPlatformType = 'apk' | 'desktop' | 'web';

export interface OtaBundleCatalogEntry {
  bundleId: string;
  version: string;
  minVersionCode: number;
  checksum: string;
  zipFilename: string;
  zipSizeBytes: number;
  notes: string | null;
  publishedAt: string;
  createdAt: string;
  fileAvailable: boolean;
}

export interface OtaChannelReleaseRecord {
  channelKey: string;
  appLabel: string;
  platformType: OtaPlatformType;
  domainCode: string;
  activeBundleId: string | null;
  activeVersion: string | null;
  activeChecksum: string | null;
  activePublishedAt: string | null;
  previousBundleId: string | null;
  minVersionCode: number;
  autoPublish: boolean;
  mandatory: boolean;
  paused: boolean;
  releaseNotes: string | null;
  isBuiltin: boolean;
  updatedByName: string | null;
  updatedAt: string;
  manifestUrl: string;
}

export interface OtaChannelAuditEntry {
  id: number;
  channelKey: string;
  action: string;
  fromBundleId: string | null;
  toBundleId: string | null;
  actorName: string | null;
  details: Record<string, any>;
  createdAt: string;
}

export interface OtaActor {
  id: number | null;
  name: string;
}

export interface PublicOtaManifest {
  bundleId: string;
  version: string;
  minVersionCode: number;
  url: string;
  checksum: string;
  mandatory: boolean;
  notes: string;
  publishedAt: string;
  channel: string;
}

const CHANNEL_KEY_REGEX = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const BUNDLE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const ZIP_FILENAME_REGEX = /^[a-zA-Z0-9._-]+\.zip$/;
const MAX_PERSISTED_BUNDLES = 15;

const BUILTIN_CHANNELS: Array<{
  channelKey: string;
  appLabel: string;
  platformType: OtaPlatformType;
  domainCode: string;
  minVersionCode: number;
  autoPublish: boolean;
}> = [
  {
    channelKey: 'chasse',
    appLabel: 'SN Chasse APK',
    platformType: 'apk',
    domainCode: 'CHASSE',
    minVersionCode: 5,
    autoPublish: true,
  },
  {
    channelKey: 'alerte',
    appLabel: 'EF Alerte APK',
    platformType: 'apk',
    domainCode: 'ALERTE',
    minVersionCode: 5,
    autoPublish: true,
  },
  {
    channelKey: 'cites',
    appLabel: 'SN e-CITES APK',
    platformType: 'apk',
    domainCode: 'CITES',
    minVersionCode: 5,
    autoPublish: true,
  },
  {
    channelKey: 'desktop-chasse',
    appLabel: 'SN Chasse Desktop',
    platformType: 'desktop',
    domainCode: 'CHASSE',
    minVersionCode: 1,
    autoPublish: true,
  },
  {
    channelKey: 'web',
    appLabel: 'SYSCoDi Web',
    platformType: 'web',
    domainCode: 'GLOBAL',
    minVersionCode: 1,
    autoPublish: true,
  },
];

let otaTablesReady = false;
let otaTablesInitPromise: Promise<void> | null = null;

function getOtaBaseUrl(): string {
  return (process.env.OTA_BASE_URL || process.env.VITE_OTA_BASE_URL || 'https://syscodi.org/ota')
    .trim()
    .replace(/\/+$/, '');
}

function getDistOtaDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'client', 'dist', 'ota'),
    path.resolve(process.cwd(), '..', 'client', 'dist', 'ota'),
    '/opt/scodi/current/client/dist/ota',
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

export function getPersistentBundlesDir(): string {
  const envDir = process.env.OTA_PERSISTENT_DIR?.trim();
  if (envDir) return envDir;
  // En production VPS, systemd ProtectSystem=strict autorise l'écriture dans /var/lib/scodi/uploads
  if (fs.existsSync('/var/lib/scodi/uploads')) {
    return '/var/lib/scodi/uploads/ota-bundles';
  }
  if (fs.existsSync('/var/lib/scodi')) {
    return '/var/lib/scodi/ota-bundles';
  }
  return path.join(getDistOtaDir(), 'bundles');
}

function ensurePersistentDirSafe(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function isValidChannelKey(key: string): boolean {
  return CHANNEL_KEY_REGEX.test(key);
}

export function resolveBundleZipPath(rawFilename: string): string | null {
  const safeName = path.basename(String(rawFilename || '').trim());
  if (!safeName || !ZIP_FILENAME_REGEX.test(safeName)) return null;

  const candidateDirs = Array.from(
    new Set([
      getPersistentBundlesDir(),
      '/var/lib/scodi/uploads/ota-bundles',
      '/var/lib/scodi/ota-bundles',
      path.join(getDistOtaDir(), 'bundles'),
    ])
  );

  for (const dir of candidateDirs) {
    try {
      const resolved = path.resolve(path.join(dir, safeName));
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function ensureOtaChannelTables(): Promise<void> {
  if (otaTablesReady) return;
  if (otaTablesInitPromise) return otaTablesInitPromise;

  otaTablesInitPromise = (async () => {
    try {
      await pg.query(`
        DO $$
        BEGIN
          PERFORM pg_advisory_xact_lock(88421011);

          CREATE TABLE IF NOT EXISTS ota_bundles_catalog (
            bundle_id VARCHAR(64) PRIMARY KEY,
            version VARCHAR(40) NOT NULL DEFAULT '1.2.3',
            min_version_code INTEGER NOT NULL DEFAULT 5,
            checksum VARCHAR(128) NOT NULL,
            zip_filename VARCHAR(255) NOT NULL,
            zip_size_bytes BIGINT NOT NULL DEFAULT 0,
            notes TEXT,
            published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_ota_bundles_catalog_created ON ota_bundles_catalog (created_at DESC);

          CREATE TABLE IF NOT EXISTS ota_channel_releases (
            channel_key VARCHAR(48) PRIMARY KEY,
            app_label VARCHAR(120) NOT NULL,
            platform_type VARCHAR(16) NOT NULL DEFAULT 'apk',
            domain_code VARCHAR(48) NOT NULL DEFAULT 'GLOBAL',
            active_bundle_id VARCHAR(64) REFERENCES ota_bundles_catalog(bundle_id) ON DELETE SET NULL,
            previous_bundle_id VARCHAR(64) REFERENCES ota_bundles_catalog(bundle_id) ON DELETE SET NULL,
            min_version_code INTEGER NOT NULL DEFAULT 5,
            auto_publish BOOLEAN NOT NULL DEFAULT true,
            mandatory BOOLEAN NOT NULL DEFAULT false,
            paused BOOLEAN NOT NULL DEFAULT false,
            release_notes TEXT,
            is_builtin BOOLEAN NOT NULL DEFAULT false,
            updated_by_id INTEGER,
            updated_by_name VARCHAR(180),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS ota_channel_audit_logs (
            id SERIAL PRIMARY KEY,
            channel_key VARCHAR(48) NOT NULL,
            action VARCHAR(32) NOT NULL,
            from_bundle_id VARCHAR(64),
            to_bundle_id VARCHAR(64),
            actor_user_id INTEGER,
            actor_name VARCHAR(180),
            details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_ota_channel_audit_created ON ota_channel_audit_logs (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_ota_channel_audit_channel ON ota_channel_audit_logs (channel_key, created_at DESC);
        END $$;
      `);

      // Garantir la présence des canaux intégrés (APK Chasse, Alerte, e-CITES, Desktop Chasse, Web)
      for (const ch of BUILTIN_CHANNELS) {
        await pg.query(
          `
            INSERT INTO ota_channel_releases (
              channel_key, app_label, platform_type, domain_code,
              min_version_code, auto_publish, is_builtin
            ) VALUES ($1, $2, $3, $4, $5, $6, true)
            ON CONFLICT (channel_key) DO NOTHING
          `,
          [ch.channelKey, ch.appLabel, ch.platformType, ch.domainCode, ch.minVersionCode, ch.autoPublish]
        );
      }

      otaTablesReady = true;
    } catch (err: any) {
      if (err?.code === '23505' && String(err?.constraint_name || '').includes('pg_type_typname_nsp_index')) {
        otaTablesReady = true;
        return;
      }
      throw err;
    } finally {
      otaTablesInitPromise = null;
    }
  })();

  return otaTablesInitPromise;
}

async function pruneOldPersistedBundles(): Promise<void> {
  try {
    const dir = getPersistentBundlesDir();
    if (!fs.existsSync(dir)) return;

    // Protéger les bundles actuellement référencés par un canal actif ou précédent
    const refRes = await pg.query(`
      SELECT DISTINCT b.zip_filename
      FROM ota_bundles_catalog b
      INNER JOIN ota_channel_releases c
        ON c.active_bundle_id = b.bundle_id OR c.previous_bundle_id = b.bundle_id
    `);
    const protectedFiles = new Set<string>(
      (refRes.rows || []).map((r: any) => String(r.zip_filename || '')).filter(Boolean)
    );

    const files = fs
      .readdirSync(dir)
      .filter((f) => ZIP_FILENAME_REGEX.test(f))
      .map((f) => {
        const full = path.join(dir, f);
        const stat = fs.statSync(full);
        return { name: f, full, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (let i = MAX_PERSISTED_BUNDLES; i < files.length; i += 1) {
      if (!protectedFiles.has(files[i].name)) {
        try {
          fs.unlinkSync(files[i].full);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Synchronise le build courant présent dans client/dist/ota/ avec le catalogue PostgreSQL
 * et persiste le ZIP sur disque pour garantir des rollbacks fiables par canal.
 * Met à jour uniquement les canaux configurés en `auto_publish = true` et non en pause.
 */
export async function syncCurrentBuildToOtaCatalog(actor?: OtaActor): Promise<{
  synced: boolean;
  bundleId: string | null;
  autoUpdatedChannels: string[];
}> {
  await ensureOtaChannelTables();

  const distOtaDir = getDistOtaDir();
  const manifestCandidates = [
    path.join(distOtaDir, 'chasse', 'manifest.json'),
    path.join(distOtaDir, 'alerte', 'manifest.json'),
    path.join(distOtaDir, 'cites', 'manifest.json'),
  ];

  let rawManifest: any = null;
  for (const candidate of manifestCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        rawManifest = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        break;
      } catch {
        // try next
      }
    }
  }

  if (!rawManifest || typeof rawManifest.bundleId !== 'string' || !BUNDLE_ID_REGEX.test(rawManifest.bundleId)) {
    return { synced: false, bundleId: null, autoUpdatedChannels: [] };
  }

  const bundleId = String(rawManifest.bundleId).trim();
  const version = String(rawManifest.version || '1.2.3').trim();
  const minVersionCode = Math.max(1, Number(rawManifest.minVersionCode) || 5);
  const checksum = String(rawManifest.checksum || '').trim();
  const zipFilename = path.basename(String(rawManifest.url || `scodi-${bundleId}.zip`));
  const notes = rawManifest.notes ? String(rawManifest.notes).trim() : `Mise à jour SCODI v${version}`;
  const publishedAt = rawManifest.publishedAt ? new Date(rawManifest.publishedAt).toISOString() : new Date().toISOString();

  if (!checksum || !ZIP_FILENAME_REGEX.test(zipFilename)) {
    return { synced: false, bundleId: null, autoUpdatedChannels: [] };
  }

  // Copier le ZIP vers le dossier persistant (/var/lib/scodi/ota-bundles) s'il est distinct
  const srcZipPath = path.join(distOtaDir, 'bundles', zipFilename);
  let zipSizeBytes = 0;
  if (fs.existsSync(srcZipPath)) {
    try {
      zipSizeBytes = fs.statSync(srcZipPath).size;
      const persistDir = getPersistentBundlesDir();
      if (path.resolve(persistDir) !== path.resolve(path.dirname(srcZipPath)) && ensurePersistentDirSafe(persistDir)) {
        const dstZipPath = path.join(persistDir, zipFilename);
        if (!fs.existsSync(dstZipPath)) {
          fs.copyFileSync(srcZipPath, dstZipPath);
        }
      }
    } catch (err: any) {
      console.warn('[otaChannelsService] Copie ZIP persistant ignorée:', err?.message || err);
    }
  } else {
    const existing = resolveBundleZipPath(zipFilename);
    if (existing) {
      try {
        zipSizeBytes = fs.statSync(existing).size;
      } catch {
        // ignore
      }
    }
  }

  await pg.query(
    `
      INSERT INTO ota_bundles_catalog (
        bundle_id, version, min_version_code, checksum, zip_filename, zip_size_bytes, notes, published_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
      ON CONFLICT (bundle_id) DO UPDATE SET
        version = EXCLUDED.version,
        checksum = EXCLUDED.checksum,
        zip_filename = EXCLUDED.zip_filename,
        zip_size_bytes = CASE WHEN EXCLUDED.zip_size_bytes > 0 THEN EXCLUDED.zip_size_bytes ELSE ota_bundles_catalog.zip_size_bytes END
    `,
    [bundleId, version, minVersionCode, checksum, zipFilename, zipSizeBytes, notes, publishedAt]
  );

  // Mettre à jour uniquement les canaux en publication automatique (et non en pause)
  const autoChannelsRes = await pg.query(
    `
      SELECT channel_key, active_bundle_id
      FROM ota_channel_releases
      WHERE auto_publish = true AND paused = false
    `
  );
  const autoUpdatedChannels: string[] = [];

  for (const row of autoChannelsRes.rows || []) {
    const chKey = String(row.channel_key);
    const prevId = row.active_bundle_id ? String(row.active_bundle_id) : null;
    if (prevId === bundleId) continue;

    await pg.query(
      `
        UPDATE ota_channel_releases
        SET
          previous_bundle_id = CASE WHEN active_bundle_id IS NOT NULL AND active_bundle_id <> $2 THEN active_bundle_id ELSE previous_bundle_id END,
          active_bundle_id = $2,
          updated_by_id = $3,
          updated_by_name = $4,
          updated_at = NOW()
        WHERE channel_key = $1
      `,
      [chKey, bundleId, actor?.id ?? null, actor?.name || 'Déploiement automatique']
    );

    await pg.query(
      `
        INSERT INTO ota_channel_audit_logs (
          channel_key, action, from_bundle_id, to_bundle_id, actor_user_id, actor_name, details_json
        ) VALUES ($1, 'auto_sync', $2, $3, $4, $5, $6::jsonb)
      `,
      [
        chKey,
        prevId,
        bundleId,
        actor?.id ?? null,
        actor?.name || 'Déploiement automatique',
        JSON.stringify({ version }),
      ]
    );
    autoUpdatedChannels.push(chKey);
  }

  void pruneOldPersistedBundles();

  return { synced: true, bundleId, autoUpdatedChannels };
}

/**
 * Construit le manifeste OTA dynamique d'un canal précis pour les clients (APK / Desktop / Web).
 * Retourne `null` si le canal est en pause ou sans bundle actif (aucune mise à jour envoyée à ce client).
 */
export async function getPublicManifestForChannel(channelKey: string): Promise<PublicOtaManifest | null> {
  const cleanKey = String(channelKey || '').trim().toLowerCase();
  if (!isValidChannelKey(cleanKey)) return null;

  await ensureOtaChannelTables();

  const res = await pg.query(
    `
      SELECT
        c.channel_key, c.active_bundle_id, c.min_version_code, c.mandatory, c.paused, c.release_notes,
        b.bundle_id, b.version, b.checksum, b.zip_filename, b.notes AS bundle_notes, b.published_at
      FROM ota_channel_releases c
      LEFT JOIN ota_bundles_catalog b ON b.bundle_id = c.active_bundle_id
      WHERE c.channel_key = $1
      LIMIT 1
    `,
    [cleanKey]
  );

  const row = res.rows?.[0];
  if (!row) {
    // Repli rétrocompatible sur le manifeste statique si un canal inconnu existe sur disque
    const fallbackPath = path.join(getDistOtaDir(), cleanKey, 'manifest.json');
    if (fs.existsSync(fallbackPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
        return {
          bundleId: String(parsed.bundleId),
          version: String(parsed.version || '1.2.3'),
          minVersionCode: Number(parsed.minVersionCode) || 5,
          url: String(parsed.url),
          checksum: String(parsed.checksum),
          mandatory: Boolean(parsed.mandatory),
          notes: String(parsed.notes || 'Mise à jour SCODI'),
          publishedAt: String(parsed.publishedAt || new Date().toISOString()),
          channel: cleanKey,
        };
      } catch {
        return null;
      }
    }
    return null;
  }

  if (row.paused || !row.bundle_id) {
    return null;
  }

  const baseUrl = getOtaBaseUrl();
  const safeZip = path.basename(String(row.zip_filename || `scodi-${row.bundle_id}.zip`));

  return {
    bundleId: String(row.bundle_id),
    version: String(row.version || '1.2.3'),
    minVersionCode: Math.max(1, Number(row.min_version_code) || 1),
    url: `${baseUrl}/bundles/${safeZip}`,
    checksum: String(row.checksum),
    mandatory: Boolean(row.mandatory),
    notes: String(row.release_notes || row.bundle_notes || `Mise à jour SCODI v${row.version || '1.2.3'}`),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : new Date().toISOString(),
    channel: cleanKey,
  };
}

export async function getOtaChannelsOverview(): Promise<{
  channels: OtaChannelReleaseRecord[];
  bundles: OtaBundleCatalogEntry[];
  auditLogs: OtaChannelAuditEntry[];
  stats: {
    totalChannels: number;
    activeChannels: number;
    pausedChannels: number;
    manualChannels: number;
    totalBundles: number;
    latestBundleId: string | null;
  };
}> {
  await ensureOtaChannelTables();

  const [channelsRes, bundlesRes, logsRes] = await Promise.all([
    pg.query(`
      SELECT
        c.*,
        b.version AS active_version,
        b.checksum AS active_checksum,
        b.published_at AS active_published_at
      FROM ota_channel_releases c
      LEFT JOIN ota_bundles_catalog b ON b.bundle_id = c.active_bundle_id
      ORDER BY
        CASE c.platform_type WHEN 'apk' THEN 1 WHEN 'desktop' THEN 2 ELSE 3 END,
        c.is_builtin DESC,
        c.channel_key ASC
    `),
    pg.query(`
      SELECT *
      FROM ota_bundles_catalog
      ORDER BY created_at DESC
      LIMIT 30
    `),
    pg.query(`
      SELECT *
      FROM ota_channel_audit_logs
      ORDER BY created_at DESC
      LIMIT 120
    `),
  ]);

  const baseUrl = getOtaBaseUrl();

  const channels: OtaChannelReleaseRecord[] = (channelsRes.rows || []).map((r: any) => ({
    channelKey: String(r.channel_key),
    appLabel: String(r.app_label),
    platformType: (r.platform_type || 'apk') as OtaPlatformType,
    domainCode: String(r.domain_code || 'GLOBAL'),
    activeBundleId: r.active_bundle_id ? String(r.active_bundle_id) : null,
    activeVersion: r.active_version ? String(r.active_version) : null,
    activeChecksum: r.active_checksum ? String(r.active_checksum) : null,
    activePublishedAt: r.active_published_at ? new Date(r.active_published_at).toISOString() : null,
    previousBundleId: r.previous_bundle_id ? String(r.previous_bundle_id) : null,
    minVersionCode: Number(r.min_version_code) || 1,
    autoPublish: Boolean(r.auto_publish),
    mandatory: Boolean(r.mandatory),
    paused: Boolean(r.paused),
    releaseNotes: r.release_notes ? String(r.release_notes) : null,
    isBuiltin: Boolean(r.is_builtin),
    updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    manifestUrl: `${baseUrl}/${String(r.channel_key)}/manifest.json`,
  }));

  const bundles: OtaBundleCatalogEntry[] = (bundlesRes.rows || []).map((r: any) => {
    const zipFilename = String(r.zip_filename || '');
    return {
      bundleId: String(r.bundle_id),
      version: String(r.version || '1.2.3'),
      minVersionCode: Number(r.min_version_code) || 5,
      checksum: String(r.checksum || ''),
      zipFilename,
      zipSizeBytes: Number(r.zip_size_bytes) || 0,
      notes: r.notes ? String(r.notes) : null,
      publishedAt: r.published_at ? new Date(r.published_at).toISOString() : new Date().toISOString(),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      fileAvailable: Boolean(resolveBundleZipPath(zipFilename)),
    };
  });

  const auditLogs: OtaChannelAuditEntry[] = (logsRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    channelKey: String(r.channel_key),
    action: String(r.action),
    fromBundleId: r.from_bundle_id ? String(r.from_bundle_id) : null,
    toBundleId: r.to_bundle_id ? String(r.to_bundle_id) : null,
    actorName: r.actor_name ? String(r.actor_name) : null,
    details: r.details_json && typeof r.details_json === 'object' ? r.details_json : {},
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
  }));

  return {
    channels,
    bundles,
    auditLogs,
    stats: {
      totalChannels: channels.length,
      activeChannels: channels.filter((c) => !c.paused && Boolean(c.activeBundleId)).length,
      pausedChannels: channels.filter((c) => c.paused).length,
      manualChannels: channels.filter((c) => !c.autoPublish).length,
      totalBundles: bundles.length,
      latestBundleId: bundles[0]?.bundleId ?? null,
    },
  };
}

export async function createOtaChannel(
  input: {
    channelKey: string;
    appLabel: string;
    platformType: OtaPlatformType;
    domainCode: string;
    minVersionCode?: number;
    autoPublish?: boolean;
    mandatory?: boolean;
    releaseNotes?: string | null;
  },
  actor: OtaActor
): Promise<void> {
  await ensureOtaChannelTables();
  const cleanKey = input.channelKey.trim().toLowerCase();
  if (!isValidChannelKey(cleanKey)) {
    throw new Error('Clé de canal invalide (lettres minuscules, chiffres, tirets et underscores uniquement).');
  }

  const existing = await pg.query(
    `SELECT channel_key FROM ota_channel_releases WHERE channel_key = $1 LIMIT 1`,
    [cleanKey]
  );
  if (existing.rows?.length) {
    throw new Error(`Le canal "${cleanKey}" existe déjà.`);
  }

  await pg.query(
    `
      INSERT INTO ota_channel_releases (
        channel_key, app_label, platform_type, domain_code,
        min_version_code, auto_publish, mandatory, paused, release_notes,
        is_builtin, updated_by_id, updated_by_name, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, false, $9, $10, NOW())
    `,
    [
      cleanKey,
      input.appLabel.trim(),
      input.platformType,
      input.domainCode.trim().toUpperCase() || 'GLOBAL',
      Math.max(1, Number(input.minVersionCode) || 1),
      Boolean(input.autoPublish),
      Boolean(input.mandatory),
      input.releaseNotes?.trim() || null,
      actor.id,
      actor.name,
    ]
  );

  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, actor_user_id, actor_name, details_json
      ) VALUES ($1, 'create_channel', $2, $3, $4::jsonb)
    `,
    [
      cleanKey,
      actor.id,
      actor.name,
      JSON.stringify({
        appLabel: input.appLabel.trim(),
        platformType: input.platformType,
        domainCode: input.domainCode.trim().toUpperCase() || 'GLOBAL',
      }),
    ]
  );
}

export async function updateOtaChannelConfig(
  channelKey: string,
  patch: {
    appLabel?: string;
    domainCode?: string;
    minVersionCode?: number;
    autoPublish?: boolean;
    mandatory?: boolean;
    paused?: boolean;
    releaseNotes?: string | null;
  },
  actor: OtaActor
): Promise<void> {
  await ensureOtaChannelTables();
  const cleanKey = channelKey.trim().toLowerCase();
  const existingRes = await pg.query(
    `SELECT * FROM ota_channel_releases WHERE channel_key = $1 LIMIT 1`,
    [cleanKey]
  );
  const existing = existingRes.rows?.[0];
  if (!existing) {
    throw new Error(`Canal "${cleanKey}" introuvable.`);
  }

  const nextAppLabel = patch.appLabel !== undefined ? patch.appLabel.trim() : existing.app_label;
  const nextDomain = patch.domainCode !== undefined ? patch.domainCode.trim().toUpperCase() : existing.domain_code;
  const nextMinVc =
    patch.minVersionCode !== undefined ? Math.max(1, Number(patch.minVersionCode) || 1) : Number(existing.min_version_code);
  const nextAuto = patch.autoPublish !== undefined ? Boolean(patch.autoPublish) : Boolean(existing.auto_publish);
  const nextMandatory = patch.mandatory !== undefined ? Boolean(patch.mandatory) : Boolean(existing.mandatory);
  const nextPaused = patch.paused !== undefined ? Boolean(patch.paused) : Boolean(existing.paused);
  const nextNotes =
    patch.releaseNotes !== undefined
      ? patch.releaseNotes && patch.releaseNotes.trim()
        ? patch.releaseNotes.trim()
        : null
      : existing.release_notes;

  await pg.query(
    `
      UPDATE ota_channel_releases
      SET
        app_label = $2,
        domain_code = $3,
        min_version_code = $4,
        auto_publish = $5,
        mandatory = $6,
        paused = $7,
        release_notes = $8,
        updated_by_id = $9,
        updated_by_name = $10,
        updated_at = NOW()
      WHERE channel_key = $1
    `,
    [cleanKey, nextAppLabel, nextDomain, nextMinVc, nextAuto, nextMandatory, nextPaused, nextNotes, actor.id, actor.name]
  );

  const action =
    patch.paused !== undefined && patch.paused !== Boolean(existing.paused)
      ? patch.paused
        ? 'pause'
        : 'resume'
      : 'config';

  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, from_bundle_id, to_bundle_id, actor_user_id, actor_name, details_json
      ) VALUES ($1, $2, $3, $3, $4, $5, $6::jsonb)
    `,
    [
      cleanKey,
      action,
      existing.active_bundle_id || null,
      actor.id,
      actor.name,
      JSON.stringify({
        minVersionCode: nextMinVc,
        autoPublish: nextAuto,
        mandatory: nextMandatory,
        paused: nextPaused,
      }),
    ]
  );
}

export async function publishBundleToChannels(
  channelKeys: string[],
  bundleId: string,
  options: {
    releaseNotes?: string | null;
    mandatory?: boolean;
    minVersionCode?: number;
    unpause?: boolean;
    autoPublish?: boolean;
  },
  actor: OtaActor
): Promise<string[]> {
  await ensureOtaChannelTables();

  const bundleRes = await pg.query(
    `SELECT * FROM ota_bundles_catalog WHERE bundle_id = $1 LIMIT 1`,
    [bundleId]
  );
  const bundle = bundleRes.rows?.[0];
  if (!bundle) {
    throw new Error(`Bundle "${bundleId}" introuvable dans le catalogue.`);
  }

  const updated: string[] = [];
  for (const rawKey of channelKeys) {
    const chKey = String(rawKey || '').trim().toLowerCase();
    if (!isValidChannelKey(chKey)) continue;

    const chRes = await pg.query(
      `SELECT channel_key, active_bundle_id, min_version_code, auto_publish, mandatory, paused, release_notes FROM ota_channel_releases WHERE channel_key = $1 LIMIT 1`,
      [chKey]
    );
    const ch = chRes.rows?.[0];
    if (!ch) continue;

    const prevId = ch.active_bundle_id ? String(ch.active_bundle_id) : null;
    const nextNotes =
      options.releaseNotes !== undefined
        ? options.releaseNotes && options.releaseNotes.trim()
          ? options.releaseNotes.trim()
          : null
        : ch.release_notes;
    const nextMandatory = options.mandatory !== undefined ? Boolean(options.mandatory) : Boolean(ch.mandatory);
    const nextMinVc =
      options.minVersionCode !== undefined
        ? Math.max(1, Number(options.minVersionCode) || 1)
        : Number(ch.min_version_code);
    const nextPaused = options.unpause ? false : Boolean(ch.paused);
    const nextAutoPublish =
      options.autoPublish !== undefined ? Boolean(options.autoPublish) : Boolean(ch.auto_publish);

    await pg.query(
      `
        UPDATE ota_channel_releases
        SET
          previous_bundle_id = CASE WHEN active_bundle_id IS NOT NULL AND active_bundle_id <> $2 THEN active_bundle_id ELSE previous_bundle_id END,
          active_bundle_id = $2,
          min_version_code = $3,
          auto_publish = $4,
          mandatory = $5,
          paused = $6,
          release_notes = $7,
          updated_by_id = $8,
          updated_by_name = $9,
          updated_at = NOW()
        WHERE channel_key = $1
      `,
      [chKey, bundleId, nextMinVc, nextAutoPublish, nextMandatory, nextPaused, nextNotes, actor.id, actor.name]
    );

    await pg.query(
      `
        INSERT INTO ota_channel_audit_logs (
          channel_key, action, from_bundle_id, to_bundle_id, actor_user_id, actor_name, details_json
        ) VALUES ($1, 'publish', $2, $3, $4, $5, $6::jsonb)
      `,
      [
        chKey,
        prevId,
        bundleId,
        actor.id,
        actor.name,
        JSON.stringify({
          version: bundle.version,
          mandatory: nextMandatory,
          minVersionCode: nextMinVc,
          autoPublish: nextAutoPublish,
        }),
      ]
    );
    updated.push(chKey);
  }

  return updated;
}

export async function rollbackOtaChannel(channelKey: string, actor: OtaActor): Promise<{ from: string | null; to: string }> {
  await ensureOtaChannelTables();
  const cleanKey = channelKey.trim().toLowerCase();
  const chRes = await pg.query(
    `SELECT channel_key, active_bundle_id, previous_bundle_id FROM ota_channel_releases WHERE channel_key = $1 LIMIT 1`,
    [cleanKey]
  );
  const ch = chRes.rows?.[0];
  if (!ch) throw new Error(`Canal "${cleanKey}" introuvable.`);
  if (!ch.previous_bundle_id) {
    throw new Error(`Aucune version précédente disponible pour le rollback sur "${cleanKey}".`);
  }

  const fromId = ch.active_bundle_id ? String(ch.active_bundle_id) : null;
  const toId = String(ch.previous_bundle_id);

  await pg.query(
    `
      UPDATE ota_channel_releases
      SET
        active_bundle_id = $2,
        previous_bundle_id = $3,
        updated_by_id = $4,
        updated_by_name = $5,
        updated_at = NOW()
      WHERE channel_key = $1
    `,
    [cleanKey, toId, fromId, actor.id, actor.name]
  );

  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, from_bundle_id, to_bundle_id, actor_user_id, actor_name, details_json
      ) VALUES ($1, 'rollback', $2, $3, $4, $5, $6::jsonb)
    `,
    [cleanKey, fromId, toId, actor.id, actor.name, JSON.stringify({ manualRollback: true })]
  );

  return { from: fromId, to: toId };
}

export async function deleteOtaChannel(channelKey: string, actor: OtaActor): Promise<void> {
  await ensureOtaChannelTables();
  const cleanKey = channelKey.trim().toLowerCase();
  const chRes = await pg.query(
    `SELECT channel_key, is_builtin, active_bundle_id FROM ota_channel_releases WHERE channel_key = $1 LIMIT 1`,
    [cleanKey]
  );
  const ch = chRes.rows?.[0];
  if (!ch) throw new Error(`Canal "${cleanKey}" introuvable.`);
  if (ch.is_builtin) {
    throw new Error('Les canaux intégrés SCODI ne peuvent pas être supprimés (vous pouvez les mettre en pause).');
  }

  await pg.query(`DELETE FROM ota_channel_releases WHERE channel_key = $1`, [cleanKey]);
  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, from_bundle_id, actor_user_id, actor_name, details_json
      ) VALUES ($1, 'delete_channel', $2, $3, $4, '{}'::jsonb)
    `,
    [cleanKey, ch.active_bundle_id || null, actor.id, actor.name]
  );
}

export async function getOtaBundleForDownload(bundleId: string): Promise<{
  bundleId: string;
  version: string;
  zipFilename: string;
  checksum: string;
  filePath: string;
}> {
  await ensureOtaChannelTables();
  const cleanId = String(bundleId || '').trim();
  if (!BUNDLE_ID_REGEX.test(cleanId)) {
    throw new Error('Identifiant de build invalide.');
  }

  const res = await pg.query(
    `SELECT bundle_id, version, zip_filename, checksum FROM ota_bundles_catalog WHERE bundle_id = $1 LIMIT 1`,
    [cleanId]
  );
  const row = res.rows?.[0];
  if (!row) {
    throw new Error(`Build "${cleanId}" introuvable dans le catalogue.`);
  }

  const safeZip = path.basename(String(row.zip_filename || ''));
  const filePath = resolveBundleZipPath(safeZip);
  if (!filePath) {
    throw new Error(`Archive ZIP indisponible sur le disque pour le build "${cleanId}" (build archivé).`);
  }

  return {
    bundleId: String(row.bundle_id),
    version: String(row.version || '1.2.3'),
    zipFilename: safeZip,
    checksum: String(row.checksum || ''),
    filePath,
  };
}

export async function recordOtaBundleDownloadAudit(
  bundle: { bundleId: string; version: string; zipFilename: string },
  actor: OtaActor
): Promise<void> {
  await ensureOtaChannelTables();
  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, to_bundle_id, actor_user_id, actor_name, details_json
      ) VALUES ('catalog', 'download_bundle', $1, $2, $3, $4::jsonb)
    `,
    [
      bundle.bundleId,
      actor.id,
      actor.name,
      JSON.stringify({ version: bundle.version, zipFilename: bundle.zipFilename }),
    ]
  );
}

export async function deleteOtaBundle(
  bundleId: string,
  actor: OtaActor
): Promise<{ bundleId: string; version: string; deletedFile: boolean }> {
  await ensureOtaChannelTables();
  const cleanId = String(bundleId || '').trim();
  if (!BUNDLE_ID_REGEX.test(cleanId)) {
    throw new Error('Identifiant de build invalide.');
  }

  const bundleRes = await pg.query(
    `SELECT bundle_id, version, zip_filename FROM ota_bundles_catalog WHERE bundle_id = $1 LIMIT 1`,
    [cleanId]
  );
  const bundle = bundleRes.rows?.[0];
  if (!bundle) {
    throw new Error(`Build "${cleanId}" introuvable dans le catalogue.`);
  }

  // Garde-fou strict : impossible de supprimer un build actuellement actif sur un canal
  const activeRes = await pg.query(
    `SELECT channel_key, app_label FROM ota_channel_releases WHERE active_bundle_id = $1`,
    [cleanId]
  );
  if ((activeRes.rows || []).length > 0) {
    const labels = activeRes.rows.map((r: any) => String(r.app_label || r.channel_key)).join(', ');
    throw new Error(
      `Impossible de supprimer ce build car il est actuellement actif sur : ${labels}. Basculez d'abord ces canaux vers une autre version.`
    );
  }

  const safeZip = path.basename(String(bundle.zip_filename || ''));
  let deletedFile = false;
  if (safeZip && ZIP_FILENAME_REGEX.test(safeZip)) {
    const writableDirs = Array.from(
      new Set([
        getPersistentBundlesDir(),
        '/var/lib/scodi/uploads/ota-bundles',
        '/var/lib/scodi/ota-bundles',
      ])
    );
    for (const dir of writableDirs) {
      const target = path.resolve(path.join(dir, safeZip));
      try {
        if (fs.existsSync(target) && fs.statSync(target).isFile()) {
          fs.unlinkSync(target);
          deletedFile = true;
        }
      } catch {
        // ignore read-only or missing dirs
      }
    }
  }

  await pg.query(`DELETE FROM ota_bundles_catalog WHERE bundle_id = $1`, [cleanId]);
  await pg.query(
    `
      INSERT INTO ota_channel_audit_logs (
        channel_key, action, from_bundle_id, actor_user_id, actor_name, details_json
      ) VALUES ('catalog', 'delete_bundle', $1, $2, $3, $4::jsonb)
    `,
    [
      cleanId,
      actor.id,
      actor.name,
      JSON.stringify({
        version: String(bundle.version || ''),
        zipFilename: safeZip,
        deletedFile,
      }),
    ]
  );

  return {
    bundleId: cleanId,
    version: String(bundle.version || ''),
    deletedFile,
  };
}
