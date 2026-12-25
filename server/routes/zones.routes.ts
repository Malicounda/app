import { sql } from 'drizzle-orm';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createZone, deleteZone, getZones, getZonesCounts, importZones, updateZone } from '../controllers/zones.controller.js';
import { db } from '../db.js';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { getUploadsDir } from '../lib/uploadsPath.js';
import {
  detectShapefileProjection,
  extractFirstCoordFromGeometry,
  getDbLocationsCatalog,
  syncZoneMetricsAndAdmin,
} from '../lib/zoneGeometryIntegrity.js';
import { isAdmin, isAuthenticated } from './middlewares/auth.middleware.js';

const router = express.Router();

// Multer: stockage temporaire sur disque pour gros CSV
const tmpDir = path.join(getUploadsDir(), 'temp');
if (!fs.existsSync(tmpDir)) {
  try { fs.mkdirSync(tmpDir, { recursive: true }); } catch {}
}
const upload = multer({ dest: tmpDir, limits: { fileSize: 20 * 1024 * 1024 } });

// Multer: stockage permanent dans le répertoire persistant UPLOADS/STORAGE_PATH
const docsDir = path.join(getUploadsDir(), 'documents');
if (!fs.existsSync(docsDir)) {
  try { fs.mkdirSync(docsDir, { recursive: true }); } catch {}
}

const sanitize = (name: string) => name.replace(/[^A-Za-z0-9_.-]+/g, '_');
const storageDocs = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, docsDir),
  filename: (_req, file, cb) => {
    const original = file.originalname || 'file';
    const ext = path.extname(original) || '';
    const base = path.basename(original, ext);
    const safeBase = sanitize(base).slice(0, 100) || 'file';
    const unique = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    cb(null, `${unique}-${safeBase}${ext}`);
  }
});
const ALLOWED_ZONE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt',
  '.shp', '.shx', '.dbf', '.prj', '.cpg', '.sbn', '.sbx',
  '.geojson', '.json', '.kml', '.kmz', '.zip',
]);
const uploadDocs = multer({
  storage: storageDocs,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file?.originalname || '')).toLowerCase();
    if (!ALLOWED_ZONE_EXTENSIONS.has(ext)) {
      return cb(new Error('Type de fichier non autorisé pour les zones.'));
    }
    cb(null, true);
  },
});

// Service sécurisé des photos et pièces jointes de zones (passe par /api/* sous Nginx)
router.get('/files/:filename', (req, res) => {
  try {
    const rawName = decodeURIComponent(String(req.params.filename || '')).trim();
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName || safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
      return res.status(400).json({ message: 'Nom de fichier invalide' });
    }
    const candidates = [
      path.join(docsDir, safeName),
      path.join(getUploadsDir(), 'amodiataires', safeName),
      path.resolve(process.cwd(), 'uploads', 'documents', safeName),
      path.resolve(process.cwd(), 'dist', 'uploads', 'documents', safeName),
    ];
    const foundPath = candidates.find((p) => fs.existsSync(p));
    if (!foundPath) {
      return res.status(404).json({ message: 'Fichier introuvable' });
    }
    const ext = path.extname(safeName).toLowerCase();
    const mimeByExt: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf',
    };
    res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.svg') {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
    return res.sendFile(foundPath);
  } catch (err) {
    console.error('[GET /api/zones/files/:filename]', err);
    return res.status(500).json({ message: 'Erreur lecture du fichier' });
  }
});

// Liste des zones (FeatureCollection). Filtrage optionnel par type: ?type=zic|amodiee
router.get('/', getZones);

// Compteurs légers par type
router.get('/counts', getZonesCounts);

// Régions et départements canoniques directement depuis la base de données
router.get('/locations', async (_req, res) => {
  try {
    const catalog = await getDbLocationsCatalog();
    return res.json(catalog);
  } catch (err) {
    console.error('[GET /api/zones/locations]', err);
    return res.status(500).json({ message: 'Erreur chargement régions et départements depuis la base.' });
  }
});

// Création d'une zone (V1: GeoJSON obligatoire - réservé Admin / SuperAdmin)
router.post('/', isAuthenticated, isAdmin, upload.none(), createZone);

// Mise à jour d'une zone (avec upload de photo/attachments - réservé Admin / SuperAdmin)
router.put('/:id', isAuthenticated, isAdmin, uploadDocs.any(), updateZone);

// Import CSV pour créer une zone polygonale (réservé Admin / SuperAdmin)
router.post('/import', isAuthenticated, isAdmin, upload.single('file'), importZones);

// Import Shapefile pour créer une zone polygonale (réservé Admin / SuperAdmin)
router.post('/import-shapefile', isAuthenticated, isAdmin, uploadDocs.fields([
  { name: 'shp', maxCount: 1 },
  { name: 'shx', maxCount: 1 },
  { name: 'dbf', maxCount: 1 },
  { name: 'prj', maxCount: 1 }
]), async (req, res) => {
  try {
    console.log('[SHAPEFILE IMPORT] Début du traitement');
    console.log('[SHAPEFILE IMPORT] Files:', req.files);
    console.log('[SHAPEFILE IMPORT] Body:', req.body);

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };

    if (!files || !files.shp || !files.shx || !files.dbf) {
      return res.status(400).json({
        ok: false,
        message: 'Fichiers manquants. Les fichiers .shp, .shx et .dbf sont requis.'
      });
    }

    const { zoneType, zoneName } = req.body;

    if (!zoneType) {
      return res.status(400).json({
        ok: false,
        message: 'Le type de zone est requis.'
      });
    }

    // Chemins des fichiers uploadés
    const shpPath = files.shp[0].path;
    const dbfPath = files.dbf[0].path;
    const prjPath = files.prj ? files.prj[0].path : null;

    console.log('[SHAPEFILE IMPORT] Lecture du shapefile:', shpPath);

    // Importer proj4 pour la conversion de coordonnées
    const proj4 = (await import('proj4')).default;

    // Définir les projections (UTM 28N/29N, WebMercator, WGS84)
    proj4.defs('EPSG:32628', '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs');
    proj4.defs('EPSG:32629', '+proj=utm +zone=29 +datum=WGS84 +units=m +no_defs');
    proj4.defs('EPSG:3857', '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs');
    proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs');

    let prjContent: string | null = null;
    if (prjPath) {
      try {
        prjContent = fs.readFileSync(prjPath, 'utf-8');
        console.log('[SHAPEFILE IMPORT] Contenu .prj:', prjContent.substring(0, 120));
      } catch (error) {
        console.warn('[SHAPEFILE IMPORT] Impossible de lire le fichier .prj:', error);
      }
    }

    // Importer dynamiquement la bibliothèque shapefile
    const shapefile = await import('shapefile');

    // Lire le shapefile
    const source = await shapefile.open(shpPath, dbfPath);
    let result = await source.read();
    const coordinates: { latitude: string; longitude: string }[] = [];
    let featureCount = 0;

    // Détecter la projection en combinant .prj ET vérification systématique des coordonnées réelles
    const firstCoord = !result.done && result.value?.geometry
      ? extractFirstCoordFromGeometry(result.value.geometry)
      : null;
    const detectedProjection = detectShapefileProjection(prjContent, firstCoord);
    console.log('[SHAPEFILE IMPORT] Extraction et conversion des coordonnées...');
    console.log('[SHAPEFILE IMPORT] Projection source finale:', detectedProjection, '| échantillon:', firstCoord);

    // Fonction pour convertir les coordonnées (utilise detectedProjection)
    const convertCoords = (x: number, y: number): [number, number] => {
      if (detectedProjection !== 'EPSG:4326') {
        const [lon, lat] = proj4(detectedProjection, 'EPSG:4326', [x, y]);
        return [lon, lat];
      }
      // Déjà en WGS84
      return [x, y];
    };

    // IMPORTANT: Pour l'instant, on ne traite que le PREMIER polygone
    // pour éviter de mélanger tous les polygones en une seule zone
    let processedFirstFeature = false;

    while (!result.done && !processedFirstFeature) {
      const feature = result.value;
      featureCount++;

      if (feature && feature.geometry) {
        console.log(`[SHAPEFILE IMPORT] Feature ${featureCount}:`, feature.geometry.type);

        // Traiter selon le type de géométrie
        if (feature.geometry.type === 'Polygon') {
          // Extraire les coordonnées du premier ring (extérieur)
          const coords = feature.geometry.coordinates[0];
          for (const [x, y] of coords) {
            const [lon, lat] = convertCoords(x, y);
            coordinates.push({
              latitude: lat.toFixed(6),
              longitude: lon.toFixed(6)
            });
          }
          processedFirstFeature = true; // Arrêter après le premier polygone
        } else if (feature.geometry.type === 'MultiPolygon') {
          // Pour MultiPolygon, prendre le premier polygone
          const coords = feature.geometry.coordinates[0][0];
          for (const [x, y] of coords) {
            const [lon, lat] = convertCoords(x, y);
            coordinates.push({
              latitude: lat.toFixed(6),
              longitude: lon.toFixed(6)
            });
          }
          processedFirstFeature = true; // Arrêter après le premier polygone
        } else if (feature.geometry.type === 'Point') {
          const [x, y] = feature.geometry.coordinates;
          const [lon, lat] = convertCoords(x, y);
          coordinates.push({
            latitude: lat.toFixed(6),
            longitude: lon.toFixed(6)
          });
          processedFirstFeature = true; // Arrêter après le premier point
        } else if (feature.geometry.type === 'LineString') {
          const coords = feature.geometry.coordinates;
          for (const [x, y] of coords) {
            const [lon, lat] = convertCoords(x, y);
            coordinates.push({
              latitude: lat.toFixed(6),
              longitude: lon.toFixed(6)
            });
          }
          processedFirstFeature = true; // Arrêter après la première ligne
        }
      }

      result = await source.read();
    }

    console.log(`[SHAPEFILE IMPORT] ⚠️ ATTENTION: Seul le premier polygone a été traité (sur ${featureCount} features au total)`);

    console.log(`[SHAPEFILE IMPORT] ${coordinates.length} coordonnées extraites`);

    // Afficher les 3 premières coordonnées pour vérification
    if (coordinates.length > 0) {
      console.log('[SHAPEFILE IMPORT] Échantillon des 3 premières coordonnées:');
      coordinates.slice(0, 3).forEach((coord, i) => {
        console.log(`  [${i}] lat=${coord.latitude}, lon=${coord.longitude}`);
      });
    }

    if (coordinates.length === 0) {
      // Nettoyer les fichiers
      fs.unlinkSync(shpPath);
      fs.unlinkSync(dbfPath);
      if (prjPath) fs.unlinkSync(prjPath);

      return res.status(400).json({
        ok: false,
        message: 'Aucune coordonnée valide trouvée dans le shapefile'
      });
    }

    // Calculer le centroïde pour détecter la région
    const lats = coordinates.map(c => parseFloat(c.latitude));
    const lons = coordinates.map(c => parseFloat(c.longitude));
    const centroidLat = lats.reduce((a, b) => a + b, 0) / lats.length;
    const centroidLon = lons.reduce((a, b) => a + b, 0) / lons.length;

    console.log(`[SHAPEFILE IMPORT] Centroïde calculé: ${centroidLat}, ${centroidLon}`);

    // Détecter région/département/commune/arrondissement à partir du centroïde
    let region: string | null = null;
    let departement: string | null = null;
    let commune: string | null = null;
    let arrondissement: string | null = null;

    try {
      const areas = await resolveAdministrativeAreas(centroidLat, centroidLon);
      region = areas?.region || null;
      departement = areas?.departement || null;
      commune = areas?.commune || null;
      arrondissement = areas?.arrondissement || null;
      console.log('[SHAPEFILE IMPORT] Aires admin détectées:', { region, departement, commune, arrondissement });
    } catch (error) {
      console.warn('[SHAPEFILE IMPORT] Erreur lors de la détection région/département:', error);
    }

    // Enregistrer directement dans la table 'zones' (demande: importer shapefile dans zones)
    console.log('[SHAPEFILE IMPORT] Enregistrement dans zones...');
    console.log('[SHAPEFILE IMPORT] Type de zone (brut):', zoneType);
    console.log('[SHAPEFILE IMPORT] Nom de la zone:', zoneName);

    try {
      // Construire le WKT (Well-Known Text) pour PostGIS (en 4326)
      const coordsWKT = coordinates.map(c => `${c.longitude} ${c.latitude}`).join(', ');
      const wkt = `POLYGON((${coordsWKT}))`;

      console.log('[SHAPEFILE IMPORT] WKT créé avec', coordinates.length, 'points');

      // Normaliser le type pour respecter le CHECK sur zones.type
      const rawType = String(zoneType || '').toLowerCase();
      const normalizedType = rawType
        .replace(/[éèêë]/g, 'e')
        .replace(/\s+/g, '_')
        .replace(/parc[_-]?de[_-]?visite|parc[_-]?visite/g, 'parc_visite');
      const allowedTypes = new Set(['zic', 'amodiee', 'parc_visite', 'regulation']);
      const finalType = allowedTypes.has(normalizedType) ? normalizedType : 'regulation';

      // Insérer dans zones (geometry en 4326, 2D, validée & orientée CCW)
      const createdBy = (req as any)?.user?.username || 'system';
      const insRes = await db.execute(sql`
        INSERT INTO zones (
          name, "type", status, color,
          responsible_name, responsible_phone, responsible_email, responsible_photo,
          attachments, notes, guides_count, trackers_count,
          geometry, region, departement, commune, arrondissement,
          centroid_lat, centroid_lon, area_sq_km, created_by, created_at, updated_at
        ) VALUES (
          ${zoneName},
          ${finalType},
          'active',
          NULL,
          NULL, NULL, NULL, NULL,
          NULL, NULL, NULL, NULL,
          ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromText(${wkt}, 4326), 4326)))),
          ${region},
          ${departement},
          ${commune},
          ${arrondissement},
          ${centroidLat},
          ${centroidLon},
          NULL,
          ${createdBy},
          NOW(),
          NOW()
        )
        RETURNING id
      `);
      const insRow = Array.isArray(insRes) ? insRes[0] : (insRes as any)?.rows?.[0];
      if (insRow?.id) {
        await syncZoneMetricsAndAdmin(Number(insRow.id));
        const refreshedRes = await db.execute(sql`SELECT region, departement FROM zones WHERE id = ${Number(insRow.id)} LIMIT 1`);
        const refreshed = Array.isArray(refreshedRes) ? refreshedRes[0] : (refreshedRes as any)?.rows?.[0];
        if (refreshed?.region) region = refreshed.region;
        if (refreshed?.departement) departement = refreshed.departement;
      }

      console.log('[SHAPEFILE IMPORT] ✅ Zone enregistrée dans zones');

      // Nettoyer les fichiers temporaires
      try {
        fs.unlinkSync(shpPath);
        fs.unlinkSync(dbfPath);
        if (prjPath) fs.unlinkSync(prjPath);
        console.log('[SHAPEFILE IMPORT] Fichiers temporaires supprimés');
      } catch (error) {
        console.warn('[SHAPEFILE IMPORT] Erreur lors de la suppression des fichiers:', error);
      }

      // Retourner succès
      res.json({
        ok: true,
        message: `Zone "${zoneName}" créée avec succès dans protected_zones`,
        zoneType,
        region,
        departement,
        coordinatesCount: coordinates.length
      });

    } catch (dbError: any) {
      console.error('[SHAPEFILE IMPORT] Erreur lors de l\'insertion dans protected_zones:', dbError);

      // Nettoyer les fichiers en cas d'erreur
      try {
        fs.unlinkSync(shpPath);
        fs.unlinkSync(dbfPath);
        if (prjPath) fs.unlinkSync(prjPath);
      } catch {}

      throw new Error(`Erreur lors de l'enregistrement dans la base de données: ${dbError.message}`);
    }

  } catch (error: any) {
    console.error('[SHAPEFILE IMPORT] Erreur:', error);

    // Nettoyer les fichiers en cas d'erreur
    try {
      const files = req.files as { [fieldname: string]: Express.Multer.File[] };
      if (files) {
        if (files.shp) fs.unlinkSync(files.shp[0].path);
        if (files.shx) fs.unlinkSync(files.shx[0].path);
        if (files.dbf) fs.unlinkSync(files.dbf[0].path);
        if (files.prj) fs.unlinkSync(files.prj[0].path);
      }
    } catch {}

    res.status(500).json({
      ok: false,
      message: error?.message || 'Erreur lors du traitement du shapefile'
    });
  }
});

// Suppression d'une zone (réservé Admin / SuperAdmin)
router.delete('/:id', isAuthenticated, isAdmin, deleteZone);

export default router;
