import { Router, type RequestHandler } from 'express';
import type { UserController } from '../controllers/UserController.js';

export const createUserRouter = (
  userController: UserController,
  authenticate: RequestHandler,
): Router => {
  const router = Router();

  router.get('/me', authenticate, userController.getMe);
  router.put('/me', authenticate, userController.updateMe);

  return router;
};
