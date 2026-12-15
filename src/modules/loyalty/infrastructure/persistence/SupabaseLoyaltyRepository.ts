import type { SupabaseClient } from '@supabase/supabase-js';
import type { LoyaltyRepository } from '../../application/ports/LoyaltyRepository.js';
import type {
  AdminLoyaltyOverviewDTO,
  UpdateLoyaltySettingsInputDTO,
} from '../../application/dto/LoyaltyDTO.js';
import {
  computeLoyaltyTier,
  DEFAULT_LOYALTY_SETTINGS,
  normalizeReferralCode,
  type LoyaltyAccount,
  type LoyaltyLedgerEntry,
  type LoyaltySettings,
  type ReferralRecord,
} from '../../domain/entities/Loyalty.js';
import { DomainError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

function mapSettingsRow(row: any): LoyaltySettings {
  if (!row) return { ...DEFAULT_LOYALTY_SETTINGS };
  return {
    isEnabled: row.is_enabled !== false,
    pointsPer100Inr: Number(row.points_per_100_inr ?? 1),
    pointValueInr: Number(row.point_value_inr ?? 1),
    minRedeemPoints: Number(row.min_redeem_points ?? 50),
    maxRedemptionPercent: Number(row.max_redemption_percent ?? 50),
    pointsExpiryDays:
      row.points_expiry_days !== null && row.points_expiry_days !== undefined
        ? Number(row.points_expiry_days)
        : null,
    referralEnabled: row.referral_enabled !== false,
    referralMinOrderAmount: Number(row.referral_min_order_amount ?? 499),
    referrerRewardPoints: Number(row.referrer_reward_points ?? 200),
    refereeRewardPoints: Number(row.referee_reward_points ?? 100),
    updatedAt: row.updated_at,
  };
}

function mapAccountRow(row: any): LoyaltyAccount {
  return {
    userId: row.user_id,
    referralCode: row.referral_code,
    availablePoints: Number(row.available_points || 0),
    pendingPoints: Number(row.pending_points || 0),
    lifetimeEarned: Number(row.lifetime_earned || 0),
    lifetimeRedeemed: Number(row.lifetime_redeemed || 0),
    tier: row.tier || 'bronze',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLedgerRow(row: any): LoyaltyLedgerEntry {
  return {
    id: row.id,
    userId: row.user_id,
    orderId: row.order_id ?? null,
    sellerOrderId: row.seller_order_id ?? null,
    referralId: row.referral_id ?? null,
    entryType: row.entry_type,
    pointsDelta: Number(row.points_delta || 0),
    balanceAfter: Number(row.balance_after || 0),
    inrValue: Number(row.inr_value || 0),
    status: row.status,
    description: row.description,
    createdAt: row.created_at,
  };
}

function mapReferralRow(row: any, refereeProfile?: { name?: string | null; email?: string | null }): ReferralRecord {
  return {
    id: row.id,
    referrerUserId: row.referrer_user_id,
    refereeUserId: row.referee_user_id,
    refereeName: refereeProfile?.name ?? null,
    refereeEmail: refereeProfile?.email ?? null,
    referralCodeUsed: row.referral_code_used,
    status: row.status,
    qualifyingOrderId: row.qualifying_order_id ?? null,
    referrerRewardPoints: Number(row.referrer_reward_points || 0),
    refereeRewardPoints: Number(row.referee_reward_points || 0),
    qualifiedAt: row.qualified_at ?? null,
    rewardedAt: row.rewarded_at ?? null,
    createdAt: row.created_at,
  };
}

export const createSupabaseLoyaltyRepository = (
  supabase: SupabaseClient,
): LoyaltyRepository => ({
  async ensureAccount(userId: string): Promise<LoyaltyAccount> {
    const { data, error } = await supabase.rpc('ensure_loyalty_account', {
      p_user_id: userId,
    });
    if (error || !data) {
      throw new DomainError(`Failed to ensure loyalty account: ${error?.message || 'Unknown error'}`);
    }
    return mapAccountRow(data);
  },

  async getSettings(): Promise<LoyaltySettings> {
    const { data, error } = await supabase
      .from('loyalty_program_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to load loyalty settings: ${error.message}`);
    }
    return mapSettingsRow(data);
  },

  async updateSettings(
    input: Omit<UpdateLoyaltySettingsInputDTO, 'actorId'> & { updatedBy: string },
  ): Promise<LoyaltySettings> {
    const patch: Record<string, any> = { updated_by: input.updatedBy };
    if (input.isEnabled !== undefined) patch.is_enabled = input.isEnabled;
    if (input.pointsPer100Inr !== undefined) patch.points_per_100_inr = input.pointsPer100Inr;
    if (input.pointValueInr !== undefined) patch.point_value_inr = input.pointValueInr;
    if (input.minRedeemPoints !== undefined) patch.min_redeem_points = input.minRedeemPoints;
    if (input.maxRedemptionPercent !== undefined) patch.max_redemption_percent = input.maxRedemptionPercent;
    if (input.pointsExpiryDays !== undefined) patch.points_expiry_days = input.pointsExpiryDays;
    if (input.referralEnabled !== undefined) patch.referral_enabled = input.referralEnabled;
    if (input.referralMinOrderAmount !== undefined) patch.referral_min_order_amount = input.referralMinOrderAmount;
    if (input.referrerRewardPoints !== undefined) patch.referrer_reward_points = input.referrerRewardPoints;
    if (input.refereeRewardPoints !== undefined) patch.referee_reward_points = input.refereeRewardPoints;

    const { data, error } = await supabase
      .from('loyalty_program_settings')
      .update(patch)
      .eq('id', 1)
      .select('*')
      .single();

    if (error || !data) {
      throw new DomainError(`Failed to update loyalty settings: ${error?.message || 'Unknown error'}`);
    }
    return mapSettingsRow(data);
  },

  async getLedgerByUser(userId: string, limit = 50): Promise<LoyaltyLedgerEntry[]> {
    const { data, error } = await supabase
      .from('loyalty_ledger_entries')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new DomainError(`Failed to fetch loyalty ledger: ${error.message}`);
    }
    return (data || []).map(mapLedgerRow);
  },

  async getReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]> {
    const { data, error } = await supabase
      .from('referrals')
      .select('*')
      .eq('referrer_user_id', referrerUserId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new DomainError(`Failed to fetch referrals: ${error.message}`);
    }

    const rows = data || [];
    if (rows.length === 0) return [];

    const refereeIds = rows.map((r) => r.referee_user_id).filter(Boolean);
    const [{ data: usersData }, { data: profilesData }] = await Promise.all([
      supabase.from('users').select('id, email').in('id', refereeIds),
      supabase.from('profiles').select('id, name').in('id', refereeIds),
    ]);

    const emailMap = new Map((usersData || []).map((u: any) => [u.id, u.email]));
    const nameMap = new Map((profilesData || []).map((p: any) => [p.id, p.name]));

    return rows.map((r) =>
      mapReferralRow(r, {
        name: nameMap.get(r.referee_user_id) ?? null,
        email: emailMap.get(r.referee_user_id) ?? null,
      }),
    );
  },

  async getReferralByReferee(refereeUserId: string): Promise<ReferralRecord | null> {
    const { data, error } = await supabase
      .from('referrals')
      .select('*')
      .eq('referee_user_id', refereeUserId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to check referral status: ${error.message}`);
    }
    return data ? mapReferralRow(data) : null;
  },

  async findAccountByReferralCode(code: string): Promise<LoyaltyAccount | null> {
    const { data, error } = await supabase
      .from('loyalty_accounts')
      .select('*')
      .eq('referral_code', normalizeReferralCode(code))
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to lookup referral code: ${error.message}`);
    }
    return data ? mapAccountRow(data) : null;
  },

  async hasActiveOrCompletedOrder(userId: string): Promise<boolean> {
    const { count, error } = await supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .not('status', 'in', '("payment_failed","cancelled")');

    if (error) return false;
    return Number(count || 0) > 0;
  },

  async createReferralAttribution(params: {
    referrerUserId: string;
    refereeUserId: string;
    referralCodeUsed: string;
  }): Promise<ReferralRecord> {
    const { data, error } = await supabase
      .from('referrals')
      .insert({
        referrer_user_id: params.referrerUserId,
        referee_user_id: params.refereeUserId,
        referral_code_used: normalizeReferralCode(params.referralCodeUsed),
        status: 'pending',
      })
      .select('*')
      .single();

    if (error || !data) {
      throw new DomainError(`Failed to record referral attribution: ${error?.message || 'Unknown error'}`);
    }
    return mapReferralRow(data);
  },

  async adjustPointsAtomically(params: {
    userId: string;
    pointsDelta: number;
    reason: string;
    actorId: string;
  }): Promise<LoyaltyAccount> {
    const account = await this.ensureAccount(params.userId);
    const nextAvailable = account.availablePoints + params.pointsDelta;
    if (nextAvailable < 0) {
      throw new ValidationError(
        `Cannot debit ${Math.abs(params.pointsDelta)} points; user only has ${account.availablePoints} available points`,
      );
    }

    const nextLifetimeEarned =
      params.pointsDelta > 0
        ? account.lifetimeEarned + params.pointsDelta
        : account.lifetimeEarned;
    const nextTier = computeLoyaltyTier(nextLifetimeEarned);

    const { data: updated, error: updError } = await supabase
      .from('loyalty_accounts')
      .update({
        available_points: nextAvailable,
        lifetime_earned: nextLifetimeEarned,
        tier: nextTier,
      })
      .eq('user_id', params.userId)
      .select('*')
      .single();

    if (updError || !updated) {
      throw new DomainError(`Failed to adjust loyalty points: ${updError?.message || 'Unknown error'}`);
    }

    const settings = await this.getSettings();
    const { error: ledErr } = await supabase.from('loyalty_ledger_entries').insert({
      user_id: params.userId,
      entry_type: 'admin_adjustment',
      points_delta: params.pointsDelta,
      balance_after: nextAvailable,
      inr_value: Math.floor(Math.abs(params.pointsDelta) * settings.pointValueInr),
      status: 'completed',
      idempotency_key: `admin:adjust:${params.userId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      description: params.reason,
      created_by: params.actorId,
    });

    if (ledErr) {
      throw new DomainError(`Failed to write loyalty ledger entry: ${ledErr.message}`);
    }

    return mapAccountRow(updated);
  },

  async getAdminOverview(): Promise<AdminLoyaltyOverviewDTO> {
    const [settings, { data: accounts }, { data: referrals }, { data: ledger }] = await Promise.all([
      this.getSettings(),
      supabase.from('loyalty_accounts').select('*'),
      supabase
        .from('referrals')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('loyalty_ledger_entries')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const accList = accounts || [];
    const refList = referrals || [];

    return {
      settings,
      stats: {
        totalAccounts: accList.length,
        totalAvailablePoints: accList.reduce((s, a: any) => s + Number(a.available_points || 0), 0),
        totalPendingPoints: accList.reduce((s, a: any) => s + Number(a.pending_points || 0), 0),
        totalLifetimeEarned: accList.reduce((s, a: any) => s + Number(a.lifetime_earned || 0), 0),
        totalLifetimeRedeemed: accList.reduce((s, a: any) => s + Number(a.lifetime_redeemed || 0), 0),
        totalReferrals: refList.length,
        rewardedReferrals: refList.filter((r: any) => r.status === 'rewarded').length,
      },
      recentReferrals: refList.map((r: any) => mapReferralRow(r)),
      recentLedger: (ledger || []).map(mapLedgerRow),
    };
  },
});
