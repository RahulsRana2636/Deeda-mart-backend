import { Router, type RequestHandler } from 'express';
import type { ShipmentController } from '../controllers/ShipmentController.js';
import {
  optionalAuthenticate,
  validateAssignCourier,
  validateConfirmDelivery,
  validateCreateShipment,
  validateLabelQuery,
  validateOrderIdParam,
  validateRecordFailedDelivery,
  validateSellerOrderIdParam,
  validateShipmentId,
  validateUpdateShipmentStatus,
} from '../middlewares/shipmentValidation.js';

export const createShipmentRouter = (
  shipmentController: ShipmentController,
  authenticate: RequestHandler,
  allowRoles?: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const sellerAuth = allowRoles
    ? [authenticate, allowRoles('shopkeeper', 'admin')]
    : [authenticate];

  // Public & semi-public routes
  router.get('/track/:trackingNumber', optionalAuthenticate, shipmentController.trackByNumber);
  router.post('/webhooks/:provider', shipmentController.handleWebhook);

  // Authenticated routes
  router.get('/couriers', authenticate, shipmentController.getCouriers);
  router.get('/order/:orderId', authenticate, validateOrderIdParam, shipmentController.getByOrderId);

  // Seller / Admin fulfillment routes
  router.get('/seller', ...sellerAuth, shipmentController.getSellerShipments);
  router.get('/rates/:sellerOrderId', ...sellerAuth, validateSellerOrderIdParam, shipmentController.getRates);
  router.post('/', ...sellerAuth, validateCreateShipment, shipmentController.createShipment);

  router.patch('/:shipmentId/courier', ...sellerAuth, validateShipmentId, validateAssignCourier, shipmentController.assignCourier);
  router.post('/:shipmentId/pickup', ...sellerAuth, validateShipmentId, shipmentController.schedulePickup);
  router.get('/:shipmentId/label', ...sellerAuth, validateShipmentId, validateLabelQuery, shipmentController.getLabel);
  router.patch('/:shipmentId/status', ...sellerAuth, validateShipmentId, validateUpdateShipmentStatus, shipmentController.updateStatus);
  router.post('/:shipmentId/failed-delivery', ...sellerAuth, validateShipmentId, validateRecordFailedDelivery, shipmentController.recordFailedDelivery);
  router.post('/:shipmentId/deliver', ...sellerAuth, validateShipmentId, validateConfirmDelivery, shipmentController.confirmDelivery);
  router.patch('/:shipmentId/cancel', ...sellerAuth, validateShipmentId, shipmentController.cancelShipment);

  return router;
};
