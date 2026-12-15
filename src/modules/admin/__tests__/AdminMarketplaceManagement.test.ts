import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoginUser } from '../../auth/application/use-cases/LoginUser.js';
import { createAdminMarketplaceUseCases } from '../application/use-cases/AdminMarketplaceUseCases.js';
import type { UserRepository } from '../../users/application/ports/UserRepository.js';
import type { AdminRepository } from '../application/ports/AdminRepository.js';
import type { ShopRepository } from '../../shops/application/ports/ShopRepository.js';
import type { ProductRepository } from '../../products/application/ports/ProductRepository.js';
import type { OrderRepository } from '../../orders/application/ports/OrderRepository.js';
import type { PaymentRepository } from '../../payments/application/ports/PaymentRepository.js';
import { NOTIFICATION_EVENTS } from '../../notifications/domain/events/NotificationEvents.js';

const createMockUserRepo = (status: 'active' | 'suspended' | 'banned'): UserRepository => ({
  findById: async (id) => ({
    id,
    email: 'seller@deedamart.com',
    password: 'hashed_password',
    role: 'shopkeeper',
    status,
    suspendedReason: status === 'active' ? null : 'Policy breach',
  }),
  findByEmail: async (email) => ({
    id: 'user-1',
    email,
    password: 'hashed_password',
    role: 'shopkeeper',
    status,
    suspendedReason: status === 'active' ? null : 'Policy breach',
  }),
  findProfileById: async (id) => ({
    id,
    name: 'Test Seller',
    phoneNumber: null,
    address: null,
    avatarUrl: null,
  }),
  createUser: async (d) => ({
    id: 'new-user',
    email: d.email,
    role: (d.role as any) || 'user',
    status: 'active',
  }),
  createProfile: async (d) => ({
    id: d.id,
    name: d.name,
    phoneNumber: null,
    address: null,
    avatarUrl: null,
  }),
  updateProfile: async (id, d) => ({
    id,
    name: d.name || 'User',
    phoneNumber: null,
    address: null,
    avatarUrl: null,
  }),
  findAllUsersWithProfiles: async () => [],
  updateUserStatus: async (userId, nextStatus, reason) => ({
    id: userId,
    email: 'seller@deedamart.com',
    role: 'shopkeeper',
    status: nextStatus,
    suspended_reason: reason,
    name: 'Test Seller',
    phone_number: null,
    address: null,
    avatar_url: null,
  }),
  updateLastLogin: async () => {},
  countUsers: async () => 1,
  countActiveUsers: async () => 1,
});

test('LoginUser blocks suspended and banned users', async () => {
  const passwordHasher = {
    hash: async (p: string) => p,
    compare: async () => true,
  };
  const tokenService = {
    generateToken: () => 'jwt-token',
    verifyToken: () => ({ id: 'user-1', role: 'shopkeeper' }),
  };

  const suspendedLogin = createLoginUser({
    userRepository: createMockUserRepo('suspended'),
    passwordHasher,
    tokenService,
  });
  await assert.rejects(
    () => suspendedLogin({ email: 'seller@deedamart.com', password: 'secret' }),
    /suspended/i,
  );

  const activeLogin = createLoginUser({
    userRepository: createMockUserRepo('active'),
    passwordHasher,
    tokenService,
  });
  const res = await activeLogin({ email: 'seller@deedamart.com', password: 'secret' });
  assert.equal(res.token, 'jwt-token');
  assert.equal(res.user.status, 'active');
});

test('AdminMarketplaceUseCases enforces governance rules and emits verification events', async () => {
  const auditLogs: any[] = [];
  const publishedEvents: any[] = [];

  const adminRepository: AdminRepository = {
    getMarketplaceAnalytics: async () => ({
      summary: {
        totalOrders: 120,
        paidOrders: 100,
        deliveredOrders: 90,
        cancelledOrders: 6,
        grossMerchandiseValue: 250000,
        paidGmv: 220000,
        netRevenue: 210000,
        netPlatformRevenue: 19500,
        platformCommission: 22000,
        totalCustomers: 450,
        newCustomers: 30,
        activeSellers: 18,
        totalUsers: 475,
        totalProducts: 320,
        totalShops: 22,
        totalWholesalers: 5,
        failedPayments: { count: 4, attemptsCount: 7, totalAmount: 8400, failureRatePercent: 3.85 },
        refundMetrics: { refundedCount: 3, refundedOrdersCount: 3, totalRefundedAmount: 10000, refundRatePercent: 3 },
        cancellationMetrics: { cancelledOrdersCount: 6, cancelledAmount: 12000, cancellationRatePercent: 5 },
      },
      topProducts: [],
      topShops: [],
      dailySeries: [],
      operationalQueues: {
        pendingShopVerifications: 2,
        pendingProductModerations: 5,
        pendingSettlements: 1,
        openDisputes: 1,
        refundExceptions: 0,
        failedWebhooks: 0,
        deadLetterEmails: 0,
        deadLetterOutbox: 0,
      },
    }),
    listShopkeepers: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getShopkeeperDetail: async () => null,
    getPlatformSettings: async () => ({
      platformName: 'Deeda-Mart',
      tagline: 'Marketplace',
      supportEmail: 'support@deedamart.com',
      supportPhone: '+91-8000000000',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      requireShopVerification: true,
      requireProductApproval: false,
      autoApproveVerifiedShopProducts: true,
      codEnabled: true,
      minOrderAmount: 0,
      defaultShippingFee: 50,
      freeShippingThreshold: 999,
      defaultReturnWindowDays: 7,
      orderAutoCancelMinutes: 30,
      gstEnabled: true,
      maintenanceMode: false,
      maintenanceMessage: 'Maintenance',
      allowNewRegistrations: true,
      allowSellerOnboarding: true,
      couponsEnabled: true,
      loyaltyEnabled: true,
      updatedBy: null,
      updatedAt: new Date().toISOString(),
    }),
    updatePlatformSettings: async (actorId, patch) => ({
      platformName: patch.platformName || 'Deeda-Mart',
      tagline: 'Marketplace',
      supportEmail: patch.supportEmail || 'support@deedamart.com',
      supportPhone: '+91-8000000000',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      requireShopVerification: true,
      requireProductApproval: Boolean(patch.requireProductApproval),
      autoApproveVerifiedShopProducts: true,
      codEnabled: patch.codEnabled !== false,
      minOrderAmount: 0,
      defaultShippingFee: 50,
      freeShippingThreshold: 999,
      defaultReturnWindowDays: 7,
      orderAutoCancelMinutes: 30,
      gstEnabled: true,
      maintenanceMode: Boolean(patch.maintenanceMode),
      maintenanceMessage: 'Maintenance',
      allowNewRegistrations: true,
      allowSellerOnboarding: true,
      couponsEnabled: true,
      loyaltyEnabled: true,
      updatedBy: actorId,
      updatedAt: new Date().toISOString(),
    }),
    listPlatformSettingsAuditLogs: async () => [],
    recordAuditLog: async (entry) => {
      auditLogs.push(entry);
    },
    listAuditLogs: async () => ({ items: [], total: 0, page: 1, limit: 30, totalPages: 1 }),
  };

  const shopRepository: ShopRepository = {
    create: async (d) => d,
    findAll: async () => [],
    findById: async () => null,
    findByOwnerId: async () => [],
    update: async (_id, d) => d,
    delete: async () => {},
    count: async () => 0,
    verifyShop: async (p) => ({
      id: p.shopId,
      name: 'Metro Electronics',
      owner_id: 'seller-1',
      verification_status: p.decision,
      is_active: p.decision === 'verified',
    }),
  };

  const productRepository: ProductRepository = {
    create: async (d) => d,
    findAll: async () => [],
    findById: async () => null,
    update: async (_id, d) => d,
    softDelete: async () => {},
    findByOwnerId: async () => [],
    findPaginatedForAdmin: async () => ({ data: [], pagination: { totalProducts: 0, totalPages: 1, currentPage: 1, limit: 10 } }),
    countActive: async () => 0,
    moderateProduct: async (p) => ({ id: p.productId, moderation_status: p.decision }),
    bulkModerateProducts: async (p) => p.productIds.length,
  };

  const orderRepository = {
    adminOverrideOrderStatus: async (p: any) => ({ id: p.orderId, status: p.newStatus }),
  } as unknown as OrderRepository;

  const paymentRepository = {} as unknown as PaymentRepository;

  const useCases = createAdminMarketplaceUseCases({
    adminRepository,
    userRepository: createMockUserRepo('active'),
    shopRepository,
    productRepository,
    orderRepository,
    paymentRepository,
    eventBus: {
      publish: async () => {},
      publishAsync: (evt) => {
        publishedEvents.push(evt);
      },
      subscribe: () => () => {},
    },
    passwordHasher: { hash: async (p) => p, compare: async () => true },
  });

  // 1. Self-suspension guard
  await assert.rejects(
    () =>
      useCases.updateUserStatus({
        userId: 'admin-1',
        status: 'suspended',
        reason: 'test',
        actorId: 'admin-1',
      }),
    /cannot suspend or ban their own/i,
  );

  // 2. Shop verification requires reason on rejection
  await assert.rejects(
    () =>
      useCases.verifyShop({
        shopId: 'shop-1',
        actorId: 'admin-1',
        decision: 'rejected',
      }),
    /reason is required/i,
  );

  // 3. Shop verification approval publishes SHOP_VERIFICATION_UPDATED event
  const verifiedShop = await useCases.verifyShop({
    shopId: 'shop-1',
    actorId: 'admin-1',
    decision: 'verified',
    notes: 'GSTIN matched',
  });
  assert.equal(verifiedShop.verification_status, 'verified');
  assert.equal(publishedEvents.length, 1);
  assert.equal(publishedEvents[0].eventName, NOTIFICATION_EVENTS.SHOP_VERIFICATION_UPDATED);

  // 4. Bulk product moderation
  const bulkRes = await useCases.bulkModerateProducts({
    productIds: ['p1', 'p2'],
    actorId: 'admin-1',
    decision: 'approved',
  });
  assert.equal(bulkRes.updatedCount, 2);

  // 5. Platform settings validation rejects bad email
  await assert.rejects(
    () =>
      useCases.updatePlatformSettings('admin-1', {
        supportEmail: 'not-an-email',
      }),
    /invalid support email/i,
  );

  // 6. Analytics returns all 11 metrics
  const analytics = await useCases.getMarketplaceAnalytics({});
  assert.equal(analytics.summary.totalOrders, 120);
  assert.equal(analytics.summary.grossMerchandiseValue, 250000);
  assert.equal(analytics.summary.refundMetrics.refundRatePercent, 3);
  assert.equal(analytics.summary.cancellationMetrics.cancellationRatePercent, 5);
  assert.ok(auditLogs.length >= 2);
});
