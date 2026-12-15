import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateCouponDiscountAcrossItems,
  evaluateCouponDiscount,
  isValidCouponCode,
  normalizeCouponCode,
  type Coupon,
  type CouponEvaluationCartItem,
} from '../domain/entities/Coupon.js';

function makeCoupon(overrides: Partial<Coupon> = {}): Coupon {
  return {
    id: 'cpn-1',
    code: 'SAVE20',
    title: 'Save 20%',
    description: null,
    scope: 'platform',
    shopId: null,
    shopName: null,
    fundedBy: 'platform',
    discountType: 'percentage',
    discountValue: 20,
    minOrderValue: 0,
    maxDiscountAmount: null,
    startsAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    usageLimitTotal: null,
    usageLimitPerUser: null,
    usageCount: 0,
    firstOrderOnly: false,
    isUserSpecific: false,
    isActive: true,
    isPublic: true,
    createdBy: 'admin-1',
    createdByRole: 'admin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const sampleItems: CouponEvaluationCartItem[] = [
  {
    productId: 'prod-a',
    shopId: 'shop-1',
    shopName: 'Alpha Store',
    unitPrice: 1000,
    discountPrice: 800,
    quantity: 1,
  },
  {
    productId: 'prod-b',
    shopId: 'shop-2',
    shopName: 'Beta Store',
    unitPrice: 500,
    discountPrice: null,
    quantity: 2,
  },
];

describe('Phase 11: Coupon Domain Rules & Proportional Allocation', () => {
  it('normalizes and validates coupon codes', () => {
    assert.equal(normalizeCouponCode('  welcome_20 '), 'WELCOME_20');
    assert.equal(isValidCouponCode('SAVE-100'), true);
    assert.equal(isValidCouponCode('ab'), false);
    assert.equal(isValidCouponCode('BAD CODE!'), false);
  });

  it('applies fixed amount discount capped at eligible subtotal', () => {
    const coupon = makeCoupon({
      discountType: 'fixed',
      discountValue: 300,
    });
    const res = evaluateCouponDiscount(coupon, {
      userId: 'user-1',
      items: sampleItems, // selling subtotal = 800 + 1000 = 1800
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });

    assert.equal(res.eligible, true);
    assert.equal(res.eligibleSubtotal, 1800);
    assert.equal(res.discountAmount, 300);
    assert.equal(
      res.allocations.reduce((s, a) => s + a.allocatedDiscount, 0),
      300,
    );
  });

  it('applies percentage discount with maximum discount cap', () => {
    const coupon = makeCoupon({
      discountType: 'percentage',
      discountValue: 25,
      maxDiscountAmount: 250,
    });
    const res = evaluateCouponDiscount(coupon, {
      userId: 'user-1',
      items: sampleItems, // 25% of 1800 = 450 -> capped at 250
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });

    assert.equal(res.eligible, true);
    assert.equal(res.discountAmount, 250);
    assert.equal(
      res.allocations.reduce((s, a) => s + a.allocatedDiscount, 0),
      250,
    );
  });

  it('enforces minimum order value and computes shortfall', () => {
    const coupon = makeCoupon({ minOrderValue: 2000 });
    const res = evaluateCouponDiscount(coupon, {
      userId: 'user-1',
      items: sampleItems, // 1800 < 2000
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });

    assert.equal(res.eligible, false);
    assert.equal(res.failureCode, 'COUPON_MIN_ORDER_NOT_MET');
    assert.equal(res.shortfallAmount, 200);
  });

  it('enforces start date and expiry date', () => {
    const coupon = makeCoupon({
      startsAt: '2026-05-01T00:00:00.000Z',
      expiresAt: '2026-05-10T00:00:00.000Z',
    });

    const tooEarly = evaluateCouponDiscount(coupon, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-04-20T00:00:00.000Z'),
    });
    assert.equal(tooEarly.eligible, false);
    assert.equal(tooEarly.failureCode, 'COUPON_NOT_STARTED');

    const expired = evaluateCouponDiscount(coupon, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-05-11T00:00:00.000Z'),
    });
    assert.equal(expired.eligible, false);
    assert.equal(expired.failureCode, 'COUPON_EXPIRED');
  });

  it('enforces global and per-user usage limits', () => {
    const globalExhausted = makeCoupon({ usageLimitTotal: 10, usageCount: 10 });
    const res1 = evaluateCouponDiscount(globalExhausted, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    assert.equal(res1.failureCode, 'COUPON_USAGE_LIMIT_REACHED');

    const userExhausted = makeCoupon({ usageLimitPerUser: 1 });
    const res2 = evaluateCouponDiscount(userExhausted, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: false,
      userRedemptionCount: 1,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    assert.equal(res2.failureCode, 'COUPON_USER_LIMIT_REACHED');
  });

  it('enforces user-specific allowlist and first-order rules', () => {
    const vip = makeCoupon({ isUserSpecific: true });
    const vipDenied = evaluateCouponDiscount(vip, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    assert.equal(vipDenied.failureCode, 'COUPON_NOT_ELIGIBLE_USER');

    const firstOrder = makeCoupon({ firstOrderOnly: true });
    const repeatUser = evaluateCouponDiscount(firstOrder, {
      userId: 'user-1',
      items: sampleItems,
      hasPriorActiveOrder: true,
      userRedemptionCount: 0,
      isUserAllowed: true,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    assert.equal(repeatUser.failureCode, 'COUPON_FIRST_ORDER_ONLY');
  });

  it('scopes shop-specific coupons strictly to matching shop items', () => {
    const shopCoupon = makeCoupon({
      scope: 'shop',
      shopId: 'shop-1',
      shopName: 'Alpha Store',
      fundedBy: 'seller',
      discountType: 'percentage',
      discountValue: 10,
    });

    const res = evaluateCouponDiscount(shopCoupon, {
      userId: 'user-1',
      items: sampleItems, // shop-1 subtotal is 800, shop-2 is 1000
      hasPriorActiveOrder: false,
      userRedemptionCount: 0,
      isUserAllowed: false,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });

    assert.equal(res.eligible, true);
    assert.equal(res.eligibleSubtotal, 800);
    assert.equal(res.discountAmount, 80);
    assert.equal(res.allocations.length, 1);
    assert.equal(res.allocations[0].shopId, 'shop-1');

    const noMatch = evaluateCouponDiscount(
      makeCoupon({ scope: 'shop', shopId: 'shop-999', shopName: 'Other Shop', fundedBy: 'seller' }),
      {
        userId: 'user-1',
        items: sampleItems,
        hasPriorActiveOrder: false,
        userRedemptionCount: 0,
        isUserAllowed: false,
        now: new Date('2026-06-01T00:00:00.000Z'),
      },
    );
    assert.equal(noMatch.failureCode, 'COUPON_NO_ELIGIBLE_ITEMS');
  });

  it('allocates odd rupee discounts across items without rounding drift', () => {
    const allocations = allocateCouponDiscountAcrossItems(
      [
        { productId: 'p1', shopId: 's1', sellingSubtotal: 100 },
        { productId: 'p2', shopId: 's1', sellingSubtotal: 100 },
        { productId: 'p3', shopId: 's2', sellingSubtotal: 100 },
      ],
      10,
      300,
    );

    const totalAllocated = allocations.reduce((s, a) => s + a.allocatedDiscount, 0);
    assert.equal(totalAllocated, 10);
    assert.deepEqual(
      allocations.map((a) => a.allocatedDiscount),
      [4, 3, 3],
    );
  });
});
