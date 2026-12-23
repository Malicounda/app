import { Router } from 'express';
import {
  addCitesAttachment,
  bulkDeleteCitesConversations,
  bulkDeleteCitesMessages,
  cancelCitesPermit,
  createCitesAlert,
  createCitesAlertCategory,
  createCitesApplicantType,
  createCitesBorderPost,
  createCitesPermit,
  createCitesPermitType,
  createCitesProduct,
  createCitesPurposeCode,
  createCitesReferenceItem,
  createCitesSignatory,
  createCitesSpecies,
  createExternalImport,
  deleteCitesAgentRole,
  deleteCitesAlertCategory,
  deleteCitesApplicantType,
  deleteCitesAttachment,
  deleteCitesBorderPost,
  deleteCitesConversation,
  deleteCitesDraftPermit,
  deleteCitesMessage,
  deleteCitesPermitType,
  deleteCitesProduct,
  deleteCitesPurposeCode,
  deleteCitesReferenceItem,
  deleteCitesSignatory,
  deleteCitesSpecies,
  endorseCitesPermitAtBorder,
  exportCitesPermitXml,
  getCitesAnnualReport,
  getCitesAttachmentData,
  getCitesCapabilities,
  getCitesHistory,
  getCitesPermitById,
  getCitesSettings,
  getCitesStats,
  getCitesUnreadMessagesCount,
  getMyCitesApplicantProfile,
  importCitesSpeciesBulk,
  issueAndSignCitesPermit,
  listCitesAgentRoles,
  listCitesAlertCategories,
  listCitesAlerts,
  listCitesApplicantTypes,
  listCitesBorderPosts,
  listCitesMessageContacts,
  listCitesMessagesThread,
  listCitesPermits,
  listCitesPermitTypes,
  listCitesProducts,
  listCitesPurposeCodes,
  listCitesReferenceItems,
  listPendingCitesProfilePhotos,
  listCitesSignatories,
  listCitesSpecies,
  lookupCitesPermitForBorder,
  markReadyForSignature,
  recordScientificOpinion,
  rejectCitesPermit,
  requestCitesComplement,
  reviewCitesProfilePhoto,
  sendCitesMessage,
  startCitesReview,
  submitCitesPermit,
  syncCitesSpeciesFromSpeciesPlus,
  updateCitesAlertCategory,
  updateCitesAlertStatus,
  updateCitesApplicantType,
  updateCitesBorderPost,
  updateCitesPermit,
  updateCitesPermitType,
  updateCitesProduct,
  updateCitesPurposeCode,
  updateCitesReferenceItem,
  updateCitesSettings,
  updateCitesSignatory,
  updateCitesSpecies,
  updateMyCitesApplicantProfile,
  uploadMyCitesProfilePhoto,
  upsertCitesAgentRole,
} from '../controllers/cites.controller.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';

const router = Router();

// Toutes les routes opérationnelles e-CITES exigent une session authentifiée et l'habilitation domaine CITES
router.use(isAuthenticated, checkDomain('CITES'));

// Droits utilisateur, profil demandeur, postes actifs, signataires actifs & KPIs
router.get('/me/capabilities', getCitesCapabilities);
router.get('/me/applicant-profile', getMyCitesApplicantProfile);
router.put('/me/applicant-profile', updateMyCitesApplicantProfile);
router.get('/stats', getCitesStats);

// Demandes & Permis CITES (workflow complet + annulation + XML EPIX + visa frontalier Case 14)
router.get('/permits', listCitesPermits);
router.get('/permits/lookup/:code', lookupCitesPermitForBorder);
router.get('/permits/:id/xml', exportCitesPermitXml);
router.get('/permits/:id', getCitesPermitById);
router.post('/permits', createCitesPermit);
router.put('/permits/:id', updateCitesPermit);
router.delete('/permits/:id', deleteCitesDraftPermit);
router.post('/permits/:id/submit', submitCitesPermit);
router.post('/permits/:id/review', startCitesReview);
router.post('/permits/:id/request-complement', requestCitesComplement);
router.post('/permits/:id/scientific-opinion', recordScientificOpinion);
router.post('/permits/:id/ready-for-signature', markReadyForSignature);
router.post('/permits/:id/issue', issueAndSignCitesPermit);
router.post('/permits/:id/reject', rejectCitesPermit);
router.post('/permits/:id/cancel', cancelCitesPermit);
router.post('/permits/:id/endorse', endorseCitesPermitAtBorder);
router.post('/imports/external', createExternalImport);

// Pièces justificatives
router.post('/permits/:id/attachments', addCitesAttachment);
router.get('/permits/:id/attachments/:attachmentId', getCitesAttachmentData);
router.delete('/permits/:id/attachments/:attachmentId', deleteCitesAttachment);

// Référentiels CITES : Espèces, Postes frontaliers (AIBD + administrables), Signataires habilités DEFCCS
router.get('/species', listCitesSpecies);
router.post('/species', createCitesSpecies);
router.post('/species/import', importCitesSpeciesBulk);
router.post('/species/sync-speciesplus', syncCitesSpeciesFromSpeciesPlus);
router.put('/species/:id', updateCitesSpecies);
router.delete('/species/:id', deleteCitesSpecies);

// Catalogue produits normalisé (Hors CITES & Arts / Divers)
router.get('/products', listCitesProducts);
router.post('/products', createCitesProduct);
router.put('/products/:id', updateCitesProduct);
router.delete('/products/:id', deleteCitesProduct);

// Paramètres dynamiques de l'Organe de gestion (Case 6 + API Species+)
router.get('/settings', getCitesSettings);
router.put('/settings', updateCitesSettings);

// Types dynamiques de demandeurs (liste déroulante d'inscription configurable)
router.get('/applicant-types', listCitesApplicantTypes);
router.post('/applicant-types', createCitesApplicantType);
router.put('/applicant-types/:id', updateCitesApplicantType);
router.delete('/applicant-types/:id', deleteCitesApplicantType);

// Types dynamiques de demandes / permis CITES (Case 1, préfixe SN-..., plafond Case 2)
router.get('/permit-types', listCitesPermitTypes);
router.post('/permit-types', createCitesPermitType);
router.put('/permit-types/:id', updateCitesPermitType);
router.delete('/permit-types/:id', deleteCitesPermitType);

// Codes de but de transaction dynamiques (Case 5a)
router.get('/purpose-codes', listCitesPurposeCodes);
router.post('/purpose-codes', createCitesPurposeCode);
router.put('/purpose-codes/:id', updateCitesPurposeCode);
router.delete('/purpose-codes/:id', deleteCitesPurposeCode);

// Listes de référence dynamiques unifiées (Types de certificat, Provenances, Unités, Justificatifs, Pays & Indicatifs)
router.get('/reference-items', listCitesReferenceItems);
router.post('/reference-items', createCitesReferenceItem);
router.put('/reference-items/:id', updateCitesReferenceItem);
router.delete('/reference-items/:id', deleteCitesReferenceItem);

// Photos de profil e-CITES (avec validation admin)
router.post('/me/profile-photo', uploadMyCitesProfilePhoto);
router.get('/profile-photos/pending', listPendingCitesProfilePhotos);
router.post('/profile-photos/:userId/review', reviewCitesProfilePhoto);

// Rubriques dynamiques & Alertes fraude / documents falsifiés CITES
router.get('/alert-categories', listCitesAlertCategories);
router.post('/alert-categories', createCitesAlertCategory);
router.put('/alert-categories/:id', updateCitesAlertCategory);
router.delete('/alert-categories/:id', deleteCitesAlertCategory);

router.get('/alerts', listCitesAlerts);
router.post('/alerts', createCitesAlert);
router.patch('/alerts/:id/status', updateCitesAlertStatus);

// Messagerie SMS e-CITES (réutilise la table PostgreSQL existante `messages`)
router.get('/messages/unread-count', getCitesUnreadMessagesCount);
router.get('/messages/contacts', listCitesMessageContacts);
router.get('/messages/thread/:userId', listCitesMessagesThread);
router.delete('/messages/thread/:userId', deleteCitesConversation);
router.post('/messages/threads/bulk-delete', bulkDeleteCitesConversations);
router.post('/messages/bulk-delete', bulkDeleteCitesMessages);
router.post('/messages', sendCitesMessage);
router.delete('/messages/:id', deleteCitesMessage);

// Historique complet des actions CITES (scopé par compte demandeur ou global DEFCCS)
router.get('/history', getCitesHistory);

router.get('/border-posts', listCitesBorderPosts);
router.post('/border-posts', createCitesBorderPost);
router.put('/border-posts/:id', updateCitesBorderPost);
router.delete('/border-posts/:id', deleteCitesBorderPost);

router.get('/signatories', listCitesSignatories);
router.post('/signatories', createCitesSignatory);
router.put('/signatories/:id', updateCitesSignatory);
router.delete('/signatories/:id', deleteCitesSignatory);

// Équipe & Fonctions internes CITES des agents affectés (Séparation des tâches auditable)
router.get('/agent-roles', listCitesAgentRoles);
router.put('/agent-roles/:userId', upsertCitesAgentRole);
router.delete('/agent-roles/:userId', deleteCitesAgentRole);

// Rapport annuel CITES (JSON & CSV officiel Secrétariat CITES)
router.get('/reports/annual', getCitesAnnualReport);

export default router;
