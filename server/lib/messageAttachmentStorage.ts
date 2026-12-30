import fs from 'fs';
import { promises as fsp } from 'fs';
import path from 'path';
import { pg } from '../db.js';
import { normalizeOriginalFilename } from './filenameEncoding.js';
import { getUploadsDir, resolveAttachmentFilePath } from './uploadsPath.js';
import {
  getObjectBuffer,
  getObjectStorageConfig,
  isObjectStorageConfigured,
  putObjectBuffer,
} from './objectStorage.js';

function toAttachmentS3Key(storageKey: string): string {
  const prefix = getObjectStorageConfig()?.keyPrefix || 'scodi';
  const cleanKey = path.basename(storageKey.replace(/\\/g, '/'));
  return `${prefix}/attachments/${cleanKey}`;
}

export { normalizeOriginalFilename } from './filenameEncoding.js';

export function guessMimeFromFilename(filename: string, fallback?: string): string {
  if (fallback && fallback !== 'application/octet-stream') return fallback;
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    pdf: 'application/pdf',
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    wav: 'audio/wav',
    aac: 'audio/aac',
  };
  return map[ext] || fallback || 'application/octet-stream';
}

export function buildSafeAttachmentKey(originalName: string): string {
  const decoded = normalizeOriginalFilename(originalName);
  const ext = path.extname(decoded);
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
}

let blobsTableReady: Promise<void> | null = null;

/** Table BYTEA dans PostgreSQL - persiste les PJ même si le stockage disque local est réinitialisé. */
export function ensureAttachmentBlobsTable(): Promise<void> {
  if (!blobsTableReady) {
    blobsTableReady = pg
      .query(`
        CREATE TABLE IF NOT EXISTS message_attachment_blobs (
          storage_key TEXT PRIMARY KEY,
          data BYTEA NOT NULL,
          mime_type TEXT,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      .then(() => {
        console.log('[attachments] table message_attachment_blobs prête (PostgreSQL)');
      })
      .catch((e) => {
        blobsTableReady = null;
        console.error('[attachments] création table message_attachment_blobs:', e);
        throw e;
      });
  }
  return blobsTableReady;
}

async function saveAttachmentBlob(storageKey: string, buffer: Buffer, mime: string): Promise<void> {
  await ensureAttachmentBlobsTable();
  await pg.query(
    `INSERT INTO message_attachment_blobs (storage_key, data, mime_type, size_bytes)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (storage_key) DO UPDATE SET
       data = EXCLUDED.data,
       mime_type = EXCLUDED.mime_type,
       size_bytes = EXCLUDED.size_bytes`,
    [storageKey, buffer, mime, buffer.length]
  );
}

async function readAttachmentBlob(storageKey: string): Promise<AttachmentReadResult | null> {
  await ensureAttachmentBlobsTable();
  const { rows } = await pg.query(
    `SELECT data, size_bytes FROM message_attachment_blobs WHERE storage_key = $1 LIMIT 1`,
    [storageKey]
  );
  const row = rows?.[0];
  if (!row?.data) return null;
  const buffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
  if (!buffer.length) return null;
  return { buffer, size: Number(row.size_bytes) || buffer.length };
}

export function logAttachmentStorageStatus(): void {
  const dir = getUploadsDir();
  void ensureAttachmentBlobsTable().catch(() => {});
  const s3Cfg = getObjectStorageConfig();
  const s3Label = s3Cfg ? `oui (bucket=${s3Cfg.bucket})` : 'non (fallback PG/disque)';
  console.log(`[attachments] stockage: S3=${s3Label} | disque=${dir} | PostgreSQL BYTEA=double-lecture`);
}

export type PersistedAttachment = {
  key: string;
  name: string;
  mime: string;
  size: number;
};

// Évite de réécrire le même blob BYTEA dans PostgreSQL à chaque téléchargement depuis le disque
const MAX_BACKFILL_TRACKED = 5_000;
const syncedBlobKeys = new Set<string>();
function markBlobSynced(key: string): void {
  if (syncedBlobKeys.size >= MAX_BACKFILL_TRACKED && !syncedBlobKeys.has(key)) {
    const oldest = syncedBlobKeys.values().next().value;
    if (oldest !== undefined) syncedBlobKeys.delete(oldest);
  }
  syncedBlobKeys.add(key);
}

async function fileExistsAsync(filePath: string): Promise<boolean> {
  try {
    await fsp.access(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/** Enregistre une PJ : S3 prioritaire si configuré, sinon disque + PostgreSQL BYTEA. */
export async function persistMessageAttachment(opts: {
  buffer: Buffer;
  originalName: string;
  mimeType?: string;
  storageKey?: string;
}): Promise<PersistedAttachment> {
  const name = normalizeOriginalFilename(opts.originalName);
  const mime = guessMimeFromFilename(name, opts.mimeType);
  const key = opts.storageKey || buildSafeAttachmentKey(name);

  if (isObjectStorageConfigured()) {
    try {
      await putObjectBuffer(toAttachmentS3Key(key), opts.buffer, mime, {
        originalName: name.slice(0, 120),
      });
      return { key, name, mime, size: opts.buffer.length };
    } catch (e) {
      console.warn('[attachments] écriture S3 échouée, fallback disque/PostgreSQL:', e);
    }
  }

  const uploadsDir = getUploadsDir();
  const localPath = path.join(uploadsDir, key);
  try {
    await fsp.writeFile(localPath, opts.buffer);
  } catch (e) {
    console.warn('[attachments] écriture disque échouée, PostgreSQL seul:', e);
  }

  try {
    await saveAttachmentBlob(key, opts.buffer, mime);
    markBlobSynced(key);
  } catch (e) {
    console.error('[attachments] échec enregistrement PostgreSQL:', e);
    throw new Error('Impossible de sauvegarder la pièce jointe');
  }

  return { key, name, mime, size: opts.buffer.length };
}

export type AttachmentReadResult = { buffer: Buffer; size: number };

/** Lit une PJ (double lecture sans coupure) : S3 (si actif) -> disque confiné -> PostgreSQL BYTEA. */
export async function readMessageAttachment(storageKey: string): Promise<AttachmentReadResult | null> {
  if (!storageKey || typeof storageKey !== 'string') return null;
  const trimmedKey = storageKey.trim();
  if (!trimmedKey || trimmedKey.includes('\0') || trimmedKey.includes('..')) return null;

  if (isObjectStorageConfigured()) {
    const fromS3 = await getObjectBuffer(toAttachmentS3Key(trimmedKey));
    if (fromS3 && fromS3.length > 0) {
      return { buffer: fromS3, size: fromS3.length };
    }
  }

  const localPath = resolveAttachmentFilePath(trimmedKey);
  if (localPath && (await fileExistsAsync(localPath))) {
    const buffer = await fsp.readFile(localPath);
    if (!isObjectStorageConfigured() && !syncedBlobKeys.has(trimmedKey)) {
      markBlobSynced(trimmedKey);
      void saveAttachmentBlob(trimmedKey, buffer, guessMimeFromFilename(trimmedKey)).catch(() => {
        syncedBlobKeys.delete(trimmedKey);
      });
    }
    return { buffer, size: buffer.length };
  }

  try {
    const fromDb = await readAttachmentBlob(trimmedKey);
    if (fromDb) {
      markBlobSynced(trimmedKey);
      if (!isObjectStorageConfigured()) {
        try {
          const safeBase = path.basename(trimmedKey);
          if (safeBase && !safeBase.includes('..')) {
            const cachePath = path.join(getUploadsDir(), safeBase);
            if (!(await fileExistsAsync(cachePath))) {
              await fsp.writeFile(cachePath, fromDb.buffer);
            }
          }
        } catch {
          /* ignore */
        }
      }
      return fromDb;
    }
  } catch (e) {
    console.warn('[attachments] lecture PostgreSQL:', e);
  }

  return null;
}
