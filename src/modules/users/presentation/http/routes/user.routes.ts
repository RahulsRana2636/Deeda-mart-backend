import { Router, type RequestHandler } from 'express';
import type { UserController } from '../controllers/UserController.js';
import { validateRequest } from '../../../../../shared/http/validationMiddleware.js';
import { sensitiveActionLimiter } from '../../../../../shared/http/securityMiddleware.js';
import {
  changePasswordBodySchema,
  deactivateAccountBodySchema,
  updateProfileBodySchema,
} from '../../../../auth/presentation/http/validation/authSchemas.js';

export const createUserRouter = (
  userController: UserController,
  authenticate: RequestHandler,
): Router => {
  const router = Router();

  router.get('/me', authenticate, userController.getMe);
  router.put('/me', authenticate, validateRequest({ body: updateProfileBodySchema }), userController.updateMe);
  router.post(
    '/me/change-password',
    authenticate,
    sensitiveActionLimiter,
    validateRequest({ body: changePasswordBodySchema }),
    userController.changePassword,
  );
  router.post(
    '/me/deactivate',
    authenticate,
    sensitiveActionLimiter,
    validateRequest({ body: deactivateAccountBodySchema }),
    userController.deactivateAccount,
  );

  return router;
};
