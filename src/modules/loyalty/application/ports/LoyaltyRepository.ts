import type {
  LoyaltyAccount,
  LoyaltyLedgerEntry,
  LoyaltySettings,
  ReferralRecord,
} from '../../domain/entities/Loyalty.js';
import type {
  AdminLoyaltyOverviewDTO,
  UpdateLoyaltySettingsInputDTO,
} from '../dto/LoyaltyDTO.js';

export interface LoyaltyRepository {
  ensureAccount(userId: string): Promise<LoyaltyAccount>;
  getSettings(): Promise<LoyaltySettings>;
  updateSettings(
    input: Omit<UpdateLoyaltySettingsInputDTO, 'actorId'> & { updatedBy: string },
  ): Promise<LoyaltySettings>;
  getLedgerByUser(userId: string, limit?: number): Promise<LoyaltyLedgerEntry[]>;
  getReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]>;
  getReferralByReferee(refereeUserId: string): Promise<ReferralRecord | null>;
  findAccountByReferralCode(code: string): Promise<LoyaltyAccount | null>;
  hasActiveOrCompletedOrder(userId: string): Promise<boolean>;
  createReferralAttribution(params: {
    referrerUserId: string;
    refereeUserId: string;
    referralCodeUsed: string;
  }): Promise<ReferralRecord>;
  adjustPointsAtomically(params: {
    userId: string;
    pointsDelta: number;
    reason: string;
    actorId: string;
  }): Promise<LoyaltyAccount>;
  getAdminOverview(): Promise<AdminLoyaltyOverviewDTO>;
}
