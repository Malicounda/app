import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import { pg } from '../db.js';
import {
  analyzePhotoBufferWithAi,
  discoverAvailableAiModels,
  ensureAiSpeciesTables,
  getAiSpeciesConfigPublic,
  getAiSpeciesDashboardStats,
  getCorrectionLogPhotoBinary,
  listPrelevementCorrectionLogs,
  testAiSpeciesConnection,
  updateAiSpeciesConfig,
} from '../lib/speciesAiService.js';

const router = Router();
router.use(isAuthenticated);
router.use(requireSuperAdmin);

const engineTypeEnum = z.enum([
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

const customModelSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  engineType: engineTypeEnum,
  modelId: z.string().trim().max(140),
  endpointUrl: z.string().trim().max(400),
  apiKey: z.string().max(500).optional(),
  clearApiKey: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
});

const updateConfigSchema = z.object({
  enabled: z.boolean().optional(),
  mode: z.enum(['vision_api', 'bioclip_local', 'hybrid']).optional(),
  visionProvider: z.enum(['gemini', 'openai', 'openai_compatible']).optional(),
  visionModel: z.string().trim().min(1).max(120).optional(),
  visionBaseUrl: z.string().trim().max(400).optional(),
  visionApiKey: z.string().max(500).optional(),
  clearVisionApiKey: z.boolean().optional(),
  useCustomModelKeyId: z.string().trim().max(64).optional(),
  bioclipUrl: z.string().trim().min(1).max(400).optional(),
  autoAnalyzeOnSubmit: z.boolean().optional(),
  autoAnalyzeUnknownOnly: z.boolean().optional(),
  minConfidencePct: z.coerce.number().int().min(10).max(99).optional(),
  hybridEscalationPct: z.coerce.number().int().min(30).max(99).optional(),
  dailyQuotaLimit: z.coerce.number().int().min(1).max(50000).optional(),
  customModels: z.array(customModelSchema).max(50).optional(),
});

const discoverModelsSchema = z.object({
  engineType: engineTypeEnum,
  endpointUrl: z.string().trim().max(400).optional(),
  apiKey: z.string().max(500).optional(),
});

const testConnectionSchema = z.object({
  mode: z.enum(['vision_api', 'bioclip_local', 'hybrid']).optional(),
  visionProvider: z.enum(['gemini', 'openai', 'openai_compatible']).optional(),
  visionModel: z.string().trim().max(120).optional(),
  visionBaseUrl: z.string().trim().max(400).optional(),
  visionApiKey: z.string().max(500).optional(),
  bioclipUrl: z.string().trim().max(400).optional(),
});

const testPhotoSchema = z.object({
  photoDataUrl: z.string().min(30).max(16_000_000),
  declaredSpeciesName: z.string().max(200).optional().nullable(),
});

router.get('/config', async (_req: Request, res: Response) => {
  try {
    const config = await getAiSpeciesConfigPublic();
    return res.json({ config });
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/config]', err);
    return res.status(500).json({ message: 'Impossible de charger la configuration IA.' });
  }
});

router.put('/config', async (req: Request, res: Response) => {
  try {
    const parsed = updateConfigSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Paramètres IA invalides.',
        issues: parsed.error.issues,
      });
    }
    const user = req.user as any;
    const actorName =
      `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'SuperAdmin';
    const config = await updateAiSpeciesConfig(parsed.data, {
      id: user?.id != null ? Number(user.id) : null,
      name: actorName,
    });
    return res.json({ config, message: 'Configuration IA enregistrée.' });
  } catch (err: any) {
    console.error('[PUT /superadmin/ai-species/config]', err);
    return res.status(500).json({ message: 'Impossible de sauvegarder la configuration IA.' });
  }
});

router.post('/test-connection', async (req: Request, res: Response) => {
  try {
    const parsed = testConnectionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de test invalides.' });
    }
    const result = await testAiSpeciesConnection(parsed.data);
    return res.json(result);
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/test-connection]', err);
    return res.status(500).json({ ok: false, details: err?.message || 'Erreur lors du test IA.' });
  }
});

router.post('/discover-models', async (req: Request, res: Response) => {
  try {
    const parsed = discoverModelsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, models: [], message: 'Paramètres de découverte invalides.' });
    }
    const result = await discoverAvailableAiModels({
      engineType: parsed.data.engineType || 'ollama',
      endpointUrl: parsed.data.endpointUrl,
      apiKey: parsed.data.apiKey,
    });
    return res.json(result);
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/discover-models]', err);
    return res.status(500).json({
      ok: false,
      models: [],
      message: err?.message || 'Impossible de lister les modèles disponibles.',
    });
  }
});

router.post('/test-photo', async (req: Request, res: Response) => {
  try {
    const parsed = testPhotoSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Image de test invalide.' });
    }
    const match = parsed.data.photoDataUrl.trim().match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ message: 'Format data URL image invalide.' });
    }
    const mime = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      return res.status(400).json({ message: 'Image vide ou supérieure à 10 Mo.' });
    }
    const analysis = await analyzePhotoBufferWithAi(
      buffer,
      mime,
      parsed.data.declaredSpeciesName || null
    );
    return res.json({ ok: true, analysis });
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/test-photo]', err);
    return res.status(400).json({
      ok: false,
      message: err?.message || "Impossible d'analyser cette photo de test.",
    });
  }
});

router.get('/stats', async (_req: Request, res: Response) => {
  try {
    const stats = await getAiSpeciesDashboardStats();
    return res.json({ stats });
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/stats]', err);
    return res.status(500).json({ message: 'Impossible de charger les statistiques IA.' });
  }
});

router.get('/recent-analyses', async (req: Request, res: Response) => {
  try {
    await ensureAiSpeciesTables();
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
    const resDb = await pg.query(
      `SELECT * FROM prelevement_ai_analyses ORDER BY analyzed_at DESC LIMIT $1`,
      [limit]
    );
    return res.json({ items: resDb.rows || [] });
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/recent-analyses]', err);
    return res.status(500).json({ message: 'Impossible de charger les analyses récentes.' });
  }
});

router.get('/correction-logs', async (req: Request, res: Response) => {
  try {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 200));
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const onlyAiAssisted = String(req.query.onlyAiAssisted || '').toLowerCase() === 'true';
    const alertStatus = typeof req.query.alertStatus === 'string' ? req.query.alertStatus : undefined;
    const region = typeof req.query.region === 'string' ? req.query.region : undefined;
    const minConfidence =
      req.query.minConfidence !== undefined && req.query.minConfidence !== ''
        ? Number(req.query.minConfidence)
        : undefined;
    const maxConfidence =
      req.query.maxConfidence !== undefined && req.query.maxConfidence !== ''
        ? Number(req.query.maxConfidence)
        : undefined;
    const items = await listPrelevementCorrectionLogs({
      limit,
      search,
      onlyAiAssisted,
      alertStatus,
      region,
      minConfidence,
      maxConfidence,
    });
    return res.json({ items });
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/correction-logs]', err);
    return res.status(500).json({ message: 'Impossible de charger le journal des corrections.' });
  }
});

router.get('/correction-logs/:id/photo/:side', async (req: Request, res: Response) => {
  try {
    const logId = Number(req.params.id);
    const side = String(req.params.side || '').toLowerCase();
    if (!Number.isInteger(logId) || logId <= 0 || (side !== 'before' && side !== 'after')) {
      return res.status(400).json({ message: 'Paramètres photo invalides.' });
    }
    const result = await getCorrectionLogPhotoBinary(logId, side);
    if (!result) {
      return res.status(404).json({ message: 'Photo introuvable.' });
    }
    res.setHeader('Content-Type', result.mime || 'image/webp');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(result.buffer);
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/correction-logs/:id/photo/:side]', err);
    return res.status(500).json({ message: 'Impossible de charger cette photo.' });
  }
});

export default router;
