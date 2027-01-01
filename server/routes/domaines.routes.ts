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
  setAllDomainesChannels,
  setDomaineActive,
  setDomaineChannels,
  setDomainePasswordReset,
  setDomainePasswordResetChannels,
  setDomaineSelfRegistration,
  setDomaineSelfRegistrationChannels,
  setDomaineVisible,
  updateDomaine,
  updateExportActionRule,
  upsertExportActionRule,
} from '../controllers/domaines.controller.js';
import {
  getMyNavMenuPolicy,
  listNavMenuRules,
  listUsersActivitySummary,
  resetUserNavMenuRules,
  upsertNavMenuRule,
} from '../controllers/navMenuRules.controller.js';
import { isAuthenticated, isSuperAdmin } from './middlewares/auth.middleware.js';

const router = Router();

router.get('/public/active', listActiveDomainesPublic);

router.use(isAuthenticated);
router.get('/action-policies/me', getMyActionPolicies);
router.get('/nav-menu/me', getMyNavMenuPolicy);

router.use(isSuperAdmin);

router.get('/nav-menu/rules', listNavMenuRules);
router.put('/nav-menu/rules', upsertNavMenuRule);
router.delete('/nav-menu/rules/user/:userId', resetUserNavMenuRules);
router.get('/nav-menu/users-activity', listUsersActivitySummary);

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
router.patch('/channels/all', setAllDomainesChannels);
router.patch('/:id/channels', setDomaineChannels);
router.patch('/:id/active/:active', setDomaineActive);
router.patch('/:id/visible/:visible', setDomaineVisible);
router.patch('/:id/registration/:enabled', setDomaineSelfRegistration);
router.patch('/:id/registration-channels', setDomaineSelfRegistrationChannels);
router.patch('/:id/password-reset/:enabled', setDomainePasswordReset);
router.patch('/:id/password-reset-channels', setDomainePasswordResetChannels);
router.delete('/:id/hard', deleteDomaine);

export default router;
