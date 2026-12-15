import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeProductActiveOfferSummary,
  evaluateCartPromotions,
  type Promotion,
} from '../domain/entities/Promotion.js';

const basePromo = (overrides: Partial<Promotion>): Promotion => ({
  id: 'promo-1',
  title: 'Default Promo',
  slug: null,
  description: null,
  badgeText: null,
  promoType: 'product_offer',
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
  startsAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2027-12-31T23:59:59.000Z',
  isActive: true,
  bannerTitle: null,
  bannerSubtitle: null,
  bannerImageUrl: null,
  themeColor: null,
  createdBy: null,
  createdByRole: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('Phase 11 Part 2 - Promotions Domain Engine', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');

  it('picks the best Tier 1 item offer among flash sale, product offer (Buy X Get Y), and bulk discount', () => {
    const flashSale = basePromo({
      id: 'promo-flash',
      title: 'Midnight Flash 25%',
      promoType: 'flash_sale',
      targetType: 'products',
      discountType: 'percentage',
      discountValue: 25,
      productTargets: [
        { productId: 'prod-a', flashStockLimit: 10, flashSoldCount: 2 },
      ],
    });

    const bogoOffer = basePromo({
      id: 'promo-bogo',
      title: 'Buy 2 Get 1 Free',
      promoType: 'product_offer',
      targetType: 'products',
      discountType: 'buy_x_get_y',
      discountValue: null,
      buyQuantity: 2,
      getQuantity: 1,
      getDiscountPercent: 100,
      productTargets: [{ productId: 'prod-a', flashSoldCount: 0 }],
    });

    const bulkDiscount = basePromo({
      id: 'promo-bulk',
      title: 'Bulk Saver',
      promoType: 'bulk_discount',
      scope: 'shop',
      shopId: 'shop-1',
      fundedBy: 'seller',
      targetType: 'products',
      discountType: 'tiered',
      discountValue: null,
      productTargets: [{ productId: 'prod-a', flashSoldCount: 0 }],
      bulkTiers: [
        { minQuantity: 3, discountType: 'percentage', discountValue: 15 },
        { minQuantity: 5, discountType: 'percentage', discountValue: 40 },
      ],
    });

    // At qty 3: BOGO gives 1 free out of 3 (33% = ₹300 on ₹900), Flash gives 25% (₹225), Bulk gives 15% (₹135) -> BOGO wins!
    const resQty3 = evaluateCartPromotions(
      [flashSale, bogoOffer, bulkDiscount],
      [
        {
          productId: 'prod-a',
          shopId: 'shop-1',
          unitPrice: 300,
          discountPrice: null,
          quantity: 3,
        },
      ],
      { now },
    );

    assert.equal(resQty3.totalPromotionDiscount, 300);
    assert.equal(resQty3.itemAllocations[0].tier1PromoId, 'promo-bogo');

    // At qty 5: Bulk 40% = ₹600 on ₹1500, Flash 25% = ₹375, BOGO = ₹300 -> Bulk wins!
    const resQty5 = evaluateCartPromotions(
      [flashSale, bogoOffer, bulkDiscount],
      [
        {
          productId: 'prod-a',
          shopId: 'shop-1',
          unitPrice: 300,
          discountPrice: null,
          quantity: 5,
        },
      ],
      { now },
    );

    assert.equal(resQty5.totalPromotionDiscount, 600);
    assert.equal(resQty5.itemAllocations[0].tier1PromoId, 'promo-bulk');
    assert.equal(resQty5.sellerAbsorbedTotal, 600);
    assert.equal(resQty5.platformSubsidyTotal, 0);
  });

  it('respects flash sale stock limit and per-user quantity caps', () => {
    const flashSale = basePromo({
      id: 'promo-flash-cap',
      title: 'Limited Drop',
      promoType: 'flash_sale',
      targetType: 'products',
      discountType: 'percentage',
      discountValue: 50,
      maxQtyPerUser: 2,
      productTargets: [
        { productId: 'prod-1', flashStockLimit: 5, flashSoldCount: 4 },
      ],
    });

    // Requesting qty 2 exceeds remaining flash stock (1) -> does not apply
    const overStock = evaluateCartPromotions(
      [flashSale],
      [{ productId: 'prod-1', shopId: 'shop-1', unitPrice: 1000, discountPrice: null, quantity: 2 }],
      { now },
    );
    assert.equal(overStock.totalPromotionDiscount, 0);

    // Requesting qty 1 when user already bought 2 -> blocked by maxQtyPerUser
    const overUserCap = evaluateCartPromotions(
      [flashSale],
      [{ productId: 'prod-1', shopId: 'shop-1', unitPrice: 1000, discountPrice: null, quantity: 1 }],
      { now, userPromoQuantityMap: { 'promo-flash-cap:prod-1': 2 } },
    );
    assert.equal(overUserCap.totalPromotionDiscount, 0);

    // Valid qty 1 -> applies 50%
    const validRes = evaluateCartPromotions(
      [flashSale],
      [{ productId: 'prod-1', shopId: 'shop-1', unitPrice: 1000, discountPrice: null, quantity: 1 }],
      { now },
    );
    assert.equal(validRes.totalPromotionDiscount, 500);
  });

  it('applies Tier 2 Shop Promotion (seller-funded) and stackable Festival Campaign (platform-subsidized) with largest-remainder allocation', () => {
    const shopPromo = basePromo({
      id: 'promo-shop',
      title: 'Shop ₹100 Off',
      promoType: 'shop_promotion',
      scope: 'shop',
      shopId: 'shop-1',
      fundedBy: 'seller',
      targetType: 'all',
      discountType: 'fixed',
      discountValue: 100,
      minOrderValue: 500,
    });

    const festivalCampaign = basePromo({
      id: 'promo-fest',
      title: 'Diwali Festival 10%',
      promoType: 'festival_campaign',
      scope: 'platform',
      fundedBy: 'platform',
      targetType: 'all',
      discountType: 'percentage',
      discountValue: 10,
      isStackable: true,
    });

    const res = evaluateCartPromotions(
      [shopPromo, festivalCampaign],
      [
        { productId: 'prod-1', shopId: 'shop-1', unitPrice: 600, discountPrice: null, quantity: 1 },
        { productId: 'prod-2', shopId: 'shop-2', unitPrice: 400, discountPrice: null, quantity: 1 },
      ],
      { now },
    );

    // Shop 1: 600 - 100 = 500. Festival 10% on (500 + 400 = 900) = 90.
    // Total promo discount = 100 (seller) + 90 (platform) = 190
    assert.equal(res.totalPromotionDiscount, 190);
    assert.equal(res.sellerAbsorbedTotal, 100);
    assert.equal(res.platformSubsidyTotal, 90);
  });

  it('computes active product offer summary with flash sale, bulk tiers, and campaign badges', () => {
    const flash = basePromo({
      id: 'f-1',
      title: 'Flash 30% Off',
      promoType: 'flash_sale',
      targetType: 'products',
      discountType: 'percentage',
      discountValue: 30,
      productTargets: [{ productId: 'p-1', flashStockLimit: 20, flashSoldCount: 5 }],
    });
    const bulk = basePromo({
      id: 'b-1',
      title: 'Bulk Pack',
      promoType: 'bulk_discount',
      scope: 'shop',
      shopId: 's-1',
      fundedBy: 'seller',
      targetType: 'categories',
      categoryNames: ['Electronics'],
      discountType: 'tiered',
      discountValue: null,
      bulkTiers: [{ minQuantity: 3, discountType: 'percentage', discountValue: 10 }],
    });

    const summary = computeProductActiveOfferSummary(
      { id: 'p-1', shopId: 's-1', category: 'Electronics', price: 1000, discountPrice: null },
      [flash, bulk],
      now,
    );

    assert.equal(summary.bestOfferPrice, 700);
    assert.equal(summary.bestDiscountPercent, 30);
    assert.equal(summary.flashSale?.remainingStock, 15);
    assert.equal(summary.bulkTiers.length, 1);
    assert.equal(summary.bulkTiers[0].effectiveUnitPrice, 900);
  });
});
