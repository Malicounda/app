import crypto from 'crypto';
import { Request, Response } from 'express';

export interface CachedBinaryOptions {
  mime: string;
  filename?: string | null;
  disposition?: 'inline' | 'attachment';
  cacheControl?: string;
  etagPrefix?: string;
}

/**
 * Envoie un média binaire avec ETag fort, support 304 Not Modified et Cache-Control privé,
 * en retirant les en-têtes no-store globaux posés par défaut sur /api/*.
 */
export function sendCachedBinary(
  req: Request,
  res: Response,
  binary: Buffer,
  options: CachedBinaryOptions
): Response {
  const hash = crypto.createHash('sha1').update(binary).digest('hex').slice(0, 16);
  const etag = `"${options.etagPrefix ? `${options.etagPrefix}-` : ''}${hash}"`;

  res.setHeader('ETag', etag);
  res.setHeader(
    'Cache-Control',
    options.cacheControl || 'private, max-age=86400, stale-while-revalidate=604800'
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.removeHeader('Surrogate-Control');

  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  res.setHeader('Content-Type', options.mime || 'application/octet-stream');
  res.setHeader('Content-Length', String(binary.length));
  if (options.filename) {
    const disposition = options.disposition || 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename="${String(options.filename)}"`);
  }
  return res.end(binary);
}

/**
 * Envoie une réponse JSON légère avec ETag fort et support 304 Not Modified.
 */
export function sendCachedJson(
  req: Request,
  res: Response,
  payload: unknown,
  options?: {
    etagPrefix?: string;
    seed?: string;
    cacheControl?: string;
  }
): Response {
  const serialized = options?.seed !== undefined ? options.seed : JSON.stringify(payload);
  const hash = crypto.createHash('sha1').update(serialized).digest('hex').slice(0, 16);
  const etag = `"${options?.etagPrefix ? `${options.etagPrefix}-` : ''}${hash}"`;

  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', options?.cacheControl || 'private, no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.removeHeader('Surrogate-Control');

  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  return res.json(payload);
}
