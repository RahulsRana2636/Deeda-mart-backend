import type {
  LoyaltyAccount,
  LoyaltyLedgerEntry,
  LoyaltySettings,
  ReferralRecord,
} from '../../domain/entities/Loyalty.js';

export interface MyLoyaltyOverviewDTO {
  account: LoyaltyAccount;
  settings: LoyaltySettings;
  referrals: ReferralRecord[];
  referralSummary: {
    totalInvited: number;
    rewardedCount: number;
    pendingCount: number;
    totalBonusPointsEarned: number;
  };
  referredBy: {
    referralCodeUsed: string;
    status: string;
    refereeRewardPoints: number;
  } | null;
  ledger: LoyaltyLedgerEntry[];
}

export interface UpdateLoyaltySettingsInputDTO {
  actorId: string;
  isEnabled?: boolean;
  pointsPer100Inr?: number;
  pointValueInr?: number;
  minRedeemPoints?: number;
  maxRedemptionPercent?: number;
  pointsExpiryDays?: number | null;
  referralEnabled?: boolean;
  referralMinOrderAmount?: number;
  referrerRewardPoints?: number;
  refereeRewardPoints?: number;
}

export interface AdminAdjustLoyaltyPointsInputDTO {
  actorId: string;
  userId: string;
  pointsDelta: number;
  reason: string;
}

export interface AdminLoyaltyOverviewDTO {
  settings: LoyaltySettings;
  stats: {
    totalAccounts: number;
    totalAvailablePoints: number;
    totalPendingPoints: number;
    totalLifetimeEarned: number;
    totalLifetimeRedeemed: number;
    totalReferrals: number;
    rewardedReferrals: number;
  };
  recentReferrals: ReferralRecord[];
  recentLedger: LoyaltyLedgerEntry[];
}
