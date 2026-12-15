import { Router, type RequestHandler } from 'express';
import type { DisputeController } from '../controllers/DisputeController.js';
import {
  validateCreateDispute,
  validateDisputeId,
  validateDisputeMessage,
  validateResolveDispute,
} from '../middlewares/disputeValidation.js';

export const createDisputeRouter = (
  disputeController: DisputeController,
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

  router.get('/my', authenticate, disputeController.getMyDisputes);
  router.get('/seller', ...sellerAuth, disputeController.getSellerDisputes);
  router.get('/admin', ...adminAuth, disputeController.getAdminDisputes);

  router.post('/', authenticate, validateCreateDispute, disputeController.createDispute);
  router.get('/:disputeId', authenticate, validateDisputeId, disputeController.getDisputeById);
  router.post(
    '/:disputeId/messages',
    authenticate,
    validateDisputeId,
    validateDisputeMessage,
    disputeController.addMessage,
  );
  router.post(
    '/:disputeId/resolve',
    ...adminAuth,
    validateDisputeId,
    validateResolveDispute,
    disputeController.resolveDispute,
  );

  return router;
};
