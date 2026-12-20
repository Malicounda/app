import { Router } from 'express';
import multer from 'multer';
import { previewShapefile, uploadShapefile } from '../controllers/shapefile.controller.js';
import { isAuthenticated, isAdmin } from './middlewares/auth.middleware.js';

const router = Router();

// Configuration de multer pour l'upload de fichiers
const storage = multer.memoryStorage();
const upload = multer({ 
  storage,
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB max
});

const shapefileFields = upload.fields([
  { name: 'shp', maxCount: 1 },
  { name: 'shx', maxCount: 1 },
  { name: 'dbf', maxCount: 1 },
  { name: 'prj', maxCount: 1 },
  { name: 'cpg', maxCount: 1 }
]);

// Route pour prévisualiser les colonnes .dbf et les premières lignes avant import
router.post('/preview', isAuthenticated, isAdmin, shapefileFields, previewShapefile);

// Route pour téléverser un shapefile
router.post(
  '/upload',
  isAuthenticated,
  isAdmin,
  shapefileFields,
  uploadShapefile
);

export default router;
