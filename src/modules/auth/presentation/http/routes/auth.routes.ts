import { Router } from 'express';
import { AuthController } from '../controllers/AuthController.js';
import { verifyToken } from '../middleware/authMiddleware.js';

export const createAuthRouter = (authController: AuthController): Router => {
  const router = Router();

  router.post('/register', authController.register);
  router.post('/login', authController.login);
  router.post('/logout', authController.logout);
  router.get('/me', verifyToken, authController.getMe);
  router.get('/socket-token', verifyToken, authController.getSocketToken);

  return router;
};
