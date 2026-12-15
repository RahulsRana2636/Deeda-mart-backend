import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetSellerFinanceOverview } from '../application/use-cases/GetSellerFinanceOverview.js';
import { createAdminPlatformEarningsUseCases } from '../application/use-cases/AdminPlatformEarningsUseCases.js';
import { createManageSellerPayoutAccounts } from '../application/use-cases/ManageSellerPayoutAccounts.js';
import type { FinanceRepository } from '../application/ports/FinanceRepository.js';
import { ForbiddenError, ValidationError } from '../../../shared/errors/DomainErrors.js';

const createStubRepo = (overrides: Partial<FinanceRepository> = {}): FinanceRepository =>
  ({
    findShopById: async (id) => ({ id, name: 'Shop A', ownerId: 'seller-1', commissionRateBps: 1000 }),
    findShopsByOwnerId: async () => [],
    getSellerBalances: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getSellerLedgerEntries: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    listPayoutAccounts: async () => [],
    findPayoutAccountById: async () => null,
    createPayoutAccount: async (input) => ({
      id: 'acct-1',
      shopId: input.shopId,
      sellerId: input.sellerId,
      accountType: input.accountType,
      accountHolderName: input.accountHolderName,
      bankName: input.bankName,
      accountNumberMasked: '****9012',
      ifscCode: input.ifscCode,
      upiId: input.upiId,
      isPrimary: input.isPrimary,
      verificationStatus: 'pending',
      rejectionReason: null,
      verifiedAt: null,
      createdAt: '',
      updatedAt: '',
    }),
    setPrimaryPayoutAccount: async () => ({} as any),
    deletePayoutAccount: async () => {},
    verifyPayoutAccount: async () => ({} as any),
    requestSettlementAtomically: async () => ({} as any),
    reviewSettlementAtomically: async () => ({} as any),
    completeSettlementPayoutAtomically: async () => ({} as any),
    failSettlementPayoutAtomically: async () => ({} as any),
    listSettlements: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    findSettlementById: async () => null,
    getPlatformFinanceSettings: async () => ({
      defaultCommissionRateBps: 1000,
      minSettlementAmount: 500,
      maxSettlementAmount: 500000,
      payoutModesEnabled: ['bank_transfer', 'upi'],
      currency: 'INR',
      totalCommissionEarned: 5000,
      totalCommissionReversed: 500,
      totalSubsidiesBorne: 1200,
      totalAdjustments: -100,
      totalPayoutsSettled: 20000,
      netPlatformEarnings: 3200,
      updatedAt: '',
    }),
    updatePlatformFinanceSettings: async () => ({} as any),
    getPlatformLedgerEntries: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getAggregateLiabilitySummary: async () => ({
      totalPendingSellerLiability: 4000,
      totalAvailableSellerLiability: 8500,
      totalLockedSettlementLiability: 2500,
      totalNegativeClawbackBalance: 300,
      totalSellerSettled: 20000,
      pendingSettlementRequestsCount: 2,
      pendingSettlementRequestsAmount: 2500,
      approvedSettlementRequestsCount: 1,
      approvedSettlementRequestsAmount: 1000,
    }),
    adjustSellerBalanceAtomically: async () => ({
      isIdempotentReplay: false,
      entryId: 'adj-1',
      shopId: 'shop-1',
      availableBalance: 8000,
      pendingBalance: 4000,
    }),
    updateCommissionRateAtomically: async (input) => ({
      scope: input.shopId ? 'shop_override' : 'global_default',
      shopId: input.shopId || null,
      previousRateBps: 1000,
      newRateBps: input.newRateBps,
    }),
    listCommissionAuditLogs: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getCommissionReport: async () => ({
      rows: [],
      totals: {
        ordersCount: 10,
        grossSales: 50000,
        platformSubsidies: 1200,
        grossCommission: 5000,
        refundedAmount: 5000,
        commissionReversed: 500,
        netCommissionEarned: 4500,
        netSellerEarnings: 40500,
      },
    }),
    getFinancialTransactionHistory: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    ...overrides,
  }) as FinanceRepository;

describe('Finance Overview, Adjustments & Commission Reports', () => {
  it('blocks shopkeeper from viewing another owner shop overview', async () => {
    const sellerOverview = createGetSellerFinanceOverview({
      financeRepository: createStubRepo({
        findShopById: async () => ({ id: 'shop-other', name: 'Other', ownerId: 'seller-2', commissionRateBps: 1000 }),
      }),
    });

    await assert.rejects(
      () =>
        sellerOverview.getOverview({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          shopId: 'shop-other',
        }),
      ForbiddenError,
    );
  });

  it('computes admin platform overview earnings accurately', async () => {
    const adminUseCases = createAdminPlatformEarningsUseCases({
      financeRepository: createStubRepo(),
    });

    const overview = await adminUseCases.getOverview({ actorId: 'admin-1', actorRole: 'admin' });
    assert.equal(overview.earnings.grossCommissionEarned, 5000);
    assert.equal(overview.earnings.commissionReversed, 500);
    assert.equal(overview.earnings.netCommissionEarned, 4500);
    assert.equal(overview.earnings.platformSubsidiesBorne, 1200);
    assert.equal(overview.earnings.netPlatformEarnings, 3200); // 5000 - 500 - 1200 - 100
    assert.equal(overview.liabilities.totalNegativeClawbackBalance, 300);
  });

  it('requires reason and non-zero amount for manual/refund adjustments', async () => {
    const adminUseCases = createAdminPlatformEarningsUseCases({
      financeRepository: createStubRepo(),
    });

    await assert.rejects(
      () =>
        adminUseCases.adjustSellerBalance({
          actorId: 'admin-1',
          actorRole: 'admin',
          shopId: 'shop-1',
          entryType: 'refund_adjustment',
          amount: 0,
          reason: 'Zero check',
        }),
      ValidationError,
    );

    await assert.rejects(
      () =>
        adminUseCases.adjustSellerBalance({
          actorId: 'admin-1',
          actorRole: 'admin',
          shopId: 'shop-1',
          entryType: 'manual_adjustment',
          amount: -250,
          reason: '  ',
        }),
      ValidationError,
    );
  });

  it('enforces shop ownership when adding payout accounts', async () => {
    const payoutAccounts = createManageSellerPayoutAccounts({
      financeRepository: createStubRepo({
        findShopById: async () => ({ id: 'shop-2', name: 'Other', ownerId: 'seller-2', commissionRateBps: 1000 }),
      }),
    });

    await assert.rejects(
      () =>
        payoutAccounts.addAccount({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          shopId: 'shop-2',
          accountType: 'upi',
          accountHolderName: 'Seller One',
          upiId: 'seller@okaxis',
        }),
      ForbiddenError,
    );
  });
});
