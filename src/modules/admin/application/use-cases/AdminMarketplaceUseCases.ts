import type { AdminRepository } from '../ports/AdminRepository.js';
import type { UserRepository, AdminUpdateUserData } from '../../../users/application/ports/UserRepository.js';
import type { ShopRepository } from '../../../shops/application/ports/ShopRepository.js';
import type { ProductRepository } from '../../../products/application/ports/ProductRepository.js';
import type { OrderRepository } from '../../../orders/application/ports/OrderRepository.js';
import type { PaymentRepository } from '../../../payments/application/ports/PaymentRepository.js';
import type { NotificationOutboxRepository } from '../../../notifications/application/ports/NotificationOutboxRepository.js';
import type { NotificationOrchestrator } from '../../../notifications/application/services/NotificationOrchestrator.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import type { HandlePaymentWebhookUseCase } from '../../../payments/application/use-cases/HandlePaymentWebhook.js';
import type { IPasswordHashPort } from '../../../auth/application/ports/AuthPorts.js';
import type { UserRole, UserStatus } from '../../../users/domain/entities/User.js';
import type { ShopVerificationStatus } from '../../../shops/domain/entities/Shop.js';
import type { ProductModerationStatus } from '../../../products/domain/entities/Product.js';
import {
  validatePlatformSettingsInput,
  type PlatformSettingsUpdateInput,
} from '../../domain/entities/AdminEntities.js';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface AdminMarketplaceUseCasesDependencies {
  adminRepository: AdminRepository;
  userRepository: UserRepository;
  shopRepository: ShopRepository;
  productRepository: ProductRepository;
  orderRepository: OrderRepository;
  paymentRepository: PaymentRepository;
  outboxRepository?: NotificationOutboxRepository;
  notificationOrchestrator?: NotificationOrchestrator;
  eventBus?: IEventBus;
  handlePaymentWebhook?: HandlePaymentWebhookUseCase;
  passwordHasher: IPasswordHashPort;
}

export const createAdminMarketplaceUseCases = (deps: AdminMarketplaceUseCasesDependencies) => {
  const {
    adminRepository,
    userRepository,
    shopRepository,
    productRepository,
    orderRepository,
    paymentRepository,
    outboxRepository,
    notificationOrchestrator,
    eventBus,
    passwordHasher,
  } = deps;

  return {
    // 1. Analytics
    async getMarketplaceAnalytics(params: { dateFrom?: string; dateTo?: string }) {
      return adminRepository.getMarketplaceAnalytics(params);
    },

    // 2. User Management
    async listUsers() {
      return userRepository.findAllUsersWithProfiles();
    },

    async getUserDetail(userId: string) {
      const detail = await userRepository.findUserDetailById?.(userId);
      if (!detail) throw new NotFoundError('User not found');
      return detail;
    },

    async createUserByAdmin(input: {
      email: string;
      password: string;
      role?: UserRole;
      name: string;
      phone_number?: string;
      address?: string;
      actorId: string;
    }) {
      if (!input.email || !input.password || !input.name) {
        throw new ValidationError('Name, email, and password are required');
      }
      const existing = await userRepository.findByEmail(input.email.trim().toLowerCase());
      if (existing) {
        throw new ConflictError('A user with this email already exists');
      }
      const hashedPassword = await passwordHasher.hash(input.password);
      const user = await userRepository.createUser({
        email: input.email.trim().toLowerCase(),
        password: hashedPassword,
        role: input.role || 'user',
      });
      await userRepository.createProfile({
        id: user.id,
        name: input.name.trim(),
        phone_number: input.phone_number,
        address: input.address,
      });

      await adminRepository
        .recordAuditLog({
          actorId: input.actorId,
          module: 'users',
          action: 'create_user',
          entityType: 'user',
          entityId: user.id,
          newState: { email: user.email, role: user.role },
        })
        .catch(() => {});

      return userRepository.findUserDetailById?.(user.id);
    },

    async updateUserByAdmin(
      userId: string,
      data: AdminUpdateUserData,
      actorId: string,
    ) {
      const before = await userRepository.findById(userId);
      if (!before) throw new NotFoundError('User not found');

      if (data.role && !['admin', 'shopkeeper', 'wholesaler', 'user'].includes(data.role)) {
        throw new ValidationError('Invalid user role');
      }

      const updated = await userRepository.updateUserByAdmin?.(userId, data);

      await adminRepository
        .recordAuditLog({
          actorId,
          module: 'users',
          action: 'update_user',
          entityType: 'user',
          entityId: userId,
          previousState: { email: before.email, role: before.role },
          newState: { email: updated?.email, role: updated?.role },
        })
        .catch(() => {});

      return updated;
    },

    async updateUserStatus(params: {
      userId: string;
      status: UserStatus;
      reason?: string;
      actorId: string;
    }) {
      if (!['active', 'suspended', 'banned'].includes(params.status)) {
        throw new ValidationError('Status must be active, suspended, or banned');
      }
      if (params.userId === params.actorId && params.status !== 'active') {
        throw new ValidationError('Administrators cannot suspend or ban their own account');
      }
      if (params.status !== 'active' && (!params.reason || !params.reason.trim())) {
        throw new ValidationError('A reason is required when suspending or banning a user');
      }

      const updated = await userRepository.updateUserStatus?.(
        params.userId,
        params.status,
        params.reason?.trim() || null,
        params.actorId,
      );

      await adminRepository
        .recordAuditLog({
          actorId: params.actorId,
          module: 'users',
          action: `user_status_${params.status}`,
          entityType: 'user',
          entityId: params.userId,
          newState: { status: params.status },
          reason: params.reason?.trim() || null,
        })
        .catch(() => {});

      return updated;
    },

    async deleteUserByAdmin(userId: string, actorId: string) {
      if (userId === actorId) {
        throw new ValidationError('Administrators cannot delete their own account');
      }
      await userRepository.deleteUserById?.(userId);

      await adminRepository
        .recordAuditLog({
          actorId,
          module: 'users',
          action: 'delete_user',
          entityType: 'user',
          entityId: userId,
        })
        .catch(() => {});
    },

    // 3. Shopkeeper Management
    async listShopkeepers(params: {
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
    }) {
      return adminRepository.listShopkeepers(params);
    },

    async getShopkeeperDetail(userId: string) {
      const detail = await adminRepository.getShopkeeperDetail(userId);
      if (!detail) throw new NotFoundError('Shopkeeper not found');
      return detail;
    },

    // 4. Shop Verification
    async listShopVerificationQueue(params: {
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
    }) {
      return shopRepository.findVerificationQueue?.(params);
    },

    async verifyShop(params: {
      shopId: string;
      actorId: string;
      decision: ShopVerificationStatus;
      notes?: string;
      reason?: string;
      setActive?: boolean;
    }) {
      const validDecisions: ShopVerificationStatus[] = [
        'pending',
        'under_review',
        'verified',
        'rejected',
        'suspended',
      ];
      if (!validDecisions.includes(params.decision)) {
        throw new ValidationError('Invalid shop verification decision');
      }
      if (
        (params.decision === 'rejected' || params.decision === 'suspended') &&
        (!params.reason || !params.reason.trim())
      ) {
        throw new ValidationError('A reason is required when rejecting or suspending a shop');
      }

      const updated = await shopRepository.verifyShop?.({
        shopId: params.shopId,
        actorId: params.actorId,
        decision: params.decision,
        notes: params.notes?.trim() || null,
        reason: params.reason?.trim() || null,
        setActive: params.setActive,
      });

      await adminRepository
        .recordAuditLog({
          actorId: params.actorId,
          module: 'shop_verification',
          action: `shop_${params.decision}`,
          entityType: 'shop',
          entityId: params.shopId,
          newState: { verificationStatus: params.decision, isActive: updated?.is_active },
          reason: params.reason?.trim() || params.notes?.trim() || null,
        })
        .catch(() => {});

      if (updated?.owner_id && eventBus) {
        const mappedStatus =
          params.decision === 'verified'
            ? 'approved'
            : params.decision === 'rejected' || params.decision === 'suspended'
              ? 'rejected'
              : 'pending_review';
        eventBus.publishAsync(
          createDomainEvent(NOTIFICATION_EVENTS.SHOP_VERIFICATION_UPDATED, {
            shopId: params.shopId,
            shopName: updated.name,
            ownerId: updated.owner_id,
            status: mappedStatus,
            notes: params.reason?.trim() || params.notes?.trim() || undefined,
          }),
        );
      }

      return updated;
    },

    async getShopVerificationLogs(shopId: string) {
      return shopRepository.findVerificationLogs?.(shopId) || [];
    },

    // 5. Product Moderation
    async listProductsForModeration(params: {
      page?: number;
      limit?: number;
      moderationStatus?: string;
      category?: string;
      brand?: string;
      shopId?: string;
      search?: string;
    }) {
      return productRepository.findForModeration?.(params);
    },

    async moderateProduct(params: {
      productId: string;
      actorId: string;
      decision: ProductModerationStatus;
      reason?: string;
      notes?: string;
    }) {
      if (!['pending', 'approved', 'rejected', 'flagged'].includes(params.decision)) {
        throw new ValidationError('Invalid product moderation decision');
      }
      if (
        (params.decision === 'rejected' || params.decision === 'flagged') &&
        (!params.reason || !params.reason.trim())
      ) {
        throw new ValidationError('A reason is required when rejecting or flagging a product');
      }

      const updated = await productRepository.moderateProduct?.({
        productId: params.productId,
        actorId: params.actorId,
        decision: params.decision,
        reason: params.reason?.trim() || null,
        notes: params.notes?.trim() || null,
      });

      await adminRepository
        .recordAuditLog({
          actorId: params.actorId,
          module: 'product_moderation',
          action: `product_${params.decision}`,
          entityType: 'product',
          entityId: params.productId,
          newState: { moderationStatus: params.decision },
          reason: params.reason?.trim() || params.notes?.trim() || null,
        })
        .catch(() => {});

      return updated;
    },

    async bulkModerateProducts(params: {
      productIds: string[];
      actorId: string;
      decision: ProductModerationStatus;
      reason?: string;
      notes?: string;
    }) {
      if (!Array.isArray(params.productIds) || params.productIds.length === 0) {
        throw new ValidationError('At least one product ID is required');
      }
      if (!['pending', 'approved', 'rejected', 'flagged'].includes(params.decision)) {
        throw new ValidationError('Invalid product moderation decision');
      }

      const count = await productRepository.bulkModerateProducts?.({
        productIds: params.productIds,
        actorId: params.actorId,
        decision: params.decision,
        reason: params.reason?.trim() || null,
        notes: params.notes?.trim() || null,
      });

      await adminRepository
        .recordAuditLog({
          actorId: params.actorId,
          module: 'product_moderation',
          action: `bulk_product_${params.decision}`,
          entityType: 'product',
          metadata: { count: count || 0, productIds: params.productIds.slice(0, 50) },
          reason: params.reason?.trim() || null,
        })
        .catch(() => {});

      return { updatedCount: count || 0 };
    },

    async getProductModerationLogs(productId: string) {
      return productRepository.findModerationLogs?.(productId) || [];
    },

    // 6. Admin Parent Order Management
    async listParentOrders(params: {
      page?: number;
      limit?: number;
      status?: string;
      paymentStatus?: string;
      paymentMethod?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
    }) {
      return orderRepository.findAllOrdersForAdmin?.({
        page: Math.max(1, Number(params.page) || 1),
        limit: Math.min(100, Math.max(1, Number(params.limit) || 20)),
        status: params.status,
        paymentStatus: params.paymentStatus,
        paymentMethod: params.paymentMethod,
        search: params.search,
        startDate: params.startDate,
        endDate: params.endDate,
      });
    },

    async getOrderDetail(orderId: string) {
      const order = await orderRepository.findById(orderId);
      if (!order) throw new NotFoundError('Order not found');
      const history = await orderRepository.findStatusHistoryByOrderId(orderId);
      return { order, history };
    },

    async overrideOrderStatus(params: {
      orderId: string;
      actorId: string;
      newStatus: string;
      reason: string;
    }) {
      const allowed = [
        'pending_payment',
        'placed',
        'processing',
        'partially_shipped',
        'shipped',
        'partially_delivered',
        'delivered',
        'cancelled',
        'partially_cancelled',
      ];
      if (!allowed.includes(params.newStatus)) {
        throw new ValidationError('Invalid target order status');
      }
      if (!params.reason || !params.reason.trim()) {
        throw new ValidationError('Reason is required for admin order override');
      }

      const updated = await orderRepository.adminOverrideOrderStatus?.({
        orderId: params.orderId,
        actorId: params.actorId,
        newStatus: params.newStatus,
        reason: params.reason.trim(),
      });

      await adminRepository
        .recordAuditLog({
          actorId: params.actorId,
          module: 'orders',
          action: 'admin_order_status_override',
          entityType: 'order',
          entityId: params.orderId,
          newState: { status: params.newStatus },
          reason: params.reason.trim(),
        })
        .catch(() => {});

      return updated;
    },

    // 7. Payment Monitoring
    async listPayments(params: {
      page?: number;
      limit?: number;
      status?: string;
      gateway?: string;
      paymentMethod?: string;
      search?: string;
      dateFrom?: string;
      dateTo?: string;
    }) {
      return paymentRepository.findPaymentsForAdmin?.(params);
    },

    async getPaymentDetail(paymentId: string) {
      const detail = await paymentRepository.findPaymentDetailForAdmin?.(paymentId);
      if (!detail) throw new NotFoundError('Payment record not found');
      return detail;
    },

    async getPaymentMetrics(params: { dateFrom?: string; dateTo?: string }) {
      return paymentRepository.getPaymentMonitoringMetrics?.(params);
    },

    async listPaymentWebhooks(params: {
      page?: number;
      limit?: number;
      status?: string;
      eventType?: string;
      search?: string;
    }) {
      return paymentRepository.findWebhookEventsForAdmin?.(params);
    },

    async retryPaymentWebhook(eventId: string, actorId: string) {
      const event = await paymentRepository.findWebhookEventById?.(eventId);
      if (!event) throw new NotFoundError('Webhook event not found');

      await paymentRepository.updateWebhookEventStatus(eventId, 'received', {
        errorMessage: '',
      });

      await adminRepository
        .recordAuditLog({
          actorId,
          module: 'payments',
          action: 'retry_webhook_event',
          entityType: 'payment_webhook_event',
          entityId: eventId,
          metadata: { eventType: event.eventType, gatewayEventId: event.gatewayEventId },
        })
        .catch(() => {});

      return { retried: true, id: eventId, status: 'received' };
    },

    // 8. Platform Settings
    async getPlatformSettings() {
      return adminRepository.getPlatformSettings();
    },

    async getPublicPlatformConfig() {
      const settings = await adminRepository.getPlatformSettings();
      return {
        platformName: settings.platformName,
        tagline: settings.tagline,
        supportEmail: settings.supportEmail,
        supportPhone: settings.supportPhone,
        currency: settings.currency,
        codEnabled: settings.codEnabled,
        minOrderAmount: settings.minOrderAmount,
        defaultShippingFee: settings.defaultShippingFee,
        freeShippingThreshold: settings.freeShippingThreshold,
        defaultReturnWindowDays: settings.defaultReturnWindowDays,
        gstEnabled: settings.gstEnabled,
        maintenanceMode: settings.maintenanceMode,
        maintenanceMessage: settings.maintenanceMessage,
        allowNewRegistrations: settings.allowNewRegistrations,
        allowSellerOnboarding: settings.allowSellerOnboarding,
        couponsEnabled: settings.couponsEnabled,
        loyaltyEnabled: settings.loyaltyEnabled,
      };
    },

    async updatePlatformSettings(actorId: string, patch: PlatformSettingsUpdateInput) {
      validatePlatformSettingsInput(patch);
      const updated = await adminRepository.updatePlatformSettings(actorId, patch);

      await adminRepository
        .recordAuditLog({
          actorId,
          module: 'platform_settings',
          action: 'update_platform_settings',
          entityType: 'platform_settings',
          entityId: '1',
          newState: patch as Record<string, unknown>,
          reason: patch.reason?.trim() || null,
        })
        .catch(() => {});

      return updated;
    },

    async listPlatformSettingsAuditLogs(limit?: number) {
      return adminRepository.listPlatformSettingsAuditLogs(limit);
    },

    // 9. Notification Outbox Monitor
    async listNotificationOutbox(params: {
      status?: string;
      eventName?: string;
      page?: number;
      limit?: number;
    }) {
      return outboxRepository?.listJobs?.(params);
    },

    async retryNotificationOutboxJob(jobId: string, actorId: string) {
      const job = await outboxRepository?.requeueJob?.(jobId);
      if (!job) throw new NotFoundError('Notification outbox job not found');

      if (notificationOrchestrator) {
        await notificationOrchestrator
          .processEvent(createDomainEvent(job.eventName as any, job.payload))
          .catch(() => {});
      }

      await adminRepository
        .recordAuditLog({
          actorId,
          module: 'notifications',
          action: 'retry_outbox_job',
          entityType: 'notification_outbox',
          entityId: jobId,
          metadata: { eventName: job.eventName },
        })
        .catch(() => {});

      return job;
    },

    // 10. Centralized Audit Logs
    async listAuditLogs(params: {
      module?: string;
      entityType?: string;
      entityId?: string;
      page?: number;
      limit?: number;
    }) {
      return adminRepository.listAuditLogs(params);
    },
  };
};

export type AdminMarketplaceUseCases = ReturnType<typeof createAdminMarketplaceUseCases>;
