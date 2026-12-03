import express, { Router } from 'express';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
import { createHuntingReport, getHuntingReports, getHuntingReportPhoto } from '../controllers/huntingReports.controller.js';
import multer from 'multer';

const router: Router = express.Router();
router.use(isAuthenticated, checkDomain('CHASSE'));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Créer une nouvelle déclaration d'abattage (accepte multipart/form-data avec champ 'photo')
// Note : isAuthenticated et checkDomain('CHASSE') sont déjà appliqués via router.use ci-dessus
router.post('/', upload.single('photo'), createHuntingReport);

// Lister les déclarations de l'utilisateur (auth) ou via ?userId=
router.get('/', getHuntingReports);

// Récupérer la photo d'une déclaration
router.get('/:id/photo', getHuntingReportPhoto);

export default router;
