import { Router, type RequestHandler } from 'express';
import type { InventoryController } from '../controllers/InventoryController.js';
import {
  validateAdjustStock,
  validateBulkAdjustStock,
  validateReconcileRequest,
} from '../middlewares/inventoryValidation.js';

export const createInventoryRouter = (
  inventoryController: InventoryController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const merchantAuth = [authenticate, allowRoles('admin', 'shopkeeper')];
  const adminOnlyAuth = [authenticate, allowRoles('admin')];

  router.get('/overview', ...merchantAuth, inventoryController.getOverview.bind(inventoryController));
  router.get('/movements', ...merchantAuth, inventoryController.getMovements.bind(inventoryController));
  router.get('/adjustments', ...merchantAuth, inventoryController.getAdjustments.bind(inventoryController));
  router.get('/reservations', ...merchantAuth, inventoryController.getReservations.bind(inventoryController));

  router.post('/adjust', ...merchantAuth, validateAdjustStock, inventoryController.adjustStock.bind(inventoryController));
  router.post('/bulk-adjust', ...merchantAuth, validateBulkAdjustStock, inventoryController.bulkAdjustStock.bind(inventoryController));

  router.post('/reconcile', ...adminOnlyAuth, validateReconcileRequest, inventoryController.reconcile.bind(inventoryController));
  router.post('/expire-reservations', ...adminOnlyAuth, inventoryController.expireReservations.bind(inventoryController));

  return router;
};
