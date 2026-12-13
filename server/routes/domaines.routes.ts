import { Router } from 'express';
import {
  createDomaine,
  deleteDomaine,
  deleteExportActionRule,
  getMyActionPolicies,
  getResetDataTypes,
  listActionPolicyUsers,
  listActiveDomainesPublic,
  listDomaines,
  listExportActionRules,
  resetDomaineStats,
  setDomaineActive,
  setDomainePasswordReset,
  setDomaineSelfRegistration,
  setDomaineVisible,
  updateDomaine,
  updateExportActionRule,
  upsertExportActionRule,
} from '../controllers/domaines.controller.js';
import { isAuthenticated, isSuperAdmin } from './middlewares/auth.middleware.js';

const router = Router();

router.get('/public/active', listActiveDomainesPublic);

router.use(isAuthenticated);
router.get('/action-policies/me', getMyActionPolicies);

router.use(isSuperAdmin);

router.get('/action-policies', listExportActionRules);
router.get('/action-policies/users', listActionPolicyUsers);
router.post('/action-policies', upsertExportActionRule);
router.patch('/action-policies/:ruleId', updateExportActionRule);
router.delete('/action-policies/:ruleId', deleteExportActionRule);

router.get('/', listDomaines);
router.get('/reset-data-types', getResetDataTypes);
router.post('/', createDomaine);
router.post('/reset-stats', resetDomaineStats);
router.put('/:id', updateDomaine);
router.patch('/:id/active/:active', setDomaineActive);
router.patch('/:id/visible/:visible', setDomaineVisible);
router.patch('/:id/registration/:enabled', setDomaineSelfRegistration);
router.patch('/:id/password-reset/:enabled', setDomainePasswordReset);
router.delete('/:id/hard', deleteDomaine);

export default router;
