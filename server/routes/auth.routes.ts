import { Router } from 'express';
import {
  bulkDeleteActiveSessions,
  checkEmail,
  checkUsername,
  confirmEmailChange,
  deleteActiveSession,
  disableSuperAdminTwoFactorController,
  enableSuperAdminTwoFactorController,
  exportMyPersonalData,
  forgotPassword,
  getActiveSessions,
  getMe,
  getSessionClientConfig,
  getSuperAdminTwoFactorStatusController,
  heartbeat,
  login,
  logout,
  publicAccountDeletionController,
  regenerateSuperAdminBackupCodesController,
  register,
  requestEmailChange,
  requestMyAccountDeletionController,
  requestReactivationController,
  resendLoginTwoFactorOtp,
  resetPassword,
  setupSuperAdminTwoFactorController,
  verifyLoginTwoFactor,
  verifyPassword,
  verifyResetOtp,
} from '../controllers/auth.controller.js';
import { isAdmin, isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();

// Routes d'authentification
router.post('/login', login);
router.post('/login/verify-2fa', verifyLoginTwoFactor);
router.post('/login/resend-2fa-otp', resendLoginTwoFactorOtp);
router.post('/register', register);
router.post('/forgot-password', forgotPassword);
router.post('/verify-reset-otp', verifyResetOtp);
router.post('/reset-password', resetPassword);
router.post('/logout', logout);
router.get('/heartbeat', isAuthenticated, heartbeat);
router.get('/session-config', isAuthenticated, getSessionClientConfig);
router.get('/me', isAuthenticated, getMe);
router.get('/me/export', isAuthenticated, exportMyPersonalData);
router.post('/me/request-deletion', isAuthenticated, requestMyAccountDeletionController);
// Public account deletion (Google Play URL) & reactivation request for deactivated accounts
router.post('/public-account-deletion', publicAccountDeletionController);
router.post('/request-reactivation', requestReactivationController);
// Public checks for availability
router.get('/check-username', checkUsername);
router.get('/check-email', checkEmail);

// Route nécessitant d'être connecté
router.post('/verify-password', isAuthenticated, verifyPassword);
router.post('/request-email-change', isAuthenticated, requestEmailChange);
router.post('/confirm-email-change', isAuthenticated, confirmEmailChange);

// Gestion 2FA réservée au SuperAdmin
router.get('/superadmin/2fa/status', isAuthenticated, getSuperAdminTwoFactorStatusController);
router.post('/superadmin/2fa/setup', isAuthenticated, setupSuperAdminTwoFactorController);
router.post('/superadmin/2fa/enable', isAuthenticated, enableSuperAdminTwoFactorController);
router.post('/superadmin/2fa/disable', isAuthenticated, disableSuperAdminTwoFactorController);
router.post('/superadmin/2fa/regenerate-backup-codes', isAuthenticated, regenerateSuperAdminBackupCodesController);

// Historique des sessions (Audit APK - réservé Admin / SuperAdmin)
router.get('/active-sessions', isAuthenticated, isAdmin, getActiveSessions);
router.post('/active-sessions/bulk-delete', isAuthenticated, isAdmin, bulkDeleteActiveSessions);
router.delete('/active-sessions/:id', isAuthenticated, isAdmin, deleteActiveSession);

export default router;
