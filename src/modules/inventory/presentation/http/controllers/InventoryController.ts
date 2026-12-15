import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type {
  AdjustStockInputDTO,
  BulkAdjustStockInputDTO,
  InventoryMovementsQueryDTO,
  InventoryOverviewQueryDTO,
  InventoryReservationsQueryDTO,
  ReconcileInventoryInputDTO,
} from '../../../application/dto/InventoryDTO.js';

export interface InventoryControllerDependencies {
  getInventoryOverview: (query: InventoryOverviewQueryDTO) => Promise<any>;
  getInventoryMovements: (query: InventoryMovementsQueryDTO) => Promise<any>;
  getActiveReservations: (query: InventoryReservationsQueryDTO) => Promise<any>;
  adjustProductStock: (input: AdjustStockInputDTO) => Promise<any>;
  bulkUpdateStock: (input: BulkAdjustStockInputDTO) => Promise<any>;
  runInventoryReconciliation: (input: ReconcileInventoryInputDTO & { actorRole: string }) => Promise<any>;
  expireReservations: (input: { actorId: string; actorRole: string; batchLimit?: number }) => Promise<any>;
}

export interface InventoryController {
  getOverview: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getMovements: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getAdjustments: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getReservations: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  adjustStock: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  bulkAdjustStock: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  reconcile: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  expireReservations: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

export const createInventoryController = (
  deps: InventoryControllerDependencies,
): InventoryController => ({
  getOverview: async (req, res, next) => {
    try {
      const result = await deps.getInventoryOverview({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: typeof req.query.shopId === 'string' && req.query.shopId ? req.query.shopId : undefined,
        status: typeof req.query.status === 'string' ? (req.query.status as any) : 'all',
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: parseInt(String(req.query.page || '1'), 10) || 1,
        limit: parseInt(String(req.query.limit || '20'), 10) || 20,
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getMovements: async (req, res, next) => {
    try {
      const result = await deps.getInventoryMovements({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        productId: typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined,
        shopId: typeof req.query.shopId === 'string' && req.query.shopId ? req.query.shopId : undefined,
        movementType: typeof req.query.movementType === 'string' && req.query.movementType ? (req.query.movementType as any) : undefined,
        referenceId: typeof req.query.referenceId === 'string' && req.query.referenceId ? req.query.referenceId : undefined,
        page: parseInt(String(req.query.page || '1'), 10) || 1,
        limit: parseInt(String(req.query.limit || '25'), 10) || 25,
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getAdjustments: async (req, res, next) => {
    try {
      const result = await deps.getInventoryMovements({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        productId: typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined,
        shopId: typeof req.query.shopId === 'string' && req.query.shopId ? req.query.shopId : undefined,
        onlyManualAdjustments: true,
        page: parseInt(String(req.query.page || '1'), 10) || 1,
        limit: parseInt(String(req.query.limit || '25'), 10) || 25,
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getReservations: async (req, res, next) => {
    try {
      const result = await deps.getActiveReservations({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        productId: typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined,
        shopId: typeof req.query.shopId === 'string' && req.query.shopId ? req.query.shopId : undefined,
        orderId: typeof req.query.orderId === 'string' && req.query.orderId ? req.query.orderId : undefined,
        status: typeof req.query.status === 'string' ? (req.query.status as any) : 'active',
        page: parseInt(String(req.query.page || '1'), 10) || 1,
        limit: parseInt(String(req.query.limit || '25'), 10) || 25,
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  adjustStock: async (req, res, next) => {
    try {
      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const result = await deps.adjustProductStock({
        productId: req.body.productId,
        mode: req.body.mode,
        value: req.body.value,
        reason: req.body.reason,
        notes: req.body.notes,
        lowStockThreshold: req.body.lowStockThreshold,
        idempotencyKey,
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
      });

      res.status(200).json({
        success: true,
        message: result.isIdempotentReplay ? 'Adjustment already applied (idempotent replay)' : 'Stock adjusted successfully',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },

  bulkAdjustStock: async (req, res, next) => {
    try {
      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const result = await deps.bulkUpdateStock({
        items: req.body.items,
        reason: req.body.reason,
        notes: req.body.notes,
        idempotencyKey,
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
      });

      res.status(200).json({
        success: true,
        message: result.isIdempotentReplay
          ? 'Bulk update already applied (idempotent replay)'
          : `Updated ${result.updatedCount} product(s) successfully`,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },

  reconcile: async (req, res, next) => {
    try {
      const result = await deps.runInventoryReconciliation({
        productId: req.body?.productId,
        autoRepair: Boolean(req.body?.autoRepair),
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
      });

      res.status(200).json({
        success: true,
        message: result.driftCount === 0 ? 'Inventory is fully reconciled' : `Found ${result.driftCount} discrepancy(s)`,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },

  expireReservations: async (req, res, next) => {
    try {
      const result = await deps.expireReservations({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        batchLimit: req.body?.batchLimit,
      });

      res.status(200).json({
        success: true,
        message: `Expired ${result.expiredReservations} reservation(s)`,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },
});
