import { Router } from 'express';
import { AdminController } from '../controllers/AdminController.js';
import { verifyToken, isAdmin } from '../../../../auth/presentation/http/middleware/authMiddleware.js';

export const createAdminRouter = (adminController: AdminController): Router => {
  const router = Router();

  // Legacy/compatible endpoints
  router.get('/stats', verifyToken, isAdmin, adminController.getDashboardStats);
  router.get('/user/getallusers', verifyToken, isAdmin, adminController.getAllUsers);
  router.get('/product/getallproducts', verifyToken, isAdmin, adminController.getAllProductsForAdmin);
  router.get('/shop/getallshops', verifyToken, isAdmin, adminController.getAllShops);

  // Phase 13 Analytics
  router.get('/analytics', verifyToken, isAdmin, adminController.getAnalytics);

  // Phase 13 User Management
  router.get('/users', verifyToken, isAdmin, adminController.listUsers);
  router.post('/users', verifyToken, isAdmin, adminController.createUser);
  router.get('/users/:userId', verifyToken, isAdmin, adminController.getUserDetail);
  router.put('/users/:userId', verifyToken, isAdmin, adminController.updateUser);
  router.patch('/users/:userId/status', verifyToken, isAdmin, adminController.updateUserStatus);
  router.patch('/users/:userId/role', verifyToken, isAdmin, adminController.updateUserRole);
  router.delete('/users/:userId', verifyToken, isAdmin, adminController.deleteUser);

  // Phase 13 Shopkeeper Management
  router.get('/shopkeepers', verifyToken, isAdmin, adminController.listShopkeepers);
  router.get('/shopkeepers/:userId', verifyToken, isAdmin, adminController.getShopkeeperDetail);

  // Phase 13 Shop Verification
  router.get('/shops/verification-queue', verifyToken, isAdmin, adminController.listShopVerificationQueue);
  router.post('/shops/:shopId/verify', verifyToken, isAdmin, adminController.verifyShop);
  router.get('/shops/:shopId/verification-logs', verifyToken, isAdmin, adminController.getShopVerificationLogs);

  // Phase 13 Product Moderation
  router.get('/products/moderation', verifyToken, isAdmin, adminController.listProductsForModeration);
  router.post('/products/bulk-moderate', verifyToken, isAdmin, adminController.bulkModerateProducts);
  router.post('/products/:productId/moderate', verifyToken, isAdmin, adminController.moderateProduct);
  router.get('/products/:productId/moderation-logs', verifyToken, isAdmin, adminController.getProductModerationLogs);

  // Phase 13 Parent Order Management
  router.get('/orders', verifyToken, isAdmin, adminController.listParentOrders);
  router.get('/orders/:orderId', verifyToken, isAdmin, adminController.getOrderDetail);
  router.post('/orders/:orderId/override', verifyToken, isAdmin, adminController.overrideOrderStatus);

  // Phase 13 Payment Monitoring
  router.get('/payments', verifyToken, isAdmin, adminController.listPayments);
  router.get('/payments/metrics', verifyToken, isAdmin, adminController.getPaymentMetrics);
  router.get('/payments/webhooks', verifyToken, isAdmin, adminController.listPaymentWebhooks);
  router.post('/payments/webhooks/:eventId/retry', verifyToken, isAdmin, adminController.retryPaymentWebhook);
  router.get('/payments/:paymentId', verifyToken, isAdmin, adminController.getPaymentDetail);

  // Phase 13 Platform Settings
  router.get('/platform-settings', verifyToken, isAdmin, adminController.getPlatformSettings);
  router.put('/platform-settings', verifyToken, isAdmin, adminController.updatePlatformSettings);
  router.get('/platform-settings/audit-logs', verifyToken, isAdmin, adminController.listPlatformSettingsAuditLogs);

  // Phase 13 Notification Outbox Monitor
  router.get('/notifications/outbox', verifyToken, isAdmin, adminController.listNotificationOutbox);
  router.post('/notifications/outbox/:jobId/retry', verifyToken, isAdmin, adminController.retryNotificationOutboxJob);

  // Phase 13 Centralized Audit Logs
  router.get('/audit-logs', verifyToken, isAdmin, adminController.listAuditLogs);

  return router;
};
