import { Router } from 'express';
import { Container } from './container.js';
import { createAuthRouter } from '../modules/auth/presentation/http/routes/auth.routes.js';
import { createUserRouter } from '../modules/users/index.js';
import { createProductRouter } from '../modules/products/presentation/http/routes/product.routes.js';
import { createShopRouter } from '../modules/shops/presentation/http/routes/shop.routes.js';
import { createWholesaleRouter } from '../modules/wholesalers/presentation/http/routes/wholesale.routes.js';
import { createAdminRouter } from '../modules/admin/presentation/http/routes/admin.routes.js';
import { createCartRouter } from '../modules/cart/presentation/http/routes/cart.routes.js';
import { createAddressRouter } from '../modules/addresses/presentation/http/routes/address.routes.js';
import { createCheckoutRouter } from '../modules/checkout/index.js';
import { createOrderRouter } from '../modules/orders/index.js';
import { createPaymentRouter } from '../modules/payments/index.js';
import { createInventoryRouter } from '../modules/inventory/index.js';
import { createShipmentRouter } from '../modules/shipments/index.js';
import { createReturnRouter } from '../modules/returns/index.js';
import { createDisputeRouter } from '../modules/disputes/index.js';
import {
  createNotificationRouter,
  createUserNotificationRouter,
} from '../modules/notifications/index.js';
import { createDocumentRouter } from '../modules/documents/index.js';
import { createReviewRouter } from '../modules/reviews/index.js';
import { createEngagementRouter } from '../modules/engagement/index.js';
import { createSearchRouter } from '../modules/search/index.js';
import { createCouponRouter } from '../modules/coupons/index.js';
import { createPromotionRouter } from '../modules/promotions/index.js';
import { createLoyaltyRouter } from '../modules/loyalty/index.js';
import { createFinanceRouter } from '../modules/finance/index.js';
import {
  createPublicCatalogRouter,
  createAdminCatalogRouter,
} from '../modules/catalog/index.js';
import { createMediaRouter } from '../modules/media/index.js';
import { createCmsRouter } from '../modules/cms/index.js';
import { createSupportRouter } from '../modules/support/index.js';
import { isAdmin } from '../modules/auth/presentation/http/middleware/authMiddleware.js';

export const createRoutes = (container: Container): Router => {
  const router = Router();

  router.use('/auth', createAuthRouter(container.authController));
  router.use('/users', createUserRouter(container.userController, container.authenticate));
  router.use('/products', createProductRouter(container.productController));
  router.use('/shops', createShopRouter(container.shopController));
  router.use('/wholesale', createWholesaleRouter(container.wholesalerController));
  router.use('/catalog', createPublicCatalogRouter(container.catalogController));
  router.get('/categories', container.catalogController.listPublicCategories);
  router.get('/brands', container.catalogController.listPublicBrands);
  router.get('/platform-config', container.adminController.getPublicPlatformConfig);
  router.use(
    '/admin',
    createAdminCatalogRouter(
      container.catalogController,
      container.authenticate,
      isAdmin as unknown as import('express').RequestHandler,
    ),
  );
  router.use('/admin', createAdminRouter(container.adminController));
  router.use('/admin/notifications', createNotificationRouter(container.notificationController));
  router.use('/notifications', createUserNotificationRouter(container.notificationController, container.authenticate));
  router.use('/cart', createCartRouter(container.cartRepository, container.authenticate, container.cartProductStockPort));
  router.use('/addresses', createAddressRouter(container.addressController));
  router.use('/checkout', createCheckoutRouter(container.checkoutController));
  router.use('/orders', createOrderRouter(container.orderController, container.authenticate, container.allowRoles));
  router.use('/payments', createPaymentRouter(container.paymentController, container.authenticate, container.allowRoles));
  router.use('/inventory', createInventoryRouter(container.inventoryController, container.authenticate, container.allowRoles));
  router.use('/shipments', createShipmentRouter(container.shipmentController, container.authenticate, container.allowRoles));
  router.use('/returns', createReturnRouter(container.returnController, container.authenticate, container.allowRoles));
  router.use('/disputes', createDisputeRouter(container.disputeController, container.authenticate, container.allowRoles));
  router.use('/documents', createDocumentRouter(container.documentController, container.authenticate, container.allowRoles));
  router.use('/reviews', createReviewRouter(container.reviewController, container.authenticate, container.allowRoles));
  router.use('/engagement', createEngagementRouter(container.engagementController, container.authenticate));
  router.use('/search', createSearchRouter(container.searchController, container.authenticate, container.allowRoles));
  router.use('/coupons', createCouponRouter(container.couponController, container.authenticate, container.allowRoles));
  router.use('/promotions', createPromotionRouter(container.promotionController, container.authenticate, container.allowRoles));
  router.use('/loyalty', createLoyaltyRouter(container.loyaltyController, container.authenticate, container.allowRoles));
  router.use('/finance', createFinanceRouter(container.financeController, container.authenticate, container.allowRoles));
  router.use(
    '/media',
    createMediaRouter(
      container.mediaController,
      container.authenticate,
      isAdmin as unknown as import('express').RequestHandler,
    ),
  );
  router.use(
    '/cms',
    createCmsRouter(
      container.cmsController,
      container.authenticate,
      isAdmin as unknown as import('express').RequestHandler,
    ),
  );
  router.use(
    '/support',
    createSupportRouter(
      container.supportController,
      container.authenticate,
      isAdmin as unknown as import('express').RequestHandler,
    ),
  );

  return router;
};
