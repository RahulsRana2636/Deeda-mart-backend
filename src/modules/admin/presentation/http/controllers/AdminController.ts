import type { Request, Response, NextFunction } from 'express';
import type { AdminDashboardStatsDTO } from '../../../application/dto/AdminDashboardDTO.js';
import type { PaginationParams } from '../../../../../shared/types/common.types.js';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { AdminMarketplaceUseCases } from '../../../application/use-cases/AdminMarketplaceUseCases.js';

export interface AdminControllerDependencies {
  getDashboardStats: () => Promise<AdminDashboardStatsDTO>;
  getAllUsersWithProfiles: () => Promise<any[]>;
  getPaginatedProductsForAdmin: (params: PaginationParams) => Promise<any>;
  getAllShops: () => Promise<any[]>;
  marketplace?: AdminMarketplaceUseCases;
}

export interface AdminController {
  getDashboardStats: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getAllUsers: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getAllProductsForAdmin: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getAllShops: (req: Request, res: Response, next: NextFunction) => Promise<void>;

  // Phase 13 Analytics & Marketplace Governance
  getAnalytics: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  listUsers: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getUserDetail: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  createUser: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateUser: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateUserStatus: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateUserRole: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteUser: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;

  listShopkeepers: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getShopkeeperDetail: (req: Request, res: Response, next: NextFunction) => Promise<void>;

  listShopVerificationQueue: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  verifyShop: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getShopVerificationLogs: (req: Request, res: Response, next: NextFunction) => Promise<void>;

  listProductsForModeration: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  moderateProduct: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  bulkModerateProducts: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getProductModerationLogs: (req: Request, res: Response, next: NextFunction) => Promise<void>;

  listParentOrders: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getOrderDetail: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  overrideOrderStatus: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;

  listPayments: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getPaymentDetail: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getPaymentMetrics: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  listPaymentWebhooks: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  retryPaymentWebhook: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;

  getPlatformSettings: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getPublicPlatformConfig: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  updatePlatformSettings: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  listPlatformSettingsAuditLogs: (req: Request, res: Response, next: NextFunction) => Promise<void>;

  listNotificationOutbox: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  retryNotificationOutboxJob: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;

  listAuditLogs: (req: Request, res: Response, next: NextFunction) => Promise<void>;
}

const requireMarketplace = (marketplace?: AdminMarketplaceUseCases): AdminMarketplaceUseCases => {
  if (!marketplace) {
    throw new Error('Admin marketplace use cases are not initialized');
  }
  return marketplace;
};

export const createAdminController = ({
  getDashboardStats,
  getAllUsersWithProfiles,
  getPaginatedProductsForAdmin,
  getAllShops,
  marketplace,
}: AdminControllerDependencies): AdminController => ({
  getDashboardStats: async (_req, res, next) => {
    try {
      const stats = await getDashboardStats();
      res.status(200).json({ success: true, stats });
    } catch (err) {
      next(err);
    }
  },

  getAllUsers: async (_req, res, next) => {
    try {
      const users = await getAllUsersWithProfiles();
      res.status(200).json({ success: true, data: users });
    } catch (err) {
      next(err);
    }
  },

  getAllProductsForAdmin: async (req, res, next) => {
    try {
      const page = parseInt(req.query.page as string, 10) || 1;
      const limit = parseInt(req.query.limit as string, 10) || 10;
      const result = await getPaginatedProductsForAdmin({ page, limit });
      res.status(200).json({
        success: true,
        message: 'Products fetched successfully',
        data: result.data,
        pagination: result.pagination,
      });
    } catch (err) {
      next(err);
    }
  },

  getAllShops: async (_req, res, next) => {
    try {
      const shops = await getAllShops();
      res.status(200).json({ count: shops.length, shops });
    } catch (err) {
      next(err);
    }
  },

  // Analytics
  getAnalytics: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getMarketplaceAnalytics({
        dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
        dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  // Users
  listUsers: async (_req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listUsers();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getUserDetail: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getUserDetail(String(req.params.userId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  createUser: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.createUserByAdmin({
        ...(req.body || {}),
        actorId: req.user?.id || '',
      });
      res.status(201).json({ success: true, message: 'User created successfully', data });
    } catch (err) {
      next(err);
    }
  },

  updateUser: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.updateUserByAdmin(
        String(req.params.userId),
        req.body || {},
        req.user?.id || '',
      );
      res.status(200).json({ success: true, message: 'User updated successfully', data });
    } catch (err) {
      next(err);
    }
  },

  updateUserStatus: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.updateUserStatus({
        userId: String(req.params.userId),
        status: req.body?.status,
        reason: req.body?.reason,
        actorId: req.user?.id || '',
      });
      res.status(200).json({ success: true, message: 'User status updated', data });
    } catch (err) {
      next(err);
    }
  },

  updateUserRole: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.updateUserByAdmin(
        String(req.params.userId),
        { role: req.body?.role },
        req.user?.id || '',
      );
      res.status(200).json({ success: true, message: 'User role updated', data });
    } catch (err) {
      next(err);
    }
  },

  deleteUser: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      await uc.deleteUserByAdmin(String(req.params.userId), req.user?.id || '');
      res.status(200).json({ success: true, message: 'User deleted successfully' });
    } catch (err) {
      next(err);
    }
  },

  // Shopkeepers
  listShopkeepers: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listShopkeepers({
        status: req.query.status ? String(req.query.status) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getShopkeeperDetail: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getShopkeeperDetail(String(req.params.userId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  // Shop Verification
  listShopVerificationQueue: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listShopVerificationQueue({
        status: req.query.status ? String(req.query.status) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  verifyShop: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.verifyShop({
        shopId: String(req.params.shopId),
        actorId: req.user?.id || '',
        decision: req.body?.decision,
        notes: req.body?.notes,
        reason: req.body?.reason,
        setActive: req.body?.setActive,
      });
      res.status(200).json({ success: true, message: 'Shop verification updated', data });
    } catch (err) {
      next(err);
    }
  },

  getShopVerificationLogs: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getShopVerificationLogs(String(req.params.shopId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  // Product Moderation
  listProductsForModeration: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listProductsForModeration({
        moderationStatus: req.query.moderationStatus ? String(req.query.moderationStatus) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        brand: req.query.brand ? String(req.query.brand) : undefined,
        shopId: req.query.shopId ? String(req.query.shopId) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  moderateProduct: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.moderateProduct({
        productId: String(req.params.productId),
        actorId: req.user?.id || '',
        decision: req.body?.decision,
        reason: req.body?.reason,
        notes: req.body?.notes,
      });
      res.status(200).json({ success: true, message: 'Product moderation updated', data });
    } catch (err) {
      next(err);
    }
  },

  bulkModerateProducts: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.bulkModerateProducts({
        productIds: req.body?.productIds || [],
        actorId: req.user?.id || '',
        decision: req.body?.decision,
        reason: req.body?.reason,
        notes: req.body?.notes,
      });
      res.status(200).json({ success: true, message: 'Bulk moderation completed', data });
    } catch (err) {
      next(err);
    }
  },

  getProductModerationLogs: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getProductModerationLogs(String(req.params.productId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  // Parent Orders
  listParentOrders: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listParentOrders({
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        paymentStatus: req.query.paymentStatus ? String(req.query.paymentStatus) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getOrderDetail: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getOrderDetail(String(req.params.orderId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  overrideOrderStatus: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.overrideOrderStatus({
        orderId: String(req.params.orderId),
        actorId: req.user?.id || '',
        newStatus: req.body?.status,
        reason: req.body?.reason,
      });
      res.status(200).json({ success: true, message: 'Order status updated', data });
    } catch (err) {
      next(err);
    }
  },

  // Payments
  listPayments: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listPayments({
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        gateway: req.query.gateway ? String(req.query.gateway) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
        dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getPaymentDetail: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getPaymentDetail(String(req.params.paymentId));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getPaymentMetrics: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getPaymentMetrics({
        dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
        dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  listPaymentWebhooks: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listPaymentWebhooks({
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        eventType: req.query.eventType ? String(req.query.eventType) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  retryPaymentWebhook: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.retryPaymentWebhook(String(req.params.eventId), req.user?.id || '');
      res.status(200).json({ success: true, message: 'Webhook queued for retry', data });
    } catch (err) {
      next(err);
    }
  },

  // Platform Settings
  getPlatformSettings: async (_req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getPlatformSettings();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getPublicPlatformConfig: async (_req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.getPublicPlatformConfig();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  updatePlatformSettings: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.updatePlatformSettings(req.user?.id || '', req.body || {});
      res.status(200).json({ success: true, message: 'Platform settings saved', data });
    } catch (err) {
      next(err);
    }
  },

  listPlatformSettingsAuditLogs: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const data = await uc.listPlatformSettingsAuditLogs(limit);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  // Notification Outbox
  listNotificationOutbox: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listNotificationOutbox({
        status: req.query.status ? String(req.query.status) : undefined,
        eventName: req.query.eventName ? String(req.query.eventName) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  retryNotificationOutboxJob: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.retryNotificationOutboxJob(
        String(req.params.jobId),
        req.user?.id || '',
      );
      res.status(200).json({ success: true, message: 'Outbox job requeued', data });
    } catch (err) {
      next(err);
    }
  },

  // Audit logs
  listAuditLogs: async (req, res, next) => {
    try {
      const uc = requireMarketplace(marketplace);
      const data = await uc.listAuditLogs({
        module: req.query.module ? String(req.query.module) : undefined,
        entityType: req.query.entityType ? String(req.query.entityType) : undefined,
        entityId: req.query.entityId ? String(req.query.entityId) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
});
