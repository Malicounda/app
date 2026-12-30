import { Express, NextFunction, Request, Response, Router } from 'express';
import { getMySectorAgents } from '../controllers/regional.controller.js';
import {
    getArrondissementStatuses,
    getCommuneStatuses,
    getDepartementStatuses,
    getRegionStatuses,
    getRegionsGeoJSONFromDB,
    putArrondissementStatus,
    putCommuneStatus,
    putDepartementStatus,
    putRegionStatus,
    putRegionStatusByParam,
} from '../controllers/statuses.controller.js';
import { isAgent } from '../src/middleware/roles.js';
import adminRoutes from './admin.routes.js';
import affectationsRoutes from './affectations.routes.js';
import agentsRoutes from './agents.routes.js';
import amodiatairesRoutes from './amodiataires.routes.js';
import alertRoutes from './alerts.routes.js';
import authRoutes from './auth.routes.js';
import declarationEspecesRoutes from './declaration-especes.routes.js';
import domainesRoutes from './domaines.routes.js';
import ecoZonesRoutes from './ecoZones.routes.js';
import guideHunterAssociationsRoutes from './guide-hunter-associations.routes.js';
import guideRoutes from './guides.routes.js';
import historyRoutes from './history.routes.js';
import hunterAttachmentsRoutes from './hunterAttachments.routes.js';
import hunterDocumentsRoutes from './hunterDocuments.routes.js';
import hunterRoutes from './hunters.routes.js';
import huntingActivitiesRoutes from './hunting-activities.routes.js';
import huntingReportsRoutes from './huntingReports.routes.js';
import carnetRoutes from './carnet.routes.js';
import infractionsRoutes from './infractions.routes.js';
import localitesRoutes from './localites.routes.js';
import messageRoutes from './messages.routes.js';
import hunterGroupsRoutes from './hunter-groups.routes.js';
import { isAdmin, isAdminAgentOrSubAgent, isAuthenticated } from './middlewares/auth.middleware.js';
import { idempotencyMiddleware } from './middlewares/idempotency.middleware.js';
import { apiTelemetryMiddleware } from './middlewares/apiTelemetry.middleware.js';
import permitRequestsRoutes from './permit-requests.routes.js';
import permitValidationRoutes from './permit-validation.routes.js';
import permitCategoriesRoutes from './permitCategories.routes.js';
import permitRoutes from './permits.routes.js';
import protectedZonesRoutes from './protectedZones.routes.js';
import pushRoutes from './push.routes.js';
import reboisementRoutes from './reboisement.routes.js';
import citesRoutes from './cites.routes.js';
import regionsRoutes from './regions.routes.js';
import rolesMetierRoutes from './rolesMetier.routes.js';
import agentGradesRoutes from './agentGrades.routes.js';
import settingRoutes from './settings.routes.js';
import layerTablesRoutes from './layerTables.routes.js';
import shapefileRoutes from './shapefile.routes.js';
import sigWorkbenchRoutes from './sigWorkbench.routes.js';
import speciesRoutes from './species.routes.js';
import statsRoutes from './stats.routes.js';
import archivesRoutes from './archives.routes.js';
import syncRoutes from './sync.routes.js';
import taxesRoutes from './taxes.routes.js';
import userDomainsRoutes from './userDomains.routes.js';
import userRoutes from './users.routes.js';
import weaponsRoutes from './weapons.routes.js';
import zonesRoutes from './zones.routes.js';
import superadminCommsRoutes from './superadmin-comms.routes.js';
import superadminApiCenterRoutes from './superadmin-api-center.routes.js';
import superadminDatabaseRoutes from './superadmin-database.routes.js';
import superadminSecurityEventsRoutes from './superadmin-security-events.routes.js';
import superadminVpsRoutes from './superadmin-vps.routes.js';
import superadminDevicesRoutes, { adminBuildsRouter } from './superadmin-devices.routes.js';
import superadminAiSpeciesRoutes from './superadmin-ai-species.routes.js';
import otaPublicRoutes from './ota-public.routes.js';
import superadminOtaChannelsRoutes from './superadmin-ota-channels.routes.js';
import { syncCurrentBuildToOtaCatalog } from '../lib/otaChannelsService.js';
import {
  clientDiagnosticsPublicRoutes,
  superadminApkDiagnosticsRoutes,
} from './apk-diagnostics.routes.js';
import partnerGatewayRoutes from './partner-gateway.routes.js';
import territorialKpiRoutes from './territorialKpi.routes.js';
import themesRoutes from './themes.routes.js';
import publicRoutes from './public.routes.js';

/**
 * Construit le routeur API unifié (monté à la fois sur /api/v1 et /api pour rétrocompatibilité).
 */
export function createApiRouter(): Router {
  const api = Router();

  // Télémétrie API non bloquante (buffer mémoire + insertion batch PostgreSQL)
  api.use(apiTelemetryMiddleware);

  // Health-check public
  api.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', uptime: process.uptime() });
  });

  // Endpoints publics (ex: contact support direct, télémétrie crashs APK/Client, distribution OTA dynamique)
  api.use('/public', publicRoutes);
  api.use('/client-diagnostics', clientDiagnosticsPublicRoutes);
  api.use('/ota', otaPublicRoutes);

  // Passerelle API Partenaires contrôlée à 3 niveaux (avant les routeurs '/' protégés par session utilisateur)
  api.use('/partner/v1', partnerGatewayRoutes);

  // Middleware global d'idempotence (TTL 72h, X-Idempotency-Key optionnel, multipart/chunks exclus)
  api.use(idempotencyMiddleware);

  // Routes d'authentification
  api.use('/auth', authRoutes);

  // Routes pour les chasseurs
  api.use('/hunters', hunterRoutes);

  // Routes pour les permis de chasse
  api.use('/permits', permitRoutes);

  // Routes pour la messagerie
  api.use('/messages', messageRoutes);
  api.use('/hunter-groups', hunterGroupsRoutes);

  // Routes pour la synchronisation offline (batch)
  api.use('/sync', syncRoutes);

  // Routes pour les alertes et notifications push
  api.use('/alerts', alertRoutes);
  api.use('/push', pushRoutes);

  // Routes pour les taxes
  api.use('/taxes', taxesRoutes);

  // Routes pour les espèces
  api.use('/species', speciesRoutes);

  // Routes pour les domaines utilisateurs (multi-domain auth)
  api.use('/user-domains', userDomainsRoutes);
  api.use('/domaines', domainesRoutes);

  // Routes pour les affectations (moteur de droits des agents)
  api.use('/affectations', affectationsRoutes);

  // Routes pour les agents (registre)
  api.use('/agents', agentsRoutes);

  // Routes pour les rôles métier, grades et pilotage KPI
  api.use('/roles-metier', rolesMetierRoutes);
  api.use('/agent-grades', agentGradesRoutes);
  api.use('/territorial-kpi', territorialKpiRoutes);

  // Routes pour les catégories de permis et leurs tarifs
  api.use('/permit-categories', permitCategoriesRoutes);

  // Routes pour les rapports d'abattage, guides, carnet et activités de chasse
  api.use('/carnet', carnetRoutes);
  api.use('/hunting-reports', huntingReportsRoutes);
  api.use('/guides', guideRoutes);
  api.use('/guide-hunter-associations', guideHunterAssociationsRoutes);
  api.use('/declaration-especes', declarationEspecesRoutes);
  api.use('/hunting-activities', huntingActivitiesRoutes);

  // Routes pour la gestion des utilisateurs et paramètres
  api.use('/users', userRoutes);
  api.use('/settings/layer-tables', layerTablesRoutes);
  api.use('/settings', settingRoutes);

  // Routes pour l'historique, les statistiques et les archives pluriannuelles
  api.use('/history', historyRoutes);
  api.use('/stats', statsRoutes);
  api.use('/archives', archivesRoutes);

  // Routes pour les demandes et validation de permis
  api.use('/permit-requests', permitRequestsRoutes);
  api.use('/hunting-permits', permitRequestsRoutes);
  api.use('/permit-validation', permitValidationRoutes);

  // Routes pour les pièces jointes et documents chasseurs
  api.use('/', hunterAttachmentsRoutes);
  api.use('/', hunterDocumentsRoutes);

  // Routes pour les régions et départements
  api.use('/', regionsRoutes);

  // Routes d'administration et localités de référence
  api.use('/admin/localites', localitesRoutes);
  api.use('/admin', adminRoutes);

  // Routes pour les armes (types, marques, calibres)
  api.use('/weapons', weaponsRoutes);

  // Routes spécifiques pour les agents régionaux
  const regionalRouter = Router();
  regionalRouter.get('/my-sector-agents', isAuthenticated, isAgent, getMySectorAgents);
  api.use('/regional', regionalRouter);

  // Routes pour les statuts territoriaux
  const statusRouter = Router();
  statusRouter.get('/statuses/regions', isAuthenticated, getRegionStatuses);
  statusRouter.get('/statuses/regions-geojson', isAuthenticated, getRegionsGeoJSONFromDB);
  statusRouter.get('/statuses/departements', isAuthenticated, getDepartementStatuses);
  statusRouter.get('/statuses/communes', isAuthenticated, getCommuneStatuses);
  statusRouter.get('/statuses/arrondissements', isAuthenticated, getArrondissementStatuses);
  statusRouter.put('/regions/statuses', isAuthenticated, isAdmin, putRegionStatus);
  statusRouter.put('/statuses/regions/:idOrName', isAuthenticated, isAdmin, putRegionStatusByParam);
  statusRouter.put('/statuses/departements/:id', isAuthenticated, isAdminAgentOrSubAgent, putDepartementStatus);
  statusRouter.put('/statuses/communes/:id', isAuthenticated, isAdminAgentOrSubAgent, putCommuneStatus);
  statusRouter.put('/statuses/arrondissements/:id', isAuthenticated, isAdminAgentOrSubAgent, putArrondissementStatus);
  api.use('/', statusRouter);

  // Routes cartographiques / SIG et shapefile
  api.use('/eco-zones', ecoZonesRoutes);
  api.use('/protected-zones', protectedZonesRoutes);
  api.use('/zones', zonesRoutes);
  api.use('/amodiataires', amodiatairesRoutes);
  api.use('/shapefile', shapefileRoutes);
  api.use('/sig-workbench', sigWorkbenchRoutes);

  // Routes pour les infractions, contrevenants, PV et fichiers associés
  api.use('/infractions', infractionsRoutes);

  // Routes pour le module Reboisement (Division REBOISEMENT)
  api.use('/reboisement', reboisementRoutes);

  // Routes pour le module e-CITES Sénégal (Permis & Certificats CITES - Rés. Conf. 12.3 Rév. CoP19)
  api.use('/cites', citesRoutes);

  // Routes pour les communications SuperAdmin
  api.use('/superadmin/comms', superadminCommsRoutes);

  // Routes pour le Centre de gestion et de supervision des API (SuperAdmin uniquement)
  api.use('/superadmin/api-center', superadminApiCenterRoutes);

  // Routes pour l'Explorateur PostgreSQL (arborescence, export SQL/CSV/JSON, vidage sécurisé - SuperAdmin uniquement)
  api.use('/superadmin/database', superadminDatabaseRoutes);

  // Routes SOC : Journal d'événements sécurité, surcharge & santé système (SuperAdmin uniquement)
  api.use('/superadmin/security-events', superadminSecurityEventsRoutes);

  // Routes Diagnostics & Crashs APK (SuperAdmin uniquement)
  api.use('/superadmin/apk-diagnostics', superadminApkDiagnosticsRoutes);

  // Routes Supervision VPS, Domaine, Abonnements, Disque & Console (SuperAdmin uniquement)
  api.use('/superadmin/vps', superadminVpsRoutes);

  // Routes Sécurité Terminaux, Builds autorisés et Protection Anti-Capture (SuperAdmin uniquement)
  api.use('/superadmin/devices', superadminDevicesRoutes);

  // Routes Pilotage IA d'identification des espèces et journal des corrections (SuperAdmin uniquement)
  api.use('/superadmin/ai-species', superadminAiSpeciesRoutes);

  // Pilotage SuperAdmin des mises à jour OTA par canal (APK, Desktop, Web)
  api.use('/superadmin/ota-channels', superadminOtaChannelsRoutes);

  // Endpoint release CI/CD et SuperAdmin pour enregistrer les hashs SHA-256 (app.asar / APK)
  api.use('/admin/builds', adminBuildsRouter);

  // Routes pour le système de thèmes
  api.use('/themes', themesRoutes);

  // Fail-closed: toute route inconnue sans authentification retourne 401
  api.use(isAuthenticated);

  // 404 JSON pour toute route inconnue sous /api ou /api/v1
  api.use((_req: Request, res: Response) => {
    res.status(404).json({ message: 'Route non trouvée' });
  });

  return api;
}

export default function registerRoutes(app: Express): void {
  const apiRouter = createApiRouter();

  // Montage principal versionné (/api/v1)
  app.use('/api/v1', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-API-Version', 'v1');
    next();
  }, apiRouter);

  // Montage rétrocompatible (/api) pour Web, Android (EF Alerte / SN Chasse), iOS et passerelle partenaire /api/partner/v1/*
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const isPartnerV1 = req.path === '/partner/v1' || req.path.startsWith('/partner/v1/');
    res.setHeader('X-API-Version', isPartnerV1 ? 'v1' : 'legacy');
    next();
  }, apiRouter);

  // Montage direct /ota pour accès hors Nginx (développement ou proxy direct)
  app.use('/ota', otaPublicRoutes);

  // Enregistrer silencieusement le build courant dans le catalogue OTA au démarrage du serveur
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(() => {
      void syncCurrentBuildToOtaCatalog().catch((err) => {
        console.warn('[OTA] Synchronisation initiale du catalogue ignorée:', err?.message || err);
      });
    }, 1500);
  }

  // Routes alias pour le proxy Vite (développement uniquement)
  if (process.env.NODE_ENV === 'development') {
    app.use('/hunters', hunterRoutes);
    app.use('/permits', permitRoutes);
    app.use('/stats', statsRoutes);
    app.use('/permit-requests', permitRequestsRoutes);
    app.use('/hunting-permits', permitRequestsRoutes);
  }
}


