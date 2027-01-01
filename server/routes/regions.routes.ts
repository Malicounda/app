import { Router } from 'express';
import {
    getArrondissements,
    getCachedGeoLayer,
    getCommunes,
    getDepartements,
    getLocalites,
    getRegions,
    invalidateGeoLayersCache,
    sendGeoJsonBuffer,
    setCachedGeoLayer
} from '../controllers/regions.controller.js';
import { detectDepartementFromPoint, detectRegionFromPoint } from '../controllers/statuses.controller.js';
import { getAdminDivisions } from '../lib/adminDivisionsService.js';
import { isAuthenticated, isAdmin } from './middlewares/auth.middleware.js';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';


const router = Router();

// Endpoint référentiel léger (sans géométries) alimenté dynamiquement depuis les tables PostgreSQL
// `regions` et `departements` (remplace tout enum figé par pays).
router.get('/admin-divisions', async (_req, res) => {
  try {
    const payload = await getAdminDivisions();
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json(payload);
  } catch (error) {
    console.error('[GET /admin-divisions]', error);
    return res.status(500).json({ message: 'Impossible de charger les divisions administratives' });
  }
});

// Routes pour les régions et départements
// Ces routes pourraient être protégées par authentification si nécessaire
router.get('/regions', isAuthenticated, getRegions);
router.get('/departements', isAuthenticated, getDepartements);
router.get('/communes', isAuthenticated, getCommunes);
router.get('/localites', isAuthenticated, getLocalites);
router.get('/arrondissements', isAuthenticated, getArrondissements);

// Routes pour détecter la région/département à partir de coordonnées (PostGIS)
router.get('/regions/detect-from-point', isAuthenticated, detectRegionFromPoint);
router.get('/departements/detect-from-point', isAuthenticated, detectDepartementFromPoint);

// ─── DELETE routes pour la suppression d'entités géographiques (admin only) ───

router.delete('/regions/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ ok: false, error: 'ID invalide' });
    await db.execute(sql`DELETE FROM regions WHERE id = ${id}`);
    invalidateGeoLayersCache();
    res.json({ ok: true, message: 'Région supprimée' });
  } catch (error) {
    console.error('[DELETE /regions/:id]', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression' });
  }
});

router.delete('/departements/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ ok: false, error: 'ID invalide' });
    await db.execute(sql`DELETE FROM departements WHERE id = ${id}`);
    invalidateGeoLayersCache();
    res.json({ ok: true, message: 'Département supprimé' });
  } catch (error) {
    console.error('[DELETE /departements/:id]', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression' });
  }
});

router.delete('/communes/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ ok: false, error: 'ID invalide' });
    await db.execute(sql`DELETE FROM communes WHERE id = ${id}`);
    invalidateGeoLayersCache();
    res.json({ ok: true, message: 'Commune supprimée' });
  } catch (error) {
    console.error('[DELETE /communes/:id]', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression' });
  }
});

router.delete('/arrondissements/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ ok: false, error: 'ID invalide' });
    await db.execute(sql`DELETE FROM arrondissements WHERE id = ${id}`);
    invalidateGeoLayersCache();
    res.json({ ok: true, message: 'Arrondissement supprimé' });
  } catch (error) {
    console.error('[DELETE /arrondissements/:id]', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression' });
  }
});

// ─── Eco-géographie zones : GET + DELETE ───

router.get('/eco-zones', isAuthenticated, async (_req, res) => {
  try {
    const cached = getCachedGeoLayer('eco-zones');
    if (cached) {
      return sendGeoJsonBuffer(res, cached);
    }

    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'eco_geographie_zones'
    `) as unknown as { column_name: string }[];
    const has = (c: string) => cols.some(k => k.column_name === c);

    const geomCol = has('geom') ? 'geom' : (has('geometry') ? 'geometry' : null);
    const nomCol = has('nom') ? 'nom' : (has('name') ? 'name' : null);
    const idCol = has('id') ? 'id' : (has('ogc_fid') ? 'ogc_fid' : null);

    if (!idCol || !geomCol) {
      return res.json({ type: 'FeatureCollection', features: [] });
    }

    const selects: string[] = [`"${idCol}" as id`];
    if (nomCol) selects.push(`"${nomCol}" as nom`);
    if (has('area')) selects.push(`area`);
    if (has('perimeter')) selects.push(`perimeter`);
    if (has('zone')) selects.push(`zone`);
    selects.push(
      `ST_AsGeoJSON(ST_Transform(CASE WHEN ST_SRID(${geomCol}) = 0 THEN ST_SetSRID(ST_Force2D(${geomCol}), 32628) ELSE ST_Force2D(${geomCol}) END, 4326)) as geometry`
    );

    const query = `SELECT ${selects.join(', ')} FROM eco_geographie_zones`;
    const rows = await db.execute(sql.raw(query)) as any[];
    const items = Array.isArray(rows) ? rows : (rows as any);

    const features = items.map((item: any) => {
      const { geometry, ...properties } = item;
      return {
        type: 'Feature',
        geometry: geometry ? JSON.parse(geometry) : null,
        properties: { ...properties, nom: properties.nom || `ID: ${properties.id}` }
      };
    }).filter((f: any) => !!f.geometry);

    const buf = setCachedGeoLayer('eco-zones', { type: 'FeatureCollection', features });
    return sendGeoJsonBuffer(res, buf);
  } catch (error) {
    console.error('[GET /eco-zones]', error);
    res.status(200).json({ type: 'FeatureCollection', features: [] });
  }
});

router.delete('/eco-zones/:id', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ ok: false, error: 'ID invalide' });
    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'eco_geographie_zones'
    `) as unknown as { column_name: string }[];
    const idCol = cols.some(c => c.column_name === 'id') ? 'id' : (cols.some(c => c.column_name === 'ogc_fid') ? 'ogc_fid' : null);
    if (!idCol) return res.status(404).json({ ok: false, error: 'Colonne identifiant introuvable' });
    await db.execute(sql.raw(`DELETE FROM eco_geographie_zones WHERE "${idCol}" = ${id}`));
    invalidateGeoLayersCache();
    res.json({ ok: true, message: 'Zone éco-géographique supprimée' });
  } catch (error) {
    console.error('[DELETE /eco-zones/:id]', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression' });
  }
});

export default router;
