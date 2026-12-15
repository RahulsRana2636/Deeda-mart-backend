export type CouponScope = 'platform' | 'shop';
export type CouponFundedBy = 'platform' | 'seller';
export type CouponDiscountType = 'fixed' | 'percentage';
export type CouponRedemptionStatus = 'reserved' | 'redeemed' | 'released';
export type CouponCreatorRole = 'admin' | 'shopkeeper';

export interface CouponAllowedUserSummary {
  userId: string;
  email: string;
  name: string | null;
}

export interface Coupon {
  id: string;
  code: string;
  title: string;
  description: string | null;
  scope: CouponScope;
  shopId: string | null;
  shopName?: string | null;
  fundedBy: CouponFundedBy;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  startsAt: string;
  expiresAt: string | null;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  usageCount: number;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  isActive: boolean;
  isPublic: boolean;
  createdBy: string | null;
  createdByRole: CouponCreatorRole;
  createdAt: string;
  updatedAt: string;
  allowedUsers?: CouponAllowedUserSummary[];
}

export interface CouponRedemption {
  id: string;
  couponId: string;
  orderId: string;
  orderNumber?: string | null;
  userId: string;
  userEmail?: string | null;
  userName?: string | null;
  couponCodeSnapshot: string;
  scopeSnapshot: CouponScope;
  fundedBySnapshot: CouponFundedBy;
  shopIdSnapshot: string | null;
  discountTypeSnapshot: CouponDiscountType;
  discountValueSnapshot: number;
  eligibleSubtotalAmount: number;
  discountAmount: number;
  status: CouponRedemptionStatus;
  reservedAt: string;
  redeemedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  createdAt: string;
}

export interface OrderCouponSnapshot {
  couponId: string;
  code: string;
  title: string;
  scope: CouponScope;
  fundedBy: CouponFundedBy;
  shopId: string | null;
  shopName: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  eligibleSubtotal: number;
  discountAmount: number;
  appliedAt: string;
}

export interface SellerOrderCouponSnapshot {
  couponId: string;
  code: string;
  title: string;
  scope: CouponScope;
  fundedBy: CouponFundedBy;
  couponDiscountAllocated: number;
  platformSubsidy: number;
  sellerAbsorbedDiscount: number;
}

export interface CouponEvaluationCartItem {
  productId: string;
  shopId: string;
  shopName?: string | null;
  unitPrice: number;
  discountPrice: number | null;
  quantity: number;
  overrideSellingSubtotal?: number;
  excludeFromCoupon?: boolean;
}

export interface CouponItemAllocation {
  productId: string;
  shopId: string;
  sellingSubtotal: number;
  allocatedDiscount: number;
}

export type CouponFailureCode =
  | 'COUPON_NOT_FOUND'
  | 'COUPON_INACTIVE'
  | 'COUPON_NOT_STARTED'
  | 'COUPON_EXPIRED'
  | 'COUPON_NOT_ELIGIBLE_USER'
  | 'COUPON_FIRST_ORDER_ONLY'
  | 'COUPON_USAGE_LIMIT_REACHED'
  | 'COUPON_USER_LIMIT_REACHED'
  | 'COUPON_NO_ELIGIBLE_ITEMS'
  | 'COUPON_MIN_ORDER_NOT_MET'
  | 'COUPON_ZERO_DISCOUNT';

export interface CouponEvaluationContext {
  userId: string;
  items: CouponEvaluationCartItem[];
  hasPriorActiveOrder: boolean;
  userRedemptionCount: number;
  isUserAllowed: boolean;
  now?: Date;
}

export interface CouponEvaluationResult {
  eligible: boolean;
  failureCode?: CouponFailureCode;
  failureMessage?: string;
  shortfallAmount?: number;
  eligibleSubtotal: number;
  discountAmount: number;
  allocations: CouponItemAllocation[];
}

export const COUPON_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;

export function normalizeCouponCode(raw: string): string {
  return (raw || '').trim().toUpperCase();
}

export function isValidCouponCode(code: string): boolean {
  return COUPON_CODE_REGEX.test(normalizeCouponCode(code));
}

export function computeItemSellingSubtotal(item: CouponEvaluationCartItem): number {
  if (item.overrideSellingSubtotal !== undefined && item.overrideSellingSubtotal !== null) {
    return Math.max(0, Math.round(Number(item.overrideSellingSubtotal)));
  }

  const unitPrice = Math.round(Number(item.unitPrice));
  const hasDiscountPrice =
    item.discountPrice !== null &&
    item.discountPrice !== undefined &&
    Number(item.discountPrice) > 0 &&
    Number(item.discountPrice) < Number(item.unitPrice);

  const productDiscount = hasDiscountPrice
    ? Math.round(Number(item.unitPrice) - Number(item.discountPrice)) * item.quantity
    : 0;

  return Math.max(0, unitPrice * item.quantity - productDiscount);
}

/**
 * Deterministic largest-remainder allocation of coupon discount across eligible items
 * sorted by `productId ASC`. Matches SQL `create_order_atomic` integer-rupee math.
 */
export function allocateCouponDiscountAcrossItems(
  eligibleItems: Array<{ productId: string; shopId: string; sellingSubtotal: number }>,
  totalDiscount: number,
  eligibleSubtotal: number,
): CouponItemAllocation[] {
  if (totalDiscount <= 0 || eligibleSubtotal <= 0 || eligibleItems.length === 0) {
    return eligibleItems.map((it) => ({
      productId: it.productId,
      shopId: it.shopId,
      sellingSubtotal: it.sellingSubtotal,
      allocatedDiscount: 0,
    }));
  }

  const sorted = [...eligibleItems].sort((a, b) => a.productId.localeCompare(b.productId));
  const staged = sorted.map((it) => {
    const exact = (totalDiscount * it.sellingSubtotal) / eligibleSubtotal;
    const base = Math.min(it.sellingSubtotal, Math.floor(exact));
    return {
      productId: it.productId,
      shopId: it.shopId,
      sellingSubtotal: it.sellingSubtotal,
      allocatedDiscount: base,
      remainder: exact - Math.floor(exact),
    };
  });

  const allocatedSum = staged.reduce((sum, item) => sum + item.allocatedDiscount, 0);
  let leftover = totalDiscount - allocatedSum;

  if (leftover > 0) {
    const byRemainder = [...staged]
      .filter((it) => it.allocatedDiscount < it.sellingSubtotal)
      .sort((a, b) => {
        if (b.remainder !== a.remainder) return b.remainder - a.remainder;
        return a.productId.localeCompare(b.productId);
      });

    for (const target of byRemainder) {
      if (leftover <= 0) break;
      target.allocatedDiscount += 1;
      leftover -= 1;
    }
  }

  return staged.map(({ productId, shopId, sellingSubtotal, allocatedDiscount }) => ({
    productId,
    shopId,
    sellingSubtotal,
    allocatedDiscount,
  }));
}

/**
 * Authoritative pure coupon evaluation matching PostgreSQL `create_order_atomic`.
 */
export function evaluateCouponDiscount(
  coupon: Coupon,
  context: CouponEvaluationContext,
): CouponEvaluationResult {
  const now = context.now ?? new Date();

  const normalizedItems = context.items
    .filter((item) => !item.excludeFromCoupon)
    .map((item) => ({
      productId: item.productId,
      shopId: item.shopId,
      sellingSubtotal: computeItemSellingSubtotal(item),
    }));

  const eligibleItems =
    coupon.scope === 'shop'
      ? normalizedItems.filter((it) => it.shopId === coupon.shopId)
      : normalizedItems;

  const eligibleSubtotal = eligibleItems.reduce((sum, it) => sum + it.sellingSubtotal, 0);

  const fail = (
    failureCode: CouponFailureCode,
    failureMessage: string,
    shortfallAmount?: number,
  ): CouponEvaluationResult => ({
    eligible: false,
    failureCode,
    failureMessage,
    ...(shortfallAmount !== undefined ? { shortfallAmount } : {}),
    eligibleSubtotal,
    discountAmount: 0,
    allocations: [],
  });

  if (!coupon.isActive) {
    return fail('COUPON_INACTIVE', `Coupon "${coupon.code}" is currently inactive.`);
  }

  if (now.getTime() < Date.parse(coupon.startsAt)) {
    return fail('COUPON_NOT_STARTED', `Coupon "${coupon.code}" is not active yet.`);
  }

  if (coupon.expiresAt && now.getTime() > Date.parse(coupon.expiresAt)) {
    return fail('COUPON_EXPIRED', `Coupon "${coupon.code}" has expired.`);
  }

  if (coupon.isUserSpecific && !context.isUserAllowed) {
    return fail(
      'COUPON_NOT_ELIGIBLE_USER',
      `Coupon "${coupon.code}" is not assigned to your account.`,
    );
  }

  if (coupon.firstOrderOnly && context.hasPriorActiveOrder) {
    return fail(
      'COUPON_FIRST_ORDER_ONLY',
      `Coupon "${coupon.code}" is valid on your first order only.`,
    );
  }

  if (coupon.usageLimitTotal !== null && coupon.usageCount >= coupon.usageLimitTotal) {
    return fail(
      'COUPON_USAGE_LIMIT_REACHED',
      `Coupon "${coupon.code}" has reached its maximum redemption limit.`,
    );
  }

  if (
    coupon.usageLimitPerUser !== null &&
    context.userRedemptionCount >= coupon.usageLimitPerUser
  ) {
    return fail(
      'COUPON_USER_LIMIT_REACHED',
      `You have already used coupon "${coupon.code}" the maximum number of times.`,
    );
  }

  if (eligibleItems.length === 0 || eligibleSubtotal <= 0) {
    const shopLabel = coupon.shopName || 'the selected shop';
    return fail(
      'COUPON_NO_ELIGIBLE_ITEMS',
      coupon.scope === 'shop'
        ? `Coupon "${coupon.code}" is only valid on items from ${shopLabel}.`
        : `No eligible items found in your cart for coupon "${coupon.code}".`,
    );
  }

  if (eligibleSubtotal < coupon.minOrderValue) {
    const shortfall = coupon.minOrderValue - eligibleSubtotal;
    return fail(
      'COUPON_MIN_ORDER_NOT_MET',
      `Add ₹${shortfall.toLocaleString('en-IN')} more${coupon.scope === 'shop' && coupon.shopName ? ` from ${coupon.shopName}` : ''} to reach the ₹${coupon.minOrderValue.toLocaleString('en-IN')} minimum order value.`,
      shortfall,
    );
  }

  let rawDiscount: number;
  if (coupon.discountType === 'fixed') {
    rawDiscount = Math.round(coupon.discountValue);
  } else {
    rawDiscount = Math.round((eligibleSubtotal * coupon.discountValue) / 100);
    if (coupon.maxDiscountAmount !== null && coupon.maxDiscountAmount > 0) {
      rawDiscount = Math.min(rawDiscount, coupon.maxDiscountAmount);
    }
  }

  const discountAmount = Math.max(0, Math.min(rawDiscount, eligibleSubtotal));

  if (discountAmount <= 0) {
    return fail(
      'COUPON_ZERO_DISCOUNT',
      `Coupon "${coupon.code}" does not yield a discount on the current items.`,
    );
  }

  const allocations = allocateCouponDiscountAcrossItems(
    eligibleItems,
    discountAmount,
    eligibleSubtotal,
  );

  return {
    eligible: true,
    eligibleSubtotal,
    discountAmount,
    allocations,
  };
}
