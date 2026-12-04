import fs from 'fs';
import { promises as fsp } from 'fs';
import path from 'path';
import { pg } from '../db.js';
import { normalizeOriginalFilename } from './filenameEncoding.js';
import { getUploadsDir, resolveAttachmentFilePath } from './uploadsPath.js';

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
  };
  return map[ext] || fallback || 'application/octet-stream';
}

export function buildSafeAttachmentKey(originalName: string): string {
  const decoded = normalizeOriginalFilename(originalName);
  const ext = path.extname(decoded);
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
}

let blobsTableReady: Promise<void> | null = null;

/** Table BYTEA dans PostgreSQL — persiste les PJ même si le stockage disque local est réinitialisé. */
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
  console.log(`[attachments] stockage: disque=${dir} | PostgreSQL BYTEA=oui`);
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

/** Enregistre une PJ sur disque (async non bloquant) + PostgreSQL BYTEA. */
export async function persistMessageAttachment(opts: {
  buffer: Buffer;
  originalName: string;
  mimeType?: string;
  storageKey?: string;
}): Promise<PersistedAttachment> {
  const name = normalizeOriginalFilename(opts.originalName);
  const mime = guessMimeFromFilename(name, opts.mimeType);
  const key = opts.storageKey || buildSafeAttachmentKey(name);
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

/** Lit une PJ (async non bloquant) : disque → PostgreSQL BYTEA (avec cache disque local si besoin). */
export async function readMessageAttachment(storageKey: string): Promise<AttachmentReadResult | null> {
  const localPath = resolveAttachmentFilePath(storageKey);
  if (await fileExistsAsync(localPath)) {
    const buffer = await fsp.readFile(localPath);
    if (!syncedBlobKeys.has(storageKey)) {
      markBlobSynced(storageKey);
      void saveAttachmentBlob(storageKey, buffer, guessMimeFromFilename(storageKey)).catch(() => {
        syncedBlobKeys.delete(storageKey);
      });
    }
    return { buffer, size: buffer.length };
  }

  try {
    const fromDb = await readAttachmentBlob(storageKey);
    if (fromDb) {
      markBlobSynced(storageKey);
      try {
        const cachePath = path.join(getUploadsDir(), path.basename(storageKey));
        if (!(await fileExistsAsync(cachePath))) {
          await fsp.writeFile(cachePath, fromDb.buffer);
        }
      } catch {
        /* ignore */
      }
      return fromDb;
    }
  } catch (e) {
    console.warn('[attachments] lecture PostgreSQL:', e);
  }

  return null;
}
