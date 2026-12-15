import type { CouponRepository } from '../ports/CouponRepository.js';
import type {
  AppliedCouponPreviewDTO,
  CustomerExpiredCouponDTO,
  EligibleCouponDTO,
  MyCouponsOverviewDTO,
  ValidateCouponInputDTO,
} from '../dto/CouponDTO.js';
import {
  evaluateCouponDiscount,
  isValidCouponCode,
  normalizeCouponCode,
  type CouponEvaluationCartItem,
} from '../../domain/entities/Coupon.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export const createValidateCoupon = (couponRepository: CouponRepository) => {
  return async (
    input: ValidateCouponInputDTO & { cartItems?: CouponEvaluationCartItem[] },
  ): Promise<AppliedCouponPreviewDTO> => {
    if (!input.userId || !input.userId.trim()) {
      throw new UnauthorizedError('Authentication required to validate coupon');
    }

    const normalizedCode = normalizeCouponCode(input.code);
    if (!isValidCouponCode(normalizedCode)) {
      throw new ValidationError('Invalid coupon code format');
    }

    const coupon = await couponRepository.findByCode(normalizedCode);
    if (!coupon) {
      throw new NotFoundError(`Coupon "${normalizedCode}" was not found`);
    }

    const items =
      input.cartItems ??
      (await couponRepository.getCartItemsForCouponEvaluation(input.userId));

    if (!items || items.length === 0) {
      throw new ValidationError('Add items to your cart before applying a coupon');
    }

    const signals = await couponRepository.getUserEvaluationSignals(input.userId, [
      coupon.id,
    ]);

    const evaluation = evaluateCouponDiscount(coupon, {
      userId: input.userId,
      items,
      hasPriorActiveOrder: signals.hasPriorActiveOrder,
      userRedemptionCount: signals.redemptionCountsByCoupon[coupon.id] ?? 0,
      isUserAllowed: signals.allowedCouponIds.has(coupon.id),
    });

    if (!evaluation.eligible) {
      throw new ValidationError(
        evaluation.failureMessage || `Coupon "${coupon.code}" cannot be applied`,
        {
          failureCode: evaluation.failureCode,
          shortfallAmount: evaluation.shortfallAmount,
        },
      );
    }

    return {
      couponId: coupon.id,
      code: coupon.code,
      title: coupon.title,
      description: coupon.description,
      scope: coupon.scope,
      fundedBy: coupon.fundedBy,
      shopId: coupon.shopId,
      shopName: coupon.shopName ?? null,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      minOrderValue: coupon.minOrderValue,
      maxDiscountAmount: coupon.maxDiscountAmount,
      firstOrderOnly: coupon.firstOrderOnly,
      isUserSpecific: coupon.isUserSpecific,
      eligibleSubtotal: evaluation.eligibleSubtotal,
      discountAmount: evaluation.discountAmount,
      allocations: evaluation.allocations,
    };
  };
};

export const createGetEligibleCouponsForUser = (couponRepository: CouponRepository) => {
  return async (userId: string): Promise<EligibleCouponDTO[]> => {
    if (!userId || !userId.trim()) {
      throw new UnauthorizedError('Authentication required to view available coupons');
    }

    const items = await couponRepository.getCartItemsForCouponEvaluation(userId);
    const shopIds = Array.from(new Set(items.map((it) => it.shopId).filter(Boolean)));

    const candidates = await couponRepository.findCandidateCouponsForUser(userId, shopIds);
    if (candidates.length === 0) {
      return [];
    }

    const couponIds = candidates.map((c) => c.id);
    const signals = await couponRepository.getUserEvaluationSignals(userId, couponIds);

    const results: EligibleCouponDTO[] = [];

    for (const coupon of candidates) {
      // Hide user-specific coupons unless assigned to this user
      if (coupon.isUserSpecific && !signals.allowedCouponIds.has(coupon.id)) {
        continue;
      }

      // Hide coupons already exhausted globally or by this user
      if (coupon.usageLimitTotal !== null && coupon.usageCount >= coupon.usageLimitTotal) {
        continue;
      }
      const userUsedCount = signals.redemptionCountsByCoupon[coupon.id] ?? 0;
      if (coupon.usageLimitPerUser !== null && userUsedCount >= coupon.usageLimitPerUser) {
        continue;
      }

      const evalResult = evaluateCouponDiscount(coupon, {
        userId,
        items,
        hasPriorActiveOrder: signals.hasPriorActiveOrder,
        userRedemptionCount: userUsedCount,
        isUserAllowed: signals.allowedCouponIds.has(coupon.id),
      });

      // Skip coupons whose first-order rule or shop scope completely mismatches unless cart is empty
      if (items.length > 0 && evalResult.failureCode === 'COUPON_NO_ELIGIBLE_ITEMS') {
        continue;
      }
      if (evalResult.failureCode === 'COUPON_FIRST_ORDER_ONLY') {
        continue;
      }

      results.push({
        couponId: coupon.id,
        code: coupon.code,
        title: coupon.title,
        description: coupon.description,
        scope: coupon.scope,
        fundedBy: coupon.fundedBy,
        shopId: coupon.shopId,
        shopName: coupon.shopName ?? null,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        minOrderValue: coupon.minOrderValue,
        maxDiscountAmount: coupon.maxDiscountAmount,
        startsAt: coupon.startsAt,
        expiresAt: coupon.expiresAt,
        firstOrderOnly: coupon.firstOrderOnly,
        isUserSpecific: coupon.isUserSpecific,
        usageLimitPerUser: coupon.usageLimitPerUser,
        isEligible: evalResult.eligible,
        estimatedDiscount: evalResult.discountAmount,
        ...(evalResult.shortfallAmount !== undefined
          ? { shortfallAmount: evalResult.shortfallAmount }
          : {}),
        ...(evalResult.failureMessage
          ? { ineligibilityReason: evalResult.failureMessage }
          : {}),
        ...(evalResult.failureCode ? { failureCode: evalResult.failureCode } : {}),
      });
    }

    // Eligible first (highest savings first), then ineligible (smallest shortfall first)
    results.sort((a, b) => {
      if (a.isEligible !== b.isEligible) {
        return a.isEligible ? -1 : 1;
      }
      if (a.isEligible && b.isEligible) {
        return b.estimatedDiscount - a.estimatedDiscount;
      }
      return (a.shortfallAmount ?? Number.MAX_SAFE_INTEGER) -
        (b.shortfallAmount ?? Number.MAX_SAFE_INTEGER);
    });

    return results;
  };
};

export const createGetMyCouponsOverview = (couponRepository: CouponRepository) => {
  return async (userId: string): Promise<MyCouponsOverviewDTO> => {
    if (!userId || !userId.trim()) {
      throw new UnauthorizedError('Authentication required to view your coupons');
    }

    const [items, candidates, expiredRaw, used] = await Promise.all([
      couponRepository.getCartItemsForCouponEvaluation(userId),
      // Pass [] for shopIds so customers see all active public + assigned shop/platform coupons
      couponRepository.findCandidateCouponsForUser(userId, []),
      couponRepository.findExpiredCouponsForUser(userId),
      couponRepository.listUserCouponRedemptions(userId),
    ]);

    const allCouponIds = Array.from(
      new Set([...candidates.map((c) => c.id), ...expiredRaw.map((c) => c.id)]),
    );
    const signals = await couponRepository.getUserEvaluationSignals(userId, allCouponIds);

    const available: EligibleCouponDTO[] = [];
    for (const coupon of candidates) {
      if (coupon.isUserSpecific && !signals.allowedCouponIds.has(coupon.id)) {
        continue;
      }
      if (coupon.usageLimitTotal !== null && coupon.usageCount >= coupon.usageLimitTotal) {
        continue;
      }
      const userUsedCount = signals.redemptionCountsByCoupon[coupon.id] ?? 0;
      if (coupon.usageLimitPerUser !== null && userUsedCount >= coupon.usageLimitPerUser) {
        continue;
      }
      if (coupon.firstOrderOnly && signals.hasPriorActiveOrder) {
        continue;
      }

      const evalResult = evaluateCouponDiscount(coupon, {
        userId,
        items,
        hasPriorActiveOrder: signals.hasPriorActiveOrder,
        userRedemptionCount: userUsedCount,
        isUserAllowed: signals.allowedCouponIds.has(coupon.id),
      });

      available.push({
        couponId: coupon.id,
        code: coupon.code,
        title: coupon.title,
        description: coupon.description,
        scope: coupon.scope,
        fundedBy: coupon.fundedBy,
        shopId: coupon.shopId,
        shopName: coupon.shopName ?? null,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        minOrderValue: coupon.minOrderValue,
        maxDiscountAmount: coupon.maxDiscountAmount,
        startsAt: coupon.startsAt,
        expiresAt: coupon.expiresAt,
        firstOrderOnly: coupon.firstOrderOnly,
        isUserSpecific: coupon.isUserSpecific,
        usageLimitPerUser: coupon.usageLimitPerUser,
        isEligible: evalResult.eligible,
        estimatedDiscount: evalResult.discountAmount,
        ...(evalResult.shortfallAmount !== undefined
          ? { shortfallAmount: evalResult.shortfallAmount }
          : {}),
        ...(evalResult.failureMessage
          ? { ineligibilityReason: evalResult.failureMessage }
          : {}),
        ...(evalResult.failureCode ? { failureCode: evalResult.failureCode } : {}),
      });
    }

    available.sort((a, b) => {
      if (a.isEligible !== b.isEligible) return a.isEligible ? -1 : 1;
      if (a.isEligible && b.isEligible) return b.estimatedDiscount - a.estimatedDiscount;
      return (a.shortfallAmount ?? Number.MAX_SAFE_INTEGER) -
        (b.shortfallAmount ?? Number.MAX_SAFE_INTEGER);
    });

    const expired: CustomerExpiredCouponDTO[] = expiredRaw
      .filter((c) => !c.isUserSpecific || signals.allowedCouponIds.has(c.id))
      .map((c) => ({
        couponId: c.id,
        code: c.code,
        title: c.title,
        description: c.description,
        scope: c.scope,
        shopId: c.shopId,
        shopName: c.shopName ?? null,
        discountType: c.discountType,
        discountValue: c.discountValue,
        minOrderValue: c.minOrderValue,
        maxDiscountAmount: c.maxDiscountAmount,
        firstOrderOnly: c.firstOrderOnly,
        isUserSpecific: c.isUserSpecific,
        startsAt: c.startsAt,
        expiresAt: c.expiresAt!,
        userRedemptionCount: signals.redemptionCountsByCoupon[c.id] ?? 0,
      }));

    const totalSaved = used
      .filter((r) => r.status === 'redeemed' || r.status === 'reserved')
      .reduce((sum, r) => sum + r.discountAmount, 0);

    return {
      available,
      used,
      expired,
      summary: {
        availableCount: available.length,
        usedCount: used.filter((r) => r.status !== 'released').length,
        expiredCount: expired.length,
        totalSaved,
      },
    };
  };
};
