import { Router } from 'express';
import { bulkDeleteActiveSessions, checkEmail, checkUsername, confirmEmailChange, deleteActiveSession, forgotPassword, getActiveSessions, getMe, getSessionClientConfig, heartbeat, login, logout, register, requestEmailChange, resetPassword, verifyPassword, verifyResetOtp } from '../controllers/auth.controller.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = Router();

// Routes d'authentification
router.post('/login', login);
router.post('/register', register);
router.post('/forgot-password', forgotPassword);
router.post('/verify-reset-otp', verifyResetOtp);
router.post('/reset-password', resetPassword);
router.post('/logout', logout);
router.get('/heartbeat', isAuthenticated, heartbeat);
router.get('/session-config', isAuthenticated, getSessionClientConfig);
router.get('/me', isAuthenticated, getMe);
// Public checks for availability
router.get('/check-username', checkUsername);
router.get('/check-email', checkEmail);

// Route nécessitant d'être connecté
router.post('/verify-password', isAuthenticated, verifyPassword);
router.post('/request-email-change', isAuthenticated, requestEmailChange);
router.post('/confirm-email-change', isAuthenticated, confirmEmailChange);

// Historique des sessions (Audit APK)
router.get('/active-sessions', isAuthenticated, getActiveSessions);
router.post('/active-sessions/bulk-delete', isAuthenticated, bulkDeleteActiveSessions);
router.delete('/active-sessions/:id', isAuthenticated, deleteActiveSession);

export default router;
