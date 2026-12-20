import { Router } from 'express';
import { AuthController } from '../controllers/AuthController.js';
import { verifyToken } from '../middleware/authMiddleware.js';
import { authStrictLimiter } from '../../../../../shared/http/securityMiddleware.js';
import { validateRequest } from '../../../../../shared/http/validationMiddleware.js';
import {
  forgotPasswordBodySchema,
  loginBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  verifyEmailConfirmBodySchema,
} from '../validation/authSchemas.js';

export const createAuthRouter = (authController: AuthController): Router => {
  const router = Router();

  router.get('/csrf-token', authController.getCsrfToken);
  router.post('/register', authStrictLimiter, validateRequest({ body: registerBodySchema }), authController.register);
  router.post('/login', authStrictLimiter, validateRequest({ body: loginBodySchema }), authController.login);
  router.post('/refresh', authController.refresh);
  router.post('/logout', authController.logout);

  router.post('/verify-email/request', authStrictLimiter, verifyToken, authController.requestEmailVerification);
  router.post('/verify-email/confirm', authStrictLimiter, validateRequest({ body: verifyEmailConfirmBodySchema }), authController.confirmEmailVerification);

  router.post('/forgot-password', authStrictLimiter, validateRequest({ body: forgotPasswordBodySchema }), authController.forgotPassword);
  router.post('/reset-password', authStrictLimiter, validateRequest({ body: resetPasswordBodySchema }), authController.resetPassword);

  router.get('/google', authController.googleAuthStart);
  router.get('/google/callback', authController.googleAuthCallback);

  router.get('/me', verifyToken, authController.getMe);
  router.get('/socket-token', verifyToken, authController.getSocketToken);

  router.get('/sessions', verifyToken, authController.listSessions);
  router.delete('/sessions/:sessionId', verifyToken, authController.revokeSession);
  router.post('/sessions/revoke-others', verifyToken, authController.revokeOtherSessions);
  router.get('/login-history', verifyToken, authController.getLoginHistory);

  return router;
};
