import { Router, type RequestHandler } from 'express';
import type { LoyaltyController } from '../controllers/LoyaltyController.js';

export const createLoyaltyRouter = (
  controller: LoyaltyController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  // Public referral code validation (e.g. during signup)
  router.get('/validate-referral/:code', controller.validateReferralCode);

  // Customer endpoints
  router.get('/me', authenticate, controller.getMyOverview);
  router.post('/referrals/apply', authenticate, controller.applyReferralCode);

  // Admin management endpoints
  const isAdmin = allowRoles('admin');
  router.get('/admin/overview', authenticate, isAdmin, controller.getAdminOverview);
  router.get('/admin/settings', authenticate, isAdmin, controller.getAdminSettings);
  router.patch('/admin/settings', authenticate, isAdmin, controller.updateAdminSettings);
  router.post('/admin/adjust', authenticate, isAdmin, controller.adjustPoints);

  return router;
};
