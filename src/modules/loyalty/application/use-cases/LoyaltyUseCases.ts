import type { LoyaltyRepository } from '../ports/LoyaltyRepository.js';
import type {
  AdminAdjustLoyaltyPointsInputDTO,
  AdminLoyaltyOverviewDTO,
  MyLoyaltyOverviewDTO,
  UpdateLoyaltySettingsInputDTO,
} from '../dto/LoyaltyDTO.js';
import {
  evaluateLoyaltyForCheckout,
  isValidReferralCodeFormat,
  normalizeReferralCode,
  type LoyaltyAccount,
  type LoyaltyRedemptionPreview,
  type LoyaltySettings,
  type ReferralRecord,
} from '../../domain/entities/Loyalty.js';
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export const createGetMyLoyaltyOverview = (loyaltyRepository: LoyaltyRepository) => {
  return async (userId: string): Promise<MyLoyaltyOverviewDTO> => {
    if (!userId || !userId.trim()) {
      throw new UnauthorizedError('Authentication required');
    }

    const [account, settings, referrals, referredBy, ledger] = await Promise.all([
      loyaltyRepository.ensureAccount(userId),
      loyaltyRepository.getSettings(),
      loyaltyRepository.getReferralsByReferrer(userId),
      loyaltyRepository.getReferralByReferee(userId),
      loyaltyRepository.getLedgerByUser(userId, 50),
    ]);

    const rewardedCount = referrals.filter((r) => r.status === 'rewarded').length;
    const pendingCount = referrals.filter((r) => r.status === 'pending' || r.status === 'qualified').length;
    const totalBonusPointsEarned = referrals
      .filter((r) => r.status === 'rewarded')
      .reduce((sum, r) => sum + r.referrerRewardPoints, 0);

    return {
      account,
      settings,
      referrals,
      referralSummary: {
        totalInvited: referrals.length,
        rewardedCount,
        pendingCount,
        totalBonusPointsEarned,
      },
      referredBy: referredBy
        ? {
            referralCodeUsed: referredBy.referralCodeUsed,
            status: referredBy.status,
            refereeRewardPoints:
              referredBy.status === 'rewarded'
                ? referredBy.refereeRewardPoints
                : settings.refereeRewardPoints,
          }
        : null,
      ledger,
    };
  };
};

export const createValidateReferralCode = (loyaltyRepository: LoyaltyRepository) => {
  return async (rawCode: string): Promise<{ valid: boolean; referralCode: string; rewardPoints: number }> => {
    const code = normalizeReferralCode(rawCode);
    if (!isValidReferralCodeFormat(code)) {
      throw new ValidationError('Invalid referral code format');
    }

    const [ownerAccount, settings] = await Promise.all([
      loyaltyRepository.findAccountByReferralCode(code),
      loyaltyRepository.getSettings(),
    ]);

    if (!ownerAccount) {
      throw new NotFoundError(`Referral code "${code}" was not found`);
    }
    if (!settings.referralEnabled) {
      throw new ValidationError('Referral program is currently paused');
    }

    return {
      valid: true,
      referralCode: ownerAccount.referralCode,
      rewardPoints: settings.refereeRewardPoints,
    };
  };
};

export const createApplyReferralCode = (loyaltyRepository: LoyaltyRepository) => {
  return async (params: { userId: string; referralCode: string }): Promise<ReferralRecord> => {
    if (!params.userId || !params.userId.trim()) {
      throw new UnauthorizedError('Authentication required');
    }
    const code = normalizeReferralCode(params.referralCode);
    if (!isValidReferralCodeFormat(code)) {
      throw new ValidationError('Invalid referral code format (expected REF-XXXXXXXX)');
    }

    const [settings, ownerAccount, existingReferral, hasOrder] = await Promise.all([
      loyaltyRepository.getSettings(),
      loyaltyRepository.findAccountByReferralCode(code),
      loyaltyRepository.getReferralByReferee(params.userId),
      loyaltyRepository.hasActiveOrCompletedOrder(params.userId),
    ]);

    if (!settings.referralEnabled) {
      throw new ValidationError('Referral program is currently paused');
    }
    if (!ownerAccount) {
      throw new NotFoundError(`Referral code "${code}" does not exist`);
    }
    if (ownerAccount.userId === params.userId) {
      throw new ValidationError('You cannot apply your own referral code');
    }
    if (existingReferral) {
      throw new ConflictError('A referral code has already been applied to your account');
    }
    if (hasOrder) {
      throw new ValidationError(
        'Referral codes can only be applied before placing your first order',
      );
    }

    await loyaltyRepository.ensureAccount(params.userId);

    return loyaltyRepository.createReferralAttribution({
      referrerUserId: ownerAccount.userId,
      refereeUserId: params.userId,
      referralCodeUsed: ownerAccount.referralCode,
    });
  };
};

export const createEvaluateLoyaltyForOrderPreview = (loyaltyRepository: LoyaltyRepository) => {
  return async (params: {
    userId: string;
    postCouponItems: Array<{ productId: string; shopId: string; postCouponSubtotal: number }>;
    redeemLoyaltyPoints: boolean;
    requestedPoints?: number | null;
  }): Promise<LoyaltyRedemptionPreview> => {
    const [account, settings] = await Promise.all([
      loyaltyRepository.ensureAccount(params.userId),
      loyaltyRepository.getSettings(),
    ]);

    return evaluateLoyaltyForCheckout({
      account,
      settings,
      postCouponItems: params.postCouponItems,
      redeemLoyaltyPoints: params.redeemLoyaltyPoints,
      requestedPoints: params.requestedPoints,
    });
  };
};

export const createGetLoyaltySettings = (loyaltyRepository: LoyaltyRepository) => {
  return async (): Promise<LoyaltySettings> => {
    return loyaltyRepository.getSettings();
  };
};

export const createUpdateLoyaltySettings = (loyaltyRepository: LoyaltyRepository) => {
  return async (input: UpdateLoyaltySettingsInputDTO): Promise<LoyaltySettings> => {
    if (input.pointsPer100Inr !== undefined && (input.pointsPer100Inr < 0 || !Number.isInteger(input.pointsPer100Inr))) {
      throw new ValidationError('pointsPer100Inr must be a non-negative integer');
    }
    if (input.pointValueInr !== undefined && input.pointValueInr <= 0) {
      throw new ValidationError('pointValueInr must be greater than 0');
    }
    if (input.minRedeemPoints !== undefined && (!Number.isInteger(input.minRedeemPoints) || input.minRedeemPoints < 1)) {
      throw new ValidationError('minRedeemPoints must be an integer >= 1');
    }
    if (
      input.maxRedemptionPercent !== undefined &&
      (input.maxRedemptionPercent <= 0 || input.maxRedemptionPercent > 100)
    ) {
      throw new ValidationError('maxRedemptionPercent must be between 1 and 100');
    }
    if (input.referralMinOrderAmount !== undefined && input.referralMinOrderAmount < 0) {
      throw new ValidationError('referralMinOrderAmount cannot be negative');
    }

    return loyaltyRepository.updateSettings({
      isEnabled: input.isEnabled,
      pointsPer100Inr: input.pointsPer100Inr,
      pointValueInr: input.pointValueInr,
      minRedeemPoints: input.minRedeemPoints,
      maxRedemptionPercent: input.maxRedemptionPercent,
      pointsExpiryDays: input.pointsExpiryDays,
      referralEnabled: input.referralEnabled,
      referralMinOrderAmount: input.referralMinOrderAmount,
      referrerRewardPoints: input.referrerRewardPoints,
      refereeRewardPoints: input.refereeRewardPoints,
      updatedBy: input.actorId,
    });
  };
};

export const createAdminAdjustLoyaltyPoints = (loyaltyRepository: LoyaltyRepository) => {
  return async (input: AdminAdjustLoyaltyPointsInputDTO): Promise<LoyaltyAccount> => {
    if (!input.userId || !input.userId.trim()) {
      throw new ValidationError('userId is required');
    }
    if (!Number.isInteger(input.pointsDelta) || input.pointsDelta === 0) {
      throw new ValidationError('pointsDelta must be a non-zero integer');
    }
    if (!input.reason || input.reason.trim().length < 3) {
      throw new ValidationError('Adjustment reason is required (min 3 characters)');
    }

    return loyaltyRepository.adjustPointsAtomically({
      userId: input.userId.trim(),
      pointsDelta: input.pointsDelta,
      reason: input.reason.trim(),
      actorId: input.actorId,
    });
  };
};

export const createGetAdminLoyaltyOverview = (loyaltyRepository: LoyaltyRepository) => {
  return async (): Promise<AdminLoyaltyOverviewDTO> => {
    return loyaltyRepository.getAdminOverview();
  };
};
