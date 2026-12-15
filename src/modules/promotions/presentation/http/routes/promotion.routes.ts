import { Router, type RequestHandler } from 'express';
import type { PromotionController } from '../controllers/PromotionController.js';
import {
  validateCreatePromotionBody,
  validateProductIdParam,
  validatePromotionIdParam,
  validateShopIdParam,
} from '../middlewares/promotionValidation.js';

export const createPromotionRouter = (
  controller: PromotionController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  // Public storefront promotion discovery endpoints
  router.get('/deals', controller.getActiveDeals);
  router.get('/campaigns/active', controller.getActiveCampaigns);
  router.get('/product/:productId', validateProductIdParam, controller.getProductOffers);
  router.get('/shop/:shopId', validateShopIdParam, controller.getShopActivePromotions);

  // Admin & Shopkeeper management endpoints
  const canManage = allowRoles('admin', 'shopkeeper');
  router.get('/manage', authenticate, canManage, controller.listPromotions);
  router.get(
    '/manage/:promotionId',
    authenticate,
    canManage,
    validatePromotionIdParam,
    controller.getPromotionById,
  );
  router.post(
    '/manage',
    authenticate,
    canManage,
    validateCreatePromotionBody,
    controller.createPromotion,
  );
  router.patch(
    '/manage/:promotionId',
    authenticate,
    canManage,
    validatePromotionIdParam,
    controller.updatePromotion,
  );
  router.patch(
    '/manage/:promotionId/status',
    authenticate,
    canManage,
    validatePromotionIdParam,
    controller.togglePromotionStatus,
  );
  router.delete(
    '/manage/:promotionId',
    authenticate,
    canManage,
    validatePromotionIdParam,
    controller.deletePromotion,
  );

  return router;
};
