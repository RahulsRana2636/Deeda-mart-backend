import { Router, type RequestHandler } from 'express';
import type { OrderController } from '../controllers/OrderController.js';
import {
  validateCreateOrder,
  validateOrderId,
  validateSellerOrderId,
  validateGetOrdersQuery,
  validateGetOrderStatusQuery,
  validateGetOrderInvoiceQuery,
  validateCancelOrder,
  validateUpdateOrderStatus,
} from '../middlewares/orderValidation.js';

export const createOrderRouter = (
  orderController: OrderController,
  authenticate: RequestHandler,
  allowRoles?: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  const sellerAuth = allowRoles
    ? [authenticate, allowRoles('shopkeeper', 'admin')]
    : [authenticate];

  // 1. Specific Endpoints (MUST be registered before /:orderId)
  router.get(
    '/my-orders',
    authenticate,
    validateGetOrdersQuery,
    orderController.getMyOrders.bind(orderController),
  );

  router.get(
    '/seller',
    ...sellerAuth,
    validateGetOrdersQuery,
    orderController.getSellerOrders.bind(orderController),
  );

  router.patch(
    '/seller/:sellerOrderId/status',
    ...sellerAuth,
    validateSellerOrderId,
    validateUpdateOrderStatus,
    orderController.updateSellerOrderStatus.bind(orderController),
  );

  // 2. Order Creation
  router.post(
    '/',
    authenticate,
    validateCreateOrder,
    orderController.createOrder.bind(orderController),
  );

  // 3. Parameterized Order Endpoints
  router.get(
    '/:orderId',
    authenticate,
    validateOrderId,
    orderController.getOrderById.bind(orderController),
  );

  router.get(
    '/:orderId/status',
    authenticate,
    validateOrderId,
    validateGetOrderStatusQuery,
    orderController.getOrderStatus.bind(orderController),
  );

  router.get(
    '/:orderId/invoice',
    authenticate,
    validateOrderId,
    validateGetOrderInvoiceQuery,
    orderController.getOrderInvoice.bind(orderController),
  );

  router.post(
    '/:orderId/reorder',
    authenticate,
    validateOrderId,
    orderController.reorderOrder.bind(orderController),
  );

  router.patch(
    '/:orderId/cancel',
    authenticate,
    validateOrderId,
    validateCancelOrder,
    orderController.cancelOrder.bind(orderController),
  );

  if (orderController.cancelSellerOrder) {
    router.patch(
      '/:orderId/seller-orders/:sellerOrderId/cancel',
      authenticate,
      validateOrderId,
      validateSellerOrderId,
      validateCancelOrder,
      orderController.cancelSellerOrder.bind(orderController),
    );
  }

  return router;
};
