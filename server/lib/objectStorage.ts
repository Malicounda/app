import crypto from 'crypto';
import path from 'path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { decodeStoredBinary } from './binaryData.js';
import { log } from '../utils/logger.js';

export const S3_POINTER_PREFIX = 's3://';

export interface ObjectStorageConfig {
  bucket: string;
  endpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  keyPrefix: string;
}

export interface StoredMediaResult {
  storedValue: string;
  backend: 's3' | 'pg_inline';
  key: string | null;
  sha256: string;
  sizeBytes: number;
}

type S3ClientLike = {
  send: (command: any) => Promise<any>;
};

let cachedClient: S3Client | null = null;
let cachedConfigKey = '';
let testClientOverride: S3ClientLike | null = null;
let testBucketOverride: string | null = null;

export function getObjectStorageConfig(): ObjectStorageConfig | null {
  const bucket = (testBucketOverride ?? process.env.S3_BUCKET)?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

  if (testClientOverride && bucket) {
    return {
      bucket,
      endpoint: process.env.S3_ENDPOINT?.trim() || 'http://127.0.0.1:9000',
      region: process.env.S3_REGION?.trim() || 'gra',
      accessKeyId: accessKeyId || 'test-key',
      secretAccessKey: secretAccessKey || 'test-secret',
      forcePathStyle: true,
      keyPrefix: (process.env.S3_PREFIX?.trim() || 'scodi').replace(/^\/+|\/+$/g, ''),
    };
  }

  if (!bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
  const forcePathStyleEnv = process.env.S3_FORCE_PATH_STYLE?.trim().toLowerCase();
  const forcePathStyle =
    forcePathStyleEnv !== undefined
      ? forcePathStyleEnv === 'true'
      : Boolean(endpoint);

  return {
    bucket,
    endpoint,
    region: process.env.S3_REGION?.trim() || 'gra',
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
    keyPrefix: (process.env.S3_PREFIX?.trim() || 'scodi').replace(/^\/+|\/+$/g, ''),
  };
}

export function isObjectStorageConfigured(): boolean {
  return getObjectStorageConfig() !== null;
}

export function getS3Client(): { client: S3ClientLike; config: ObjectStorageConfig } | null {
  const config = getObjectStorageConfig();
  if (!config) return null;

  if (testClientOverride) {
    return { client: testClientOverride, config };
  }

  const configKey = `${config.bucket}|${config.endpoint || ''}|${config.region}|${config.accessKeyId}`;
  if (!cachedClient || cachedConfigKey !== configKey) {
    cachedClient = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      maxAttempts: 3,
    });
    cachedConfigKey = configKey;
  }

  return { client: cachedClient, config };
}

export function resolveS3PointerString(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith(S3_POINTER_PREFIX)) {
      return trimmed;
    }
    if ((trimmed.startsWith('\\x') || trimmed.startsWith('\\\\x')) && trimmed.length <= 2060) {
      const decoded = decodeStoredBinary(trimmed);
      if (decoded && decoded.length >= S3_POINTER_PREFIX.length + 1 && decoded.length <= 1024) {
        const asText = decoded.toString('utf8').trim();
        if (asText.startsWith(S3_POINTER_PREFIX)) return asText;
      }
    }
    return null;
  }
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.length >= S3_POINTER_PREFIX.length + 1 && buf.length <= 1024) {
      const asText = buf.toString('utf8').trim();
      if (asText.startsWith(S3_POINTER_PREFIX)) return asText;
    }
  }
  return null;
}

export function isS3Pointer(raw: unknown): boolean {
  return resolveS3PointerString(raw) !== null;
}

export function extractS3Key(pointer: unknown): string {
  const resolved = resolveS3PointerString(pointer) ?? String(pointer ?? '').trim();
  return resolved.slice(S3_POINTER_PREFIX.length).replace(/^\/+/, '');
}

export function formatS3Pointer(key: string): string {
  return `${S3_POINTER_PREFIX}${key.replace(/^\/+/, '')}`;
}

function sanitizeExtension(mime?: string | null, originalName?: string | null): string {
  const mimeMap: Record<string, string> = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'application/pdf': 'pdf',
  };
  if (mime) {
    const cleanMime = mime.toLowerCase().split(';')[0].trim();
    if (mimeMap[cleanMime]) return mimeMap[cleanMime];
  }
  if (originalName) {
    const ext = path.extname(originalName).replace(/^\./, '').toLowerCase();
    if (/^[a-z0-9]{2,5}$/.test(ext)) return ext;
  }
  return 'bin';
}

export function buildMediaObjectKey(opts: {
  namespace: string;
  mime?: string | null;
  originalName?: string | null;
  sha256?: string | null;
}): string {
  const cfg = getObjectStorageConfig();
  const prefix = cfg?.keyPrefix || 'scodi';
  const safeNs = opts.namespace.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'media';
  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const ext = sanitizeExtension(opts.mime, opts.originalName);
  const hashPart =
    opts.sha256 && /^[a-f0-9]{16,64}$/i.test(opts.sha256)
      ? opts.sha256.slice(0, 24).toLowerCase()
      : crypto.randomBytes(12).toString('hex');
  const uniqueSuffix = crypto.randomBytes(4).toString('hex');
  return `${prefix}/${safeNs}/${yyyy}/${mm}/${hashPart}-${uniqueSuffix}.${ext}`;
}

async function streamToBuffer(body: any): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body.transformToByteArray === 'function') {
    const arr = await body.transformToByteArray();
    return Buffer.from(arr);
  }
  if (typeof body[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  if (typeof body === 'string') {
    return Buffer.from(body, 'binary');
  }
  return Buffer.alloc(0);
}

export async function putObjectBuffer(
  key: string,
  buffer: Buffer,
  contentType = 'application/octet-stream',
  metadata?: Record<string, string>
): Promise<{ key: string; sizeBytes: number; sha256: string }> {
  const ctx = getS3Client();
  if (!ctx) {
    throw new Error('Stockage objet S3 non configuré');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  await ctx.client.send(
    new PutObjectCommand({
      Bucket: ctx.config.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      Metadata: {
        sha256,
        ...(metadata || {}),
      },
    })
  );

  return { key, sizeBytes: buffer.length, sha256 };
}

export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  const ctx = getS3Client();
  if (!ctx) return null;

  try {
    const res = await ctx.client.send(
      new GetObjectCommand({
        Bucket: ctx.config.bucket,
        Key: key,
      })
    );
    const buf = await streamToBuffer(res?.Body);
    return buf.length > 0 ? buf : null;
  } catch (err: any) {
    const code = err?.name || err?.Code || err?.$metadata?.httpStatusCode;
    if (code === 'NoSuchKey' || code === 'NotFound' || code === 404) {
      return null;
    }
    log(`⚠️ [S3] Lecture échouée (${key}): ${err?.message || err}`, 'storage');
    return null;
  }
}

export async function headObject(key: string): Promise<{ exists: boolean; sizeBytes?: number; contentType?: string }> {
  const ctx = getS3Client();
  if (!ctx) return { exists: false };

  try {
    const res = await ctx.client.send(
      new HeadObjectCommand({
        Bucket: ctx.config.bucket,
        Key: key,
      })
    );
    return {
      exists: true,
      sizeBytes: typeof res?.ContentLength === 'number' ? res.ContentLength : undefined,
      contentType: typeof res?.ContentType === 'string' ? res.ContentType : undefined,
    };
  } catch {
    return { exists: false };
  }
}

export async function deleteObject(key: string): Promise<boolean> {
  const ctx = getS3Client();
  if (!ctx) return false;
  try {
    await ctx.client.send(
      new DeleteObjectCommand({
        Bucket: ctx.config.bucket,
        Key: key,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function getPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 300
): Promise<string | null> {
  const ctx = getS3Client();
  if (!ctx || !(ctx.client instanceof S3Client)) return null;
  return getSignedUrl(
    ctx.client,
    new GetObjectCommand({
      Bucket: ctx.config.bucket,
      Key: key,
    }),
    { expiresIn: Math.max(30, Math.min(3600, expiresInSeconds)) }
  );
}

export async function getPresignedUploadUrl(
  key: string,
  contentType = 'image/webp',
  expiresInSeconds = 300
): Promise<string | null> {
  const ctx = getS3Client();
  if (!ctx || !(ctx.client instanceof S3Client)) return null;
  return getSignedUrl(
    ctx.client,
    new PutObjectCommand({
      Bucket: ctx.config.bucket,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: Math.max(30, Math.min(3600, expiresInSeconds)) }
  );
}

/**
 * Stocke un média binaire avec bascule transparente :
 * - Si S3 est configuré : upload vers S3 et retourne le pointeur compact `s3://<key>` (~60 octets en PG)
 * - Sinon (ou en cas d'indisponibilité S3 hors mode strict) : fallback base64 inline rétrocompatible
 */
export async function storeBinaryMedia(
  buffer: Buffer,
  opts: {
    namespace: string;
    mime?: string | null;
    originalName?: string | null;
    explicitKey?: string | null;
  }
): Promise<StoredMediaResult> {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  if (isObjectStorageConfigured()) {
    const key =
      opts.explicitKey?.trim() ||
      buildMediaObjectKey({
        namespace: opts.namespace,
        mime: opts.mime,
        originalName: opts.originalName,
        sha256,
      });
    try {
      await putObjectBuffer(key, buffer, opts.mime || 'application/octet-stream');
      return {
        storedValue: formatS3Pointer(key),
        backend: 's3',
        key,
        sha256,
        sizeBytes: buffer.length,
      };
    } catch (err: any) {
      log(`⚠️ [S3] Upload échoué (${key}), fallback PostgreSQL inline: ${err?.message || err}`, 'storage');
      if (process.env.S3_STRICT_MODE === 'true') {
        throw err;
      }
    }
  }

  return {
    storedValue: buffer.toString('base64'),
    backend: 'pg_inline',
    key: null,
    sha256,
    sizeBytes: buffer.length,
  };
}

/**
 * Lecture double (dual-read) transparente :
 * - Pointeur `s3://<key>` -> téléchargement depuis S3 (OVH Object Storage / MinIO)
 * - Donnée historique (BYTEA / base64 / hex / Data URL) -> décodage local sans coupure
 */
export async function resolveStoredBinary(raw: unknown): Promise<Buffer | null> {
  if (raw == null) return null;
  const directPointer = resolveS3PointerString(raw);
  if (directPointer) {
    return getObjectBuffer(extractS3Key(directPointer));
  }
  const decoded = decodeStoredBinary(raw);
  if (decoded && decoded.length >= S3_POINTER_PREFIX.length + 1 && decoded.length <= 1024) {
    const asText = decoded.toString('utf8').trim();
    if (asText.startsWith(S3_POINTER_PREFIX)) {
      return getObjectBuffer(extractS3Key(asText));
    }
  }
  return decoded;
}

/** Hook strictement réservé aux tests automatisés. */
export function _setS3ClientForTest(client: S3ClientLike | null, bucket = 'scodi-test'): void {
  testClientOverride = client;
  testBucketOverride = client ? bucket : null;
}
