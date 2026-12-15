import { Router, type RequestHandler } from 'express';
import type { ReturnController } from '../controllers/ReturnController.js';
import {
  validateCreateReturn,
  validateProcessReturnStep,
  validateReturnId,
  validateReviewReturn,
} from '../middlewares/returnValidation.js';

export const createReturnRouter = (
  returnController: ReturnController,
  authenticate: RequestHandler,
  allowRoles?: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const sellerAuth = allowRoles
    ? [authenticate, allowRoles('shopkeeper', 'admin')]
    : [authenticate];
  const adminAuth = allowRoles
    ? [authenticate, allowRoles('admin')]
    : [authenticate];

  router.get('/my', authenticate, returnController.getMyReturns);
  router.get('/seller', ...sellerAuth, returnController.getSellerReturns);
  router.get('/admin', ...adminAuth, returnController.getAdminReturns);

  router.post('/', authenticate, validateCreateReturn, returnController.createReturn);

  router.get('/:returnId', authenticate, validateReturnId, returnController.getReturnById);
  router.patch(
    '/:returnId/review',
    ...sellerAuth,
    validateReturnId,
    validateReviewReturn,
    returnController.reviewReturn,
  );
  router.post(
    '/:returnId/process',
    authenticate,
    validateReturnId,
    validateProcessReturnStep,
    returnController.processStep,
  );

  return router;
};
