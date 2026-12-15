import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LOYALTY_SETTINGS,
  evaluateLoyaltyForCheckout,
  type LoyaltyAccount,
} from '../domain/entities/Loyalty.js';
import { createApplyReferralCode } from '../application/use-cases/LoyaltyUseCases.js';
import type { LoyaltyRepository } from '../application/ports/LoyaltyRepository.js';
import { ConflictError, ValidationError } from '../../../shared/errors/DomainErrors.js';

const mockAccount = (overrides: Partial<LoyaltyAccount> = {}): LoyaltyAccount => ({
  userId: 'user-1',
  referralCode: 'REF-USER1234',
  availablePoints: 300,
  pendingPoints: 0,
  lifetimeEarned: 600,
  lifetimeRedeemed: 100,
  tier: 'silver',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

describe('Phase 11 Part 2 - Loyalty Points & Referrals', () => {
  it('caps loyalty point redemption by maxRedemptionPercent and allocates via largest-remainder', () => {
    const result = evaluateLoyaltyForCheckout({
      account: mockAccount({ availablePoints: 1000 }),
      settings: {
        ...DEFAULT_LOYALTY_SETTINGS,
        minRedeemPoints: 50,
        maxRedemptionPercent: 50,
        pointValueInr: 1,
        pointsPer100Inr: 1,
      },
      postCouponItems: [
        { productId: 'prod-a', shopId: 'shop-1', postCouponSubtotal: 301 },
        { productId: 'prod-b', shopId: 'shop-2', postCouponSubtotal: 200 },
      ],
      redeemLoyaltyPoints: true,
    });

    // Total post-coupon = 501, 50% cap = floor(250.5) = 250 points = ₹250
    assert.equal(result.maxRedeemablePoints, 250);
    assert.equal(result.pointsToRedeem, 250);
    assert.equal(result.loyaltyDiscountAmount, 250);
    const allocSum = result.allocations.reduce((s, a) => s + a.allocatedDiscount, 0);
    assert.equal(allocSum, 250);
    // Net cash = 501 - 250 = 251 -> 2 pending earn points
    assert.equal(result.pointsEarnedPending, 2);
  });

  it('prevents self-referral, duplicate referral, and post-first-order referral attribution', async () => {
    const baseRepo: LoyaltyRepository = {
      ensureAccount: async (uid) => mockAccount({ userId: uid }),
      getSettings: async () => DEFAULT_LOYALTY_SETTINGS,
      updateSettings: async () => DEFAULT_LOYALTY_SETTINGS,
      getLedgerByUser: async () => [],
      getReferralsByReferrer: async () => [],
      getReferralByReferee: async () => null,
      findAccountByReferralCode: async () => mockAccount({ userId: 'user-ref', referralCode: 'REF-FRIEND99' }),
      hasActiveOrCompletedOrder: async () => false,
      createReferralAttribution: async (p) => ({
        id: 'ref-1',
        referrerUserId: p.referrerUserId,
        refereeUserId: p.refereeUserId,
        referralCodeUsed: p.referralCodeUsed,
        status: 'pending',
        qualifyingOrderId: null,
        referrerRewardPoints: 0,
        refereeRewardPoints: 0,
        qualifiedAt: null,
        rewardedAt: null,
        createdAt: new Date().toISOString(),
      }),
      adjustPointsAtomically: async () => mockAccount(),
      getAdminOverview: async () => ({} as any),
    };

    // Self referral
    const applySelf = createApplyReferralCode({
      ...baseRepo,
      findAccountByReferralCode: async () => mockAccount({ userId: 'user-1', referralCode: 'REF-SELF1234' }),
    });
    await assert.rejects(
      () => applySelf({ userId: 'user-1', referralCode: 'REF-SELF1234' }),
      (e: unknown) => e instanceof ValidationError,
    );

    // Already referred
    const applyDup = createApplyReferralCode({
      ...baseRepo,
      getReferralByReferee: async () => ({
        id: 'ref-existing',
        referrerUserId: 'user-ref',
        refereeUserId: 'user-1',
        referralCodeUsed: 'REF-FRIEND99',
        status: 'pending',
        qualifyingOrderId: null,
        referrerRewardPoints: 0,
        refereeRewardPoints: 0,
        qualifiedAt: null,
        rewardedAt: null,
        createdAt: new Date().toISOString(),
      }),
    });
    await assert.rejects(
      () => applyDup({ userId: 'user-1', referralCode: 'REF-FRIEND99' }),
      (e: unknown) => e instanceof ConflictError,
    );

    // Already placed an order
    const applyAfterOrder = createApplyReferralCode({
      ...baseRepo,
      hasActiveOrCompletedOrder: async () => true,
    });
    await assert.rejects(
      () => applyAfterOrder({ userId: 'user-1', referralCode: 'REF-FRIEND99' }),
      (e: unknown) => e instanceof ValidationError,
    );
  });
});
