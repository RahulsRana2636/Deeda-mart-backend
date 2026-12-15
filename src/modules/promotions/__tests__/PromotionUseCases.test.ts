import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createCreatePromotion,
  createDeletePromotion,
} from '../application/use-cases/PromotionManagementUseCases.js';
import type { PromotionRepository } from '../application/ports/PromotionRepository.js';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';

function createMockRepo(overrides: Partial<PromotionRepository> = {}): PromotionRepository {
  return {
    create: async (r) => ({
      id: 'promo-created',
      ...r,
      productTargets: r.productTargets.map((pt) => ({
        ...pt,
        flashSoldCount: 0,
      })),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    update: async () => {
      throw new Error('not implemented');
    },
    toggleStatus: async () => {
      throw new Error('not implemented');
    },
    delete: async () => {},
    findById: async () => null,
    list: async () => ({
      promotions: [],
      summary: { total: 0, active: 0, scheduled: 0, expired: 0, inactive: 0 },
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 1,
    }),
    findCurrentlyActivePromotions: async () => [],
    findActiveFlashSaleProducts: async () => [],
    getUserPromoAppliedQuantityMap: async () => ({}),
    hasOrderPromotionsForPromotion: async () => false,
    isShopOwnedByUser: async () => true,
    getShopIdsOwnedByUser: async () => ['shop-1'],
    verifyProductsBelongToShop: async () => true,
    ...overrides,
  };
}

describe('Phase 11 Part 2 - Promotion Management Use Cases RBAC & Validation', () => {
  it('blocks shopkeeper from creating festival campaigns', async () => {
    const createPromo = createCreatePromotion(createMockRepo());
    await assert.rejects(
      () =>
        createPromo({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          title: 'Diwali Sale',
          promoType: 'festival_campaign',
          scope: 'platform',
          targetType: 'all',
          discountType: 'percentage',
          discountValue: 15,
        }),
      (err: unknown) => err instanceof ForbiddenError,
    );
  });

  it('auto-assigns seller funding and owned shop for shopkeeper shop promotions', async () => {
    const createPromo = createCreatePromotion(createMockRepo());
    const created = await createPromo({
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
      title: 'Shop Weekend 10% Off',
      promoType: 'shop_promotion',
      scope: 'shop',
      targetType: 'all',
      discountType: 'percentage',
      discountValue: 10,
      minOrderValue: 499,
    });

    assert.equal(created.scope, 'shop');
    assert.equal(created.shopId, 'shop-1');
    assert.equal(created.fundedBy, 'seller');
  });

  it('validates bulk discount tiers require unique minQuantity >= 2', async () => {
    const createPromo = createCreatePromotion(createMockRepo());
    await assert.rejects(
      () =>
        createPromo({
          actorId: 'admin-1',
          actorRole: 'admin',
          title: 'Invalid Bulk',
          promoType: 'bulk_discount',
          scope: 'platform',
          targetType: 'all',
          discountType: 'tiered',
          bulkTiers: [
            { minQuantity: 3, discountType: 'percentage', discountValue: 5 },
            { minQuantity: 3, discountType: 'percentage', discountValue: 10 },
          ],
        }),
      (err: unknown) => err instanceof ValidationError,
    );
  });

  it('prevents deleting promotions already referenced in order_promotions', async () => {
    const deletePromo = createDeletePromotion(
      createMockRepo({
        findById: async () => ({
          id: 'promo-used',
          title: 'Used Promo',
          slug: null,
          description: null,
          badgeText: null,
          promoType: 'festival_campaign',
          scope: 'platform',
          shopId: null,
          fundedBy: 'platform',
          targetType: 'all',
          discountType: 'percentage',
          discountValue: 10,
          minOrderValue: 0,
          maxDiscountAmount: null,
          buyQuantity: null,
          getQuantity: null,
          getDiscountPercent: null,
          maxQtyPerUser: null,
          isStackable: false,
          allowCouponStacking: true,
          priority: 100,
          startsAt: new Date().toISOString(),
          expiresAt: null,
          isActive: true,
          bannerTitle: null,
          bannerSubtitle: null,
          bannerImageUrl: null,
          themeColor: null,
          createdBy: 'admin-1',
          createdByRole: 'admin',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        hasOrderPromotionsForPromotion: async () => true,
      }),
    );

    await assert.rejects(
      () =>
        deletePromo({
          actorId: 'admin-1',
          actorRole: 'admin',
          promotionId: 'promo-used',
        }),
      (err: unknown) => err instanceof ConflictError,
    );
  });
});
