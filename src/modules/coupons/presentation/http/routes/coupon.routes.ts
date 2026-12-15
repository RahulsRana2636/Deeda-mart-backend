import { Router, type RequestHandler } from 'express';
import type { CouponController } from '../controllers/CouponController.js';
import {
  validateCouponCodeBody,
  validateCouponIdParam,
  validateCreateCouponBody,
} from '../middlewares/couponValidation.js';

export const createCouponRouter = (
  controller: CouponController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  // Customer endpoints
  router.get('/my-coupons', authenticate, controller.getMyCoupons);
  router.get('/eligible', authenticate, controller.getEligibleCoupons);
  router.post(
    '/validate',
    authenticate,
    validateCouponCodeBody,
    controller.validateCoupon,
  );

  // Admin & Shopkeeper management endpoints
  const canManage = allowRoles('admin', 'shopkeeper');
  router.get('/manage', authenticate, canManage, controller.listCoupons);
  router.get(
    '/manage/:couponId',
    authenticate,
    canManage,
    validateCouponIdParam,
    controller.getCouponById,
  );
  router.post(
    '/manage',
    authenticate,
    canManage,
    validateCreateCouponBody,
    controller.createCoupon,
  );
  router.patch(
    '/manage/:couponId',
    authenticate,
    canManage,
    validateCouponIdParam,
    controller.updateCoupon,
  );
  router.patch(
    '/manage/:couponId/status',
    authenticate,
    canManage,
    validateCouponIdParam,
    controller.toggleCouponStatus,
  );
  router.delete(
    '/manage/:couponId',
    authenticate,
    canManage,
    validateCouponIdParam,
    controller.deleteCoupon,
  );

  return router;
};
