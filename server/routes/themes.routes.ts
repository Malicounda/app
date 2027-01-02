import { Router } from 'express';
import { isAdmin, isAuthenticated } from './middlewares/auth.middleware.js';
import {
  getActiveTheme,
  getNotificationIcon,
  listThemes,
  saveTheme,
  deleteTheme,
} from '../controllers/themes.controller.js';

const router = Router();

// GET /api/themes/active - Récupérer le thème actif (accessible publiquement)
router.get('/active', getActiveTheme);

// GET /api/themes/notification-icon - Icône dynamique des notifications système (publique)
router.get('/notification-icon', getNotificationIcon);

// GET /api/themes - Lister tous les thèmes (admin/superadmin)
router.get('/', isAuthenticated, isAdmin, listThemes);

// POST /api/themes - Créer ou mettre à jour un thème (admin/superadmin)
router.post('/', isAuthenticated, isAdmin, saveTheme);

// DELETE /api/themes/:id - Supprimer un thème (admin/superadmin)
router.delete('/:id', isAuthenticated, isAdmin, deleteTheme);

export default router;
