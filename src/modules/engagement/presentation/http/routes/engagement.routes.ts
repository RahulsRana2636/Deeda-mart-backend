import { Router, type RequestHandler } from 'express';
import type { EngagementController } from '../controllers/EngagementController.js';
import {
  optionalAuthenticate,
  validateAlertTypeParam,
  validateUuidParam,
} from '../middlewares/engagementValidation.js';

export const createEngagementRouter = (
  controller: EngagementController,
  authenticate: RequestHandler,
): Router => {
  const router = Router();

  // Wishlist routes (authenticated)
  router.get('/wishlist', authenticate, controller.getWishlist);
  router.get('/wishlist/ids', authenticate, controller.getWishlistIds);
  router.post('/wishlist', authenticate, controller.addToWishlist);
  router.post('/wishlist/toggle', authenticate, controller.toggleWishlist);
  router.patch(
    '/wishlist/:productId',
    authenticate,
    validateUuidParam('productId'),
    controller.updateWishlistPreferences,
  );
  router.delete(
    '/wishlist/:productId',
    authenticate,
    validateUuidParam('productId'),
    controller.removeFromWishlist,
  );

  // Recently Viewed routes (authenticated + public guest hydration)
  router.get('/recently-viewed', authenticate, controller.getRecentlyViewed);
  router.post('/recently-viewed', authenticate, controller.recordProductView);
  router.post('/recently-viewed/merge', authenticate, controller.mergeGuestRecentlyViewed);
  router.post('/recently-viewed/guest-hydrate', controller.hydrateGuestRecentlyViewed);
  router.delete(
    '/recently-viewed/:productId',
    authenticate,
    validateUuidParam('productId'),
    controller.removeRecentlyViewedItem,
  );
  router.delete('/recently-viewed', authenticate, controller.clearRecentlyViewed);

  // Product Availability & Price Drop Alert Subscriptions (authenticated)
  router.get('/alerts', authenticate, controller.getMyProductAlerts);
  router.get(
    '/alerts/product/:productId',
    authenticate,
    validateUuidParam('productId'),
    controller.getProductAlertStatus,
  );
  router.post('/alerts', authenticate, controller.subscribeProductAlert);
  router.delete(
    '/alerts/:productId/:alertType',
    authenticate,
    validateUuidParam('productId'),
    validateAlertTypeParam,
    controller.unsubscribeProductAlert,
  );

  // Related Products, Frequently Bought Together & Personalized Recommendations
  router.get(
    '/products/:productId/related',
    validateUuidParam('productId'),
    controller.getRelatedProducts,
  );
  router.get(
    '/products/:productId/frequently-bought-together',
    validateUuidParam('productId'),
    controller.getFrequentlyBoughtTogether,
  );
  router.get(
    '/recommendations',
    optionalAuthenticate,
    controller.getProductRecommendations,
  );

  return router;
};
