import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCreateCoupon,
  createDeleteCoupon,
  createUpdateCoupon,
} from '../application/use-cases/CouponManagementUseCases.js';
import {
  createGetEligibleCouponsForUser,
  createGetMyCouponsOverview,
  createValidateCoupon,
} from '../application/use-cases/CouponEvaluationUseCases.js';
import type { CouponRepository } from '../application/ports/CouponRepository.js';
import type { Coupon } from '../domain/entities/Coupon.js';
import {
  ForbiddenError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';

function makeRepo(overrides: Partial<CouponRepository> = {}): CouponRepository {
  const store = new Map<string, Coupon>();

  return {
    create: async (record) => {
      const created: Coupon = {
        id: 'cpn-created',
        code: record.code,
        title: record.title,
        description: record.description,
        scope: record.scope,
        shopId: record.shopId,
        shopName: record.shopId ? 'Shop One' : null,
        fundedBy: record.fundedBy,
        discountType: record.discountType,
        discountValue: record.discountValue,
        minOrderValue: record.minOrderValue,
        maxDiscountAmount: record.maxDiscountAmount,
        startsAt: record.startsAt,
        expiresAt: record.expiresAt,
        usageLimitTotal: record.usageLimitTotal,
        usageLimitPerUser: record.usageLimitPerUser,
        usageCount: 0,
        firstOrderOnly: record.firstOrderOnly,
        isUserSpecific: record.isUserSpecific,
        isActive: record.isActive,
        isPublic: record.isPublic,
        createdBy: record.createdBy,
        createdByRole: record.createdByRole,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.set(created.id, created);
      return created;
    },
    update: async (id, patch) => {
      const existing = store.get(id)!;
      const updated = { ...existing, ...patch };
      store.set(id, updated);
      return updated;
    },
    delete: async () => {},
    findById: async (id) => store.get(id) ?? null,
    findByCode: async () => null,
    list: async () => ({
      coupons: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 1,
      summary: { totalCoupons: 0, activeCoupons: 0, totalRedemptions: 0, expiredCoupons: 0 },
    }),
    listRedemptionsByCouponId: async () => ({ redemptions: [], totalDiscountGiven: 0 }),
    findCandidateCouponsForUser: async () => [],
    findExpiredCouponsForUser: async () => [],
    listUserCouponRedemptions: async () => [],
    getUserEvaluationSignals: async () => ({
      hasPriorActiveOrder: false,
      redemptionCountsByCoupon: {},
      allowedCouponIds: new Set(),
    }),
    getCartItemsForCouponEvaluation: async () => [],
    resolveUserIdsByIdentifiers: async () => [],
    getOwnedShopIds: async () => ['shop-owned'],
    getShopById: async (shopId) =>
      shopId === 'shop-owned'
        ? { id: 'shop-owned', name: 'Shop One', ownerId: 'seller-1', isActive: true }
        : { id: shopId, name: 'Other Shop', ownerId: 'seller-2', isActive: true },
    ...overrides,
  };
}

describe('Phase 11: Coupon Use Cases & Role Authorization', () => {
  it('forbids shopkeepers from creating platform-wide or unowned shop coupons', async () => {
    const createCoupon = createCreateCoupon(makeRepo());

    await assert.rejects(
      () =>
        createCoupon({
          code: 'GLOBAL10',
          title: 'Global 10%',
          scope: 'platform',
          discountType: 'percentage',
          discountValue: 10,
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
        }),
      (err) => err instanceof ForbiddenError,
    );

    await assert.rejects(
      () =>
        createCoupon({
          code: 'STEAL10',
          title: 'Other Shop',
          scope: 'shop',
          shopId: 'shop-other',
          discountType: 'fixed',
          discountValue: 50,
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
        }),
      (err) => err instanceof ForbiddenError,
    );

    const valid = await createCoupon({
      code: 'myshop50',
      title: 'My Shop 50',
      scope: 'shop',
      shopId: 'shop-owned',
      discountType: 'fixed',
      discountValue: 50,
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
    });
    assert.equal(valid.code, 'MYSHOP50');
    assert.equal(valid.fundedBy, 'seller');
  });

  it('prevents deleting coupons that already have redemptions', async () => {
    const usedCoupon: Coupon = {
      id: 'cpn-used',
      code: 'USED10',
      title: 'Used',
      description: null,
      scope: 'platform',
      shopId: null,
      fundedBy: 'platform',
      discountType: 'fixed',
      discountValue: 10,
      minOrderValue: 0,
      maxDiscountAmount: null,
      startsAt: new Date().toISOString(),
      expiresAt: null,
      usageLimitTotal: null,
      usageLimitPerUser: null,
      usageCount: 3,
      firstOrderOnly: false,
      isUserSpecific: false,
      isActive: true,
      isPublic: true,
      createdBy: 'admin-1',
      createdByRole: 'admin',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const deleteCoupon = createDeleteCoupon(
      makeRepo({ findById: async () => usedCoupon }),
    );

    await assert.rejects(
      () => deleteCoupon({ couponId: 'cpn-used', actorId: 'admin-1', actorRole: 'admin' }),
      (err) => err instanceof ValidationError,
    );
  });

  it('validates user-specific allowlist resolution on create/update', async () => {
    const createCoupon = createCreateCoupon(
      makeRepo({
        resolveUserIdsByIdentifiers: async () => [
          { userId: 'u-1', email: 'vip@example.com', name: 'VIP' },
        ],
      }),
    );

    await assert.rejects(
      () =>
        createCoupon({
          code: 'VIPONLY',
          title: 'VIP Offer',
          scope: 'platform',
          discountType: 'fixed',
          discountValue: 100,
          isUserSpecific: true,
          allowedUserEmails: ['vip@example.com', 'missing@example.com'],
          actorId: 'admin-1',
          actorRole: 'admin',
        }),
      (err) => err instanceof ValidationError,
    );
  });

  it('ranks eligible coupons before near-eligible ones and hides exhausted/non-matching coupons', async () => {
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 86_400_000).toISOString();
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString();

    const coupons: Coupon[] = [
      {
        id: 'c-big',
        code: 'BIG150',
        title: 'Save 150',
        description: null,
        scope: 'platform',
        shopId: null,
        fundedBy: 'platform',
        discountType: 'fixed',
        discountValue: 150,
        minOrderValue: 500,
        maxDiscountAmount: null,
        startsAt: yesterday,
        expiresAt: tomorrow,
        usageLimitTotal: null,
        usageLimitPerUser: null,
        usageCount: 0,
        firstOrderOnly: false,
        isUserSpecific: false,
        isActive: true,
        isPublic: true,
        createdBy: 'admin-1',
        createdByRole: 'admin',
        createdAt: yesterday,
        updatedAt: yesterday,
      },
      {
        id: 'c-near',
        code: 'HIGH1000',
        title: 'Big Cart Offer',
        description: null,
        scope: 'platform',
        shopId: null,
        fundedBy: 'platform',
        discountType: 'fixed',
        discountValue: 250,
        minOrderValue: 1500,
        maxDiscountAmount: null,
        startsAt: yesterday,
        expiresAt: tomorrow,
        usageLimitTotal: null,
        usageLimitPerUser: null,
        usageCount: 0,
        firstOrderOnly: false,
        isUserSpecific: false,
        isActive: true,
        isPublic: true,
        createdBy: 'admin-1',
        createdByRole: 'admin',
        createdAt: yesterday,
        updatedAt: yesterday,
      },
    ];

    const getEligible = createGetEligibleCouponsForUser(
      makeRepo({
        getCartItemsForCouponEvaluation: async () => [
          {
            productId: 'p-1',
            shopId: 'shop-1',
            shopName: 'Alpha',
            unitPrice: 1000,
            discountPrice: null,
            quantity: 1,
          },
        ],
        findCandidateCouponsForUser: async () => coupons,
      }),
    );

    const list = await getEligible('user-1');
    assert.equal(list.length, 2);
    assert.equal(list[0].code, 'BIG150');
    assert.equal(list[0].isEligible, true);
    assert.equal(list[0].estimatedDiscount, 150);

    assert.equal(list[1].code, 'HIGH1000');
    assert.equal(list[1].isEligible, false);
    assert.equal(list[1].shortfallAmount, 500);
  });

  it('validates coupon code against cart items and returns exact preview', async () => {
    const validateCoupon = createValidateCoupon(
      makeRepo({
        findByCode: async (code) =>
          code === 'SAVE10'
            ? {
                id: 'c-1',
                code: 'SAVE10',
                title: '10% Off',
                description: null,
                scope: 'platform',
                shopId: null,
                fundedBy: 'platform',
                discountType: 'percentage',
                discountValue: 10,
                minOrderValue: 500,
                maxDiscountAmount: 200,
                startsAt: new Date(Date.now() - 60_000).toISOString(),
                expiresAt: null,
                usageLimitTotal: null,
                usageLimitPerUser: 1,
                usageCount: 0,
                firstOrderOnly: false,
                isUserSpecific: false,
                isActive: true,
                isPublic: true,
                createdBy: 'admin-1',
                createdByRole: 'admin',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              }
            : null,
        getCartItemsForCouponEvaluation: async () => [
          {
            productId: 'p-1',
            shopId: 'shop-1',
            unitPrice: 1200,
            discountPrice: null,
            quantity: 1,
          },
        ],
      }),
    );

    const preview = await validateCoupon({ userId: 'user-1', code: ' save10 ' });
    assert.equal(preview.code, 'SAVE10');
    assert.equal(preview.discountAmount, 120);
  });

  it('blocks update if shopkeeper does not own the coupon shop', async () => {
    const updateCoupon = createUpdateCoupon(
      makeRepo({
        findById: async () => ({
          id: 'cpn-2',
          code: 'OTHER50',
          title: 'Other',
          description: null,
          scope: 'shop',
          shopId: 'shop-other',
          fundedBy: 'seller',
          discountType: 'fixed',
          discountValue: 50,
          minOrderValue: 0,
          maxDiscountAmount: null,
          startsAt: new Date().toISOString(),
          expiresAt: null,
          usageLimitTotal: null,
          usageLimitPerUser: null,
          usageCount: 0,
          firstOrderOnly: false,
          isUserSpecific: false,
          isActive: true,
          isPublic: true,
          createdBy: 'seller-2',
          createdByRole: 'shopkeeper',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      }),
    );

    await assert.rejects(
      () =>
        updateCoupon({
          couponId: 'cpn-2',
          title: 'Hacked',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
        }),
      (err) => err instanceof ForbiddenError,
    );
  });

  it('builds customer My Coupons overview with available, used, and expired coupons', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

    const getOverview = createGetMyCouponsOverview(
      makeRepo({
        findCandidateCouponsForUser: async () => [
          {
            id: 'c-avail',
            code: 'AVAIL50',
            title: 'Flat ₹50 Off',
            description: null,
            scope: 'platform',
            shopId: null,
            fundedBy: 'platform',
            discountType: 'fixed',
            discountValue: 50,
            minOrderValue: 200,
            maxDiscountAmount: null,
            startsAt: yesterday,
            expiresAt: tomorrow,
            usageLimitTotal: null,
            usageLimitPerUser: 1,
            usageCount: 0,
            firstOrderOnly: false,
            isUserSpecific: false,
            isActive: true,
            isPublic: true,
            createdBy: 'admin-1',
            createdByRole: 'admin',
            createdAt: yesterday,
            updatedAt: yesterday,
          },
        ],
        findExpiredCouponsForUser: async () => [
          {
            id: 'c-exp',
            code: 'OLD20',
            title: 'Old 20% Off',
            description: null,
            scope: 'platform',
            shopId: null,
            fundedBy: 'platform',
            discountType: 'percentage',
            discountValue: 20,
            minOrderValue: 0,
            maxDiscountAmount: 100,
            startsAt: yesterday,
            expiresAt: yesterday,
            usageLimitTotal: null,
            usageLimitPerUser: null,
            usageCount: 4,
            firstOrderOnly: false,
            isUserSpecific: false,
            isActive: true,
            isPublic: true,
            createdBy: 'admin-1',
            createdByRole: 'admin',
            createdAt: yesterday,
            updatedAt: yesterday,
          },
        ],
        listUserCouponRedemptions: async () => [
          {
            redemptionId: 'red-1',
            couponId: 'c-used',
            orderId: 'ord-1',
            orderNumber: 'ORD-20261210-ABCD1234',
            code: 'USED100',
            title: 'Welcome ₹100',
            scope: 'platform',
            fundedBy: 'platform',
            shopId: null,
            shopName: null,
            discountType: 'fixed',
            discountValue: 100,
            eligibleSubtotalAmount: 800,
            discountAmount: 100,
            status: 'redeemed',
            reservedAt: yesterday,
            redeemedAt: yesterday,
            releasedAt: null,
            releaseReason: null,
          },
        ],
      }),
    );

    const overview = await getOverview('user-1');
    assert.equal(overview.available.length, 1);
    assert.equal(overview.used.length, 1);
    assert.equal(overview.expired.length, 1);
    assert.equal(overview.summary.totalSaved, 100);
    assert.equal(overview.summary.availableCount, 1);
    assert.equal(overview.summary.usedCount, 1);
    assert.equal(overview.summary.expiredCount, 1);
  });
});
