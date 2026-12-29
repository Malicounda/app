import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import {
  createOtaChannel,
  deleteOtaChannel,
  getOtaChannelsOverview,
  publishBundleToChannels,
  rollbackOtaChannel,
  syncCurrentBuildToOtaCatalog,
  updateOtaChannelConfig,
} from '../lib/otaChannelsService.js';

const router = Router();
router.use(isAuthenticated);
router.use(requireSuperAdmin);

const createChannelSchema = z.object({
  channelKey: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/i, 'Utilisez uniquement lettres, chiffres, tirets ou underscores.'),
  appLabel: z.string().trim().min(2).max(120),
  platformType: z.enum(['apk', 'desktop', 'web']),
  domainCode: z.string().trim().min(2).max(48).default('GLOBAL'),
  minVersionCode: z.coerce.number().int().min(1).max(9999).optional(),
  autoPublish: z.boolean().optional(),
  mandatory: z.boolean().optional(),
  releaseNotes: z.string().trim().max(400).optional().nullable(),
});

const updateChannelSchema = z.object({
  appLabel: z.string().trim().min(2).max(120).optional(),
  domainCode: z.string().trim().min(2).max(48).optional(),
  minVersionCode: z.coerce.number().int().min(1).max(9999).optional(),
  autoPublish: z.boolean().optional(),
  mandatory: z.boolean().optional(),
  paused: z.boolean().optional(),
  releaseNotes: z.string().trim().max(400).optional().nullable(),
});

const publishBatchSchema = z.object({
  channelKeys: z.array(z.string().trim().min(1).max(48)).min(1).max(50),
  bundleId: z.string().trim().min(1).max(64),
  releaseNotes: z.string().trim().max(400).optional().nullable(),
  mandatory: z.boolean().optional(),
  minVersionCode: z.coerce.number().int().min(1).max(9999).optional(),
  unpause: z.boolean().optional(),
});

const publishSingleSchema = z.object({
  bundleId: z.string().trim().min(1).max(64),
  releaseNotes: z.string().trim().max(400).optional().nullable(),
  mandatory: z.boolean().optional(),
  minVersionCode: z.coerce.number().int().min(1).max(9999).optional(),
  unpause: z.boolean().optional(),
  autoPublish: z.boolean().optional(),
});

function extractActor(req: Request) {
  const user = req.user as any;
  const name =
    `${user?.firstName || ''} ${user?.lastName || ''}`.trim() ||
    user?.username ||
    'SuperAdmin';
  return {
    id: user?.id != null ? Number(user.id) : null,
    name,
  };
}

// Routes statiques déclarées AVANT les paramètres dynamiques /:channelKey
router.get('/overview', async (_req: Request, res: Response) => {
  try {
    // Synchroniser silencieusement si le catalogue est vide
    const overview = await getOtaChannelsOverview();
    if (overview.bundles.length === 0) {
      await syncCurrentBuildToOtaCatalog().catch(() => {});
      return res.json(await getOtaChannelsOverview());
    }
    return res.json(overview);
  } catch (err: any) {
    console.error('[GET /superadmin/ota-channels/overview]', err);
    return res.status(500).json({ message: 'Impossible de charger les canaux de mise à jour.' });
  }
});

router.post('/sync-build', async (req: Request, res: Response) => {
  try {
    const result = await syncCurrentBuildToOtaCatalog(extractActor(req));
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      sync: result,
      overview,
      message: result.synced
        ? `Build ${result.bundleId} synchronisé dans le catalogue.`
        : 'Aucun nouveau bundle OTA trouvé sur le disque.',
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ota-channels/sync-build]', err);
    return res.status(500).json({ message: err?.message || 'Erreur lors de la synchronisation du build.' });
  }
});

router.post('/publish-batch', async (req: Request, res: Response) => {
  try {
    const parsed = publishBatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de publication invalides.', issues: parsed.error.issues });
    }
    const updated = await publishBundleToChannels(
      parsed.data.channelKeys,
      parsed.data.bundleId,
      {
        releaseNotes: parsed.data.releaseNotes,
        mandatory: parsed.data.mandatory,
        minVersionCode: parsed.data.minVersionCode,
        unpause: parsed.data.unpause,
      },
      extractActor(req)
    );
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      updatedChannels: updated,
      overview,
      message: `Mise à jour publiée sur ${updated.length} canal(aux).`,
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ota-channels/publish-batch]', err);
    return res.status(400).json({ message: err?.message || 'Publication impossible.' });
  }
});

router.post('/channels', async (req: Request, res: Response) => {
  try {
    const parsed = createChannelSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Données du canal invalides.', issues: parsed.error.issues });
    }
    await createOtaChannel(
      {
        channelKey: String(parsed.data.channelKey || ''),
        appLabel: String(parsed.data.appLabel || ''),
        platformType: parsed.data.platformType || 'apk',
        domainCode: String(parsed.data.domainCode || 'GLOBAL'),
        minVersionCode: parsed.data.minVersionCode,
        autoPublish: parsed.data.autoPublish,
        mandatory: parsed.data.mandatory,
        releaseNotes: parsed.data.releaseNotes,
      },
      extractActor(req)
    );
    const overview = await getOtaChannelsOverview();
    return res.status(201).json({
      ok: true,
      overview,
      message: `Canal "${parsed.data.appLabel}" créé.`,
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ota-channels/channels]', err);
    return res.status(400).json({ message: err?.message || 'Création du canal impossible.' });
  }
});

router.patch('/channels/:channelKey', async (req: Request, res: Response) => {
  try {
    const parsed = updateChannelSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de mise à jour invalides.', issues: parsed.error.issues });
    }
    await updateOtaChannelConfig(String(req.params.channelKey || ''), parsed.data, extractActor(req));
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      overview,
      message: 'Paramètres du canal enregistrés.',
    });
  } catch (err: any) {
    console.error('[PATCH /superadmin/ota-channels/channels/:channelKey]', err);
    return res.status(400).json({ message: err?.message || 'Mise à jour du canal impossible.' });
  }
});

router.post('/channels/:channelKey/publish', async (req: Request, res: Response) => {
  try {
    const parsed = publishSingleSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de publication invalides.' });
    }
    const chKey = String(req.params.channelKey || '').trim().toLowerCase();
    const updated = await publishBundleToChannels([chKey], parsed.data.bundleId, parsed.data, extractActor(req));
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      updatedChannels: updated,
      overview,
      message: `Bundle ${parsed.data.bundleId} publié sur le canal ${chKey}.`,
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ota-channels/channels/:channelKey/publish]', err);
    return res.status(400).json({ message: err?.message || 'Publication impossible.' });
  }
});

router.post('/channels/:channelKey/rollback', async (req: Request, res: Response) => {
  try {
    const chKey = String(req.params.channelKey || '').trim().toLowerCase();
    const result = await rollbackOtaChannel(chKey, extractActor(req));
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      rollback: result,
      overview,
      message: `Canal ${chKey} ramené vers ${result.to}.`,
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ota-channels/channels/:channelKey/rollback]', err);
    return res.status(400).json({ message: err?.message || 'Rollback impossible.' });
  }
});

router.delete('/channels/:channelKey', async (req: Request, res: Response) => {
  try {
    const chKey = String(req.params.channelKey || '').trim().toLowerCase();
    await deleteOtaChannel(chKey, extractActor(req));
    const overview = await getOtaChannelsOverview();
    return res.json({
      ok: true,
      overview,
      message: `Canal "${chKey}" supprimé.`,
    });
  } catch (err: any) {
    console.error('[DELETE /superadmin/ota-channels/channels/:channelKey]', err);
    return res.status(400).json({ message: err?.message || 'Suppression du canal impossible.' });
  }
});

export default router;
