import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import {
  computeNetPlatformEarnings,
  validateCommissionRateBps,
  type PayoutMethod,
} from '../../domain/entities/FinanceEntities.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';

const requireAdmin = (actorId: string, actorRole: string) => {
  if (!actorId) throw new UnauthorizedError('Authentication required.');
  if (actorRole !== 'admin') {
    throw new ForbiddenError('Administrator privileges are required.');
  }
};

export const createAdminPlatformEarningsUseCases = ({
  financeRepository,
}: {
  financeRepository: FinanceRepository;
}) => ({
  async getOverview(input: { actorId: string; actorRole: string }) {
    requireAdmin(input.actorId, input.actorRole);

    const [settings, liabilities, recentPlatformLedger, commissionReport] = await Promise.all([
      financeRepository.getPlatformFinanceSettings(),
      financeRepository.getAggregateLiabilitySummary(),
      financeRepository.getPlatformLedgerEntries({ page: 1, limit: 15 }),
      financeRepository.getCommissionReport({}),
    ]);

    const netCommissionEarned = Math.max(
      0,
      settings.totalCommissionEarned - settings.totalCommissionReversed,
    );
    const computedNetPlatformEarnings = computeNetPlatformEarnings({
      grossCommission: settings.totalCommissionEarned,
      commissionReversed: settings.totalCommissionReversed,
      subsidiesBorne: settings.totalSubsidiesBorne,
      adjustments: settings.totalAdjustments,
    });

    return {
      settings,
      earnings: {
        grossGmv: commissionReport.totals.grossSales,
        grossCommissionEarned: settings.totalCommissionEarned,
        commissionReversed: settings.totalCommissionReversed,
        netCommissionEarned,
        platformSubsidiesBorne: settings.totalSubsidiesBorne,
        manualAdjustments: settings.totalAdjustments,
        netPlatformEarnings: computedNetPlatformEarnings,
        totalPayoutsSettled: settings.totalPayoutsSettled,
      },
      liabilities,
      recentPlatformLedger: recentPlatformLedger.items,
    };
  },

  async getPlatformLedger(input: {
    actorId: string;
    actorRole: string;
    entryType?: string;
    direction?: 'credit' | 'debit';
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.getPlatformLedgerEntries({
      entryType: input.entryType,
      direction: input.direction,
      shopId: input.shopId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      search: input.search,
      page: input.page,
      limit: input.limit,
    });
  },

  async getSellerBalances(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    search?: string;
    onlyNegative?: boolean;
    page?: number;
    limit?: number;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.getSellerBalances({
      shopId: input.shopId,
      search: input.search,
      onlyNegative: input.onlyNegative,
      page: input.page,
      limit: input.limit,
    });
  },

  async adjustSellerBalance(input: {
    actorId: string;
    actorRole: string;
    shopId: string;
    entryType: 'manual_adjustment' | 'refund_adjustment';
    amount: number;
    bucket?: 'available' | 'pending';
    reason: string;
    orderId?: string;
    refundId?: string;
    affectsPlatformEarnings?: boolean;
    idempotencyKey?: string;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    if (!input.shopId?.trim()) throw new ValidationError('shopId is required.');
    const amount = Number(input.amount);
    if (Number.isNaN(amount) || amount === 0) {
      throw new ValidationError('Adjustment amount must be a non-zero number.');
    }
    if (!input.reason?.trim()) {
      throw new ValidationError('Adjustment reason is required.');
    }
    return financeRepository.adjustSellerBalanceAtomically({
      shopId: input.shopId.trim(),
      adminId: input.actorId,
      entryType: input.entryType || 'manual_adjustment',
      amount,
      bucket: input.bucket || 'available',
      reason: input.reason.trim(),
      orderId: input.orderId,
      refundId: input.refundId,
      affectsPlatformEarnings: Boolean(input.affectsPlatformEarnings),
      idempotencyKey: input.idempotencyKey,
    });
  },

  async getSettings(input: { actorId: string; actorRole: string }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.getPlatformFinanceSettings();
  },

  async updateSettings(input: {
    actorId: string;
    actorRole: string;
    defaultCommissionRateBps?: number;
    commissionReason?: string;
    minSettlementAmount?: number;
    maxSettlementAmount?: number;
    payoutModesEnabled?: PayoutMethod[];
  }) {
    requireAdmin(input.actorId, input.actorRole);

    if (input.defaultCommissionRateBps !== undefined) {
      const bps = validateCommissionRateBps(input.defaultCommissionRateBps);
      await financeRepository.updateCommissionRateAtomically({
        adminId: input.actorId,
        shopId: null,
        newRateBps: bps,
        reason: input.commissionReason?.trim() || 'Global default commission rate updated by admin',
      });
    }

    if (
      input.minSettlementAmount !== undefined ||
      input.maxSettlementAmount !== undefined ||
      input.payoutModesEnabled !== undefined
    ) {
      if (input.minSettlementAmount !== undefined && Number(input.minSettlementAmount) < 1) {
        throw new ValidationError('Minimum settlement amount must be at least 1.');
      }
      if (
        input.minSettlementAmount !== undefined &&
        input.maxSettlementAmount !== undefined &&
        Number(input.maxSettlementAmount) < Number(input.minSettlementAmount)
      ) {
        throw new ValidationError('Maximum settlement amount must be >= minimum settlement amount.');
      }
      return financeRepository.updatePlatformFinanceSettings({
        adminId: input.actorId,
        minSettlementAmount: input.minSettlementAmount,
        maxSettlementAmount: input.maxSettlementAmount,
        payoutModesEnabled: input.payoutModesEnabled,
      });
    }

    return financeRepository.getPlatformFinanceSettings();
  },

  async updateShopCommissionRate(input: {
    actorId: string;
    actorRole: string;
    shopId: string;
    newRateBps: number;
    reason: string;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    if (!input.shopId?.trim()) throw new ValidationError('shopId is required.');
    const bps = validateCommissionRateBps(input.newRateBps);
    if (!input.reason?.trim()) {
      throw new ValidationError('A reason is required when updating shop commission rate.');
    }
    return financeRepository.updateCommissionRateAtomically({
      adminId: input.actorId,
      shopId: input.shopId.trim(),
      newRateBps: bps,
      reason: input.reason.trim(),
    });
  },

  async listCommissionAuditLogs(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    page?: number;
    limit?: number;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.listCommissionAuditLogs({
      shopId: input.shopId,
      page: input.page,
      limit: input.limit,
    });
  },

  async getCommissionReport(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.getCommissionReport({
      shopId: input.shopId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
    });
  },

  async getFinancialTransactionHistory(input: {
    actorId: string;
    actorRole: string;
    source?: 'all' | 'payment' | 'refund' | 'settlement' | 'seller_ledger' | 'platform_ledger';
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    requireAdmin(input.actorId, input.actorRole);
    return financeRepository.getFinancialTransactionHistory({
      source: input.source || 'all',
      shopId: input.shopId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      search: input.search,
      page: input.page,
      limit: input.limit,
    });
  },
});

export type AdminPlatformEarningsUseCases = ReturnType<typeof createAdminPlatformEarningsUseCases>;
