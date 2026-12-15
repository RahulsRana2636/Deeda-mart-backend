export type LoyaltyTier = 'bronze' | 'silver' | 'gold' | 'platinum';

export type LoyaltyLedgerEntryType =
  | 'earn_pending'
  | 'earn_credited'
  | 'earn_voided'
  | 'redeem_reserve'
  | 'redeem_confirm'
  | 'redeem_refund'
  | 'referral_bonus'
  | 'admin_adjustment'
  | 'expiry_debit';

export type LoyaltyLedgerStatus = 'pending' | 'completed' | 'voided';
export type ReferralStatus = 'pending' | 'qualified' | 'rewarded' | 'voided';

export interface LoyaltySettings {
  isEnabled: boolean;
  pointsPer100Inr: number;
  pointValueInr: number;
  minRedeemPoints: number;
  maxRedemptionPercent: number;
  pointsExpiryDays: number | null;
  referralEnabled: boolean;
  referralMinOrderAmount: number;
  referrerRewardPoints: number;
  refereeRewardPoints: number;
  updatedAt?: string;
}

export interface LoyaltyAccount {
  userId: string;
  referralCode: string;
  availablePoints: number;
  pendingPoints: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  tier: LoyaltyTier;
  createdAt: string;
  updatedAt: string;
}

export interface LoyaltyLedgerEntry {
  id: string;
  userId: string;
  orderId: string | null;
  sellerOrderId: string | null;
  referralId: string | null;
  entryType: LoyaltyLedgerEntryType;
  pointsDelta: number;
  balanceAfter: number;
  inrValue: number;
  status: LoyaltyLedgerStatus;
  description: string;
  createdAt: string;
}

export interface ReferralRecord {
  id: string;
  referrerUserId: string;
  refereeUserId: string;
  refereeName?: string | null;
  refereeEmail?: string | null;
  referralCodeUsed: string;
  status: ReferralStatus;
  qualifyingOrderId: string | null;
  referrerRewardPoints: number;
  refereeRewardPoints: number;
  qualifiedAt: string | null;
  rewardedAt: string | null;
  createdAt: string;
}

export interface LoyaltyRedemptionPreview {
  isEnabled: boolean;
  availablePoints: number;
  pendingPoints: number;
  pointValueInr: number;
  minRedeemPoints: number;
  maxRedemptionPercent: number;
  maxRedeemablePoints: number;
  pointsToRedeem: number;
  loyaltyDiscountAmount: number;
  pointsEarnedPending: number;
  error?: string | null;
  allocations: Array<{
    productId: string;
    shopId: string;
    allocatedDiscount: number;
  }>;
}

export const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = {
  isEnabled: true,
  pointsPer100Inr: 1,
  pointValueInr: 1,
  minRedeemPoints: 50,
  maxRedemptionPercent: 50,
  pointsExpiryDays: 365,
  referralEnabled: true,
  referralMinOrderAmount: 499,
  referrerRewardPoints: 200,
  refereeRewardPoints: 100,
};

export function normalizeReferralCode(raw: string): string {
  return (raw || '').trim().toUpperCase();
}

export function isValidReferralCodeFormat(raw: string): boolean {
  return /^REF-[A-Z0-9]{4,16}$/.test(normalizeReferralCode(raw));
}

export function computeLoyaltyTier(lifetimeEarned: number): LoyaltyTier {
  if (lifetimeEarned >= 5000) return 'platinum';
  if (lifetimeEarned >= 2000) return 'gold';
  if (lifetimeEarned >= 500) return 'silver';
  return 'bronze';
}

export function evaluateLoyaltyForCheckout(params: {
  account: LoyaltyAccount;
  settings: LoyaltySettings;
  postCouponItems: Array<{ productId: string; shopId: string; postCouponSubtotal: number }>;
  redeemLoyaltyPoints: boolean;
  requestedPoints?: number | null;
}): LoyaltyRedemptionPreview {
  const { account, settings, postCouponItems, redeemLoyaltyPoints, requestedPoints } = params;
  const postCouponPayable = postCouponItems.reduce(
    (sum, it) => sum + Math.max(0, it.postCouponSubtotal),
    0,
  );

  const emptyAllocations = postCouponItems.map((it) => ({
    productId: it.productId,
    shopId: it.shopId,
    allocatedDiscount: 0,
  }));

  if (!settings.isEnabled) {
    return {
      isEnabled: false,
      availablePoints: account.availablePoints,
      pendingPoints: account.pendingPoints,
      pointValueInr: settings.pointValueInr,
      minRedeemPoints: settings.minRedeemPoints,
      maxRedemptionPercent: settings.maxRedemptionPercent,
      maxRedeemablePoints: 0,
      pointsToRedeem: 0,
      loyaltyDiscountAmount: 0,
      pointsEarnedPending: 0,
      allocations: emptyAllocations,
    };
  }

  const maxInrAllowed = Math.floor((postCouponPayable * settings.maxRedemptionPercent) / 100);
  const maxByOrderValue = Math.floor(maxInrAllowed / settings.pointValueInr);
  const maxRedeemablePoints = Math.max(0, Math.min(account.availablePoints, maxByOrderValue));

  let pointsToRedeem = 0;
  let error: string | null = null;

  if (redeemLoyaltyPoints && postCouponPayable > 0) {
    if (requestedPoints !== undefined && requestedPoints !== null) {
      if (requestedPoints < settings.minRedeemPoints) {
        error = `Minimum ${settings.minRedeemPoints} loyalty points are required to redeem.`;
      } else if (requestedPoints > account.availablePoints) {
        error = `Requested ${requestedPoints} points exceeds your available balance (${account.availablePoints}).`;
      } else {
        pointsToRedeem = Math.min(requestedPoints, maxByOrderValue);
      }
    } else if (maxRedeemablePoints >= settings.minRedeemPoints) {
      pointsToRedeem = maxRedeemablePoints;
    } else if (account.availablePoints < settings.minRedeemPoints) {
      error = `Minimum ${settings.minRedeemPoints} points required (you have ${account.availablePoints}).`;
    }
  }

  const loyaltyDiscountAmount = Math.min(
    postCouponPayable,
    Math.floor(pointsToRedeem * settings.pointValueInr),
  );

  // Largest-remainder allocation sorted by productId ASC matching SQL create_order_atomic
  let allocations = emptyAllocations;
  if (loyaltyDiscountAmount > 0 && postCouponPayable > 0) {
    const sorted = [...postCouponItems]
      .filter((it) => it.postCouponSubtotal > 0)
      .sort((a, b) => a.productId.localeCompare(b.productId));

    const staged = sorted.map((it) => {
      const exact = (loyaltyDiscountAmount * it.postCouponSubtotal) / postCouponPayable;
      const base = Math.min(it.postCouponSubtotal, Math.floor(exact));
      return {
        productId: it.productId,
        shopId: it.shopId,
        postCouponSubtotal: it.postCouponSubtotal,
        allocatedDiscount: base,
        remainder: exact - Math.floor(exact),
      };
    });

    const allocatedSum = staged.reduce((sum, s) => sum + s.allocatedDiscount, 0);
    let leftover = loyaltyDiscountAmount - allocatedSum;

    if (leftover > 0) {
      const byRemainder = [...staged]
        .filter((s) => s.allocatedDiscount < s.postCouponSubtotal)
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

    allocations = staged.map(({ productId, shopId, allocatedDiscount }) => ({
      productId,
      shopId,
      allocatedDiscount,
    }));
  }

  const netItemCash = Math.max(0, postCouponPayable - loyaltyDiscountAmount);
  const pointsEarnedPending =
    settings.pointsPer100Inr > 0
      ? Math.floor(netItemCash / 100) * settings.pointsPer100Inr
      : 0;

  return {
    isEnabled: true,
    availablePoints: account.availablePoints,
    pendingPoints: account.pendingPoints,
    pointValueInr: settings.pointValueInr,
    minRedeemPoints: settings.minRedeemPoints,
    maxRedemptionPercent: settings.maxRedemptionPercent,
    maxRedeemablePoints,
    pointsToRedeem,
    loyaltyDiscountAmount,
    pointsEarnedPending,
    ...(error ? { error } : {}),
    allocations,
  };
}
