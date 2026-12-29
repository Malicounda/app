import fs from 'node:fs';
import { Router, Request, Response } from 'express';
import {
  getPublicManifestForChannel,
  isValidChannelKey,
  resolveBundleZipPath,
} from '../lib/otaChannelsService.js';

const router = Router();

function applyOtaCorsHeaders(res: Response) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, ETag');
}

router.options('/:channel/manifest.json', (_req: Request, res: Response) => {
  applyOtaCorsHeaders(res);
  res.setHeader('Access-Control-Max-Age', '86400');
  return res.status(204).end();
});

router.get('/:channel/manifest.json', async (req: Request, res: Response) => {
  applyOtaCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  const channel = String(req.params.channel || '').trim().toLowerCase();
  if (!isValidChannelKey(channel)) {
    return res.status(400).json({ message: 'Canal OTA invalide.' });
  }

  try {
    const manifest = await getPublicManifestForChannel(channel);
    if (!manifest) {
      // Canal en pause ou sans bundle assigné : aucune mise à jour poussée vers ce client
      return res.status(204).end();
    }
    return res.status(200).json(manifest);
  } catch (err: any) {
    console.error(`[GET /ota/${channel}/manifest.json]`, err?.message || err);
    return res.status(500).json({ message: 'Erreur lecture manifeste OTA.' });
  }
});

router.options('/bundles/:filename', (_req: Request, res: Response) => {
  applyOtaCorsHeaders(res);
  res.setHeader('Access-Control-Max-Age', '86400');
  return res.status(204).end();
});

router.get('/bundles/:filename', (req: Request, res: Response) => {
  applyOtaCorsHeaders(res);
  const filename = String(req.params.filename || '').trim();
  const resolvedPath = resolveBundleZipPath(filename);
  if (!resolvedPath) {
    return res.status(404).json({ message: 'Archive OTA introuvable.' });
  }
  try {
    const stat = fs.statSync(resolvedPath);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } catch {
    return res.status(500).json({ message: 'Impossible de lire archive OTA.' });
  }
});

export default router;
