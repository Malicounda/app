import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import { pg } from '../db.js';
import {
  analyzePhotoBufferWithAi,
  deleteAiTaxonomyEntry,
  deletePrelevementCorrectionLog,
  discoverAvailableAiModels,
  ensureAiSpeciesTables,
  getAiSpeciesConfigPublic,
  getAiSpeciesDashboardStats,
  getCorrectionLogPhotoBinary,
  importWestAfricaTaxonomyPreset,
  listAiTaxonomyOverview,
  listPrelevementCorrectionLogs,
  searchExternalTaxonomy,
  testAiSpeciesConnection,
  updateAiSpeciesConfig,
  updateAiTaxonomyEntry,
  upsertAiTaxonomyEntry,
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

router.delete('/correction-logs/:id', async (req: Request, res: Response) => {
  try {
    const logId = Number(req.params.id);
    if (!Number.isInteger(logId) || logId <= 0) {
      return res.status(400).json({ message: 'Identifiant de journal invalide.' });
    }
    const deleted = await deletePrelevementCorrectionLog(logId);
    if (!deleted) {
      return res.status(404).json({ message: 'Entrée du journal introuvable.' });
    }
    return res.json({ success: true, id: logId, message: 'Entrée supprimée du journal des corrections.' });
  } catch (err: any) {
    console.error('[DELETE /superadmin/ai-species/correction-logs/:id]', err);
    return res.status(500).json({ message: 'Impossible de supprimer cette entrée du journal.' });
  }
});

// ============================================================================
// Enrichissement taxonomique BioCLIP (GBIF Backbone, iNaturalist, Afrique de l'Ouest)
// ============================================================================

const searchExternalTaxonSchema = z.object({
  source: z.enum(['gbif', 'inaturalist']).default('gbif'),
  query: z.string().trim().min(2).max(120),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

const upsertTaxonSchema = z.object({
  scientificName: z.string().trim().min(2).max(200),
  frenchName: z.string().trim().min(1).max(200),
  aliases: z.string().trim().max(300).optional().nullable(),
  groupe: z.string().trim().max(60).optional(),
  taxonClass: z.string().trim().max(80).optional().nullable(),
  taxonOrder: z.string().trim().max(80).optional().nullable(),
  taxonFamily: z.string().trim().max(100).optional().nullable(),
  source: z.string().trim().max(32).optional(),
  externalTaxonId: z.string().trim().max(80).optional().nullable(),
  chassable: z.boolean().optional(),
});

const updateTaxonSchema = z.object({
  frenchName: z.string().trim().min(1).max(200).optional(),
  aliases: z.string().trim().max(300).optional().nullable(),
  groupe: z.string().trim().max(60).optional(),
  active: z.boolean().optional(),
  chassable: z.boolean().optional(),
});

router.get('/taxonomy', async (_req: Request, res: Response) => {
  try {
    const overview = await listAiTaxonomyOverview();
    return res.json(overview);
  } catch (err: any) {
    console.error('[GET /superadmin/ai-species/taxonomy]', err);
    return res.status(500).json({ message: 'Impossible de charger la base taxonomique IA.' });
  }
});

router.post('/taxonomy/search-external', async (req: Request, res: Response) => {
  try {
    const parsed = searchExternalTaxonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, items: [], message: 'Requête taxonomique invalide.' });
    }
    const result = await searchExternalTaxonomy({
      source: parsed.data.source || 'gbif',
      query: String(parsed.data.query || ''),
      limit: parsed.data.limit,
    });
    return res.json(result);
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/taxonomy/search-external]', err);
    return res.status(500).json({ ok: false, items: [], message: 'Erreur lors de la recherche taxonomique.' });
  }
});

router.post('/taxonomy/import-west-africa-preset', async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const actorName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'SuperAdmin';
    const result = await importWestAfricaTaxonomyPreset(actorName);
    const overview = await listAiTaxonomyOverview();
    return res.json({
      ok: true,
      ...result,
      overview,
      message:
        result.inserted > 0
          ? `${result.inserted} nouvelle(s) espèce(s) d'Afrique de l'Ouest ajoutée(s) à BioCLIP.`
          : "Toutes les espèces du pack Afrique de l'Ouest sont déjà présentes.",
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/taxonomy/import-west-africa-preset]', err);
    return res.status(500).json({ message: "Impossible d'importer le pack Afrique de l'Ouest." });
  }
});

router.post('/taxonomy', async (req: Request, res: Response) => {
  try {
    const parsed = upsertTaxonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Données taxonomiques invalides.', issues: parsed.error.issues });
    }
    const user = req.user as any;
    const actorName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'SuperAdmin';
    await upsertAiTaxonomyEntry(
      {
        scientificName: String(parsed.data.scientificName || ''),
        frenchName: String(parsed.data.frenchName || ''),
        aliases: parsed.data.aliases,
        groupe: parsed.data.groupe,
        taxonClass: parsed.data.taxonClass,
        taxonOrder: parsed.data.taxonOrder,
        taxonFamily: parsed.data.taxonFamily,
        source: parsed.data.source,
        externalTaxonId: parsed.data.externalTaxonId,
        chassable: parsed.data.chassable,
      },
      actorName
    );
    const overview = await listAiTaxonomyOverview();
    return res.status(201).json({
      ok: true,
      overview,
      message: `${parsed.data.frenchName} (${parsed.data.scientificName}) ajoutée à la base BioCLIP.`,
    });
  } catch (err: any) {
    console.error('[POST /superadmin/ai-species/taxonomy]', err);
    return res.status(400).json({ message: err?.message || "Impossible d'ajouter cette espèce." });
  }
});

router.patch('/taxonomy/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide.' });
    }
    const parsed = updateTaxonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres invalides.' });
    }
    await updateAiTaxonomyEntry(id, parsed.data);
    const overview = await listAiTaxonomyOverview();
    return res.json({ ok: true, overview, message: 'Espèce taxonomique mise à jour.' });
  } catch (err: any) {
    console.error('[PATCH /superadmin/ai-species/taxonomy/:id]', err);
    return res.status(400).json({ message: err?.message || 'Mise à jour impossible.' });
  }
});

router.delete('/taxonomy/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide.' });
    }
    await deleteAiTaxonomyEntry(id);
    const overview = await listAiTaxonomyOverview();
    return res.json({ ok: true, overview, message: 'Espèce retirée de la base taxonomique IA.' });
  } catch (err: any) {
    console.error('[DELETE /superadmin/ai-species/taxonomy/:id]', err);
    return res.status(400).json({ message: err?.message || 'Suppression impossible.' });
  }
});

export default router;
