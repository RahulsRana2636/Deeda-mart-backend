import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequestSellerSettlement } from '../application/use-cases/RequestSellerSettlement.js';
import { createCancelSellerSettlement } from '../application/use-cases/CancelSellerSettlement.js';
import { createAdminSettlementUseCases } from '../application/use-cases/AdminSettlementUseCases.js';
import { createManualPayoutGatewayAdapter } from '../infrastructure/gateways/ManualPayoutGatewayAdapter.js';
import type { FinanceRepository } from '../application/ports/FinanceRepository.js';
import type { SettlementRequest } from '../domain/entities/FinanceEntities.js';
import type { IEvent, IEventBus } from '../../../infrastructure/messaging/EventBus.js';
import { ForbiddenError, ValidationError } from '../../../shared/errors/DomainErrors.js';
import { NOTIFICATION_EVENTS } from '../../notifications/domain/events/NotificationEvents.js';

const createMockEventBus = () => {
  const published: IEvent<any>[] = [];
  const bus: IEventBus = {
    publish: async (e) => {
      published.push(e);
    },
    publishAsync: (e) => {
      published.push(e);
    },
    subscribe: () => () => {},
  };
  return { bus, published };
};

const makeSettlement = (overrides: Partial<SettlementRequest> = {}): SettlementRequest => ({
  id: 'stl-1',
  settlementNumber: 'STL-20261213-ABCD1234',
  shopId: 'shop-1',
  shopName: 'Fresh Mart',
  sellerId: 'seller-1',
  payoutAccountId: 'acct-1',
  payoutDestinationSnapshot: { accountType: 'bank_account', ifscCode: 'HDFC0001234' },
  payoutMethod: 'bank_transfer',
  requestedAmount: 2500,
  approvedAmount: null,
  payoutFeeAmount: 0,
  netPayoutAmount: 2500,
  currency: 'INR',
  status: 'requested',
  gateway: 'manual',
  payoutReference: null,
  sellerNotes: null,
  adminNotes: null,
  rejectionReason: null,
  failureReason: null,
  requestedBy: 'seller-1',
  reviewedBy: null,
  reviewedAt: null,
  approvedBy: null,
  approvedAt: null,
  settledBy: null,
  settledAt: null,
  auditLogs: [],
  createdAt: '2026-12-13T10:00:00Z',
  updatedAt: '2026-12-13T10:00:00Z',
  ...overrides,
});

const createBaseRepo = (overrides: Partial<FinanceRepository> = {}): FinanceRepository =>
  ({
    findShopById: async () => ({ id: 'shop-1', name: 'Fresh Mart', ownerId: 'seller-1', commissionRateBps: 1000 }),
    findShopsByOwnerId: async () => [],
    getSellerBalances: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getSellerLedgerEntries: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    listPayoutAccounts: async () => [],
    findPayoutAccountById: async () => null,
    createPayoutAccount: async () => ({} as any),
    setPrimaryPayoutAccount: async () => ({} as any),
    deletePayoutAccount: async () => {},
    verifyPayoutAccount: async () => ({} as any),
    requestSettlementAtomically: async () => ({
      isIdempotentReplay: false,
      settlementId: 'stl-1',
      settlementNumber: 'STL-20261213-ABCD1234',
      shopId: 'shop-1',
      shopName: 'Fresh Mart',
      sellerId: 'seller-1',
      status: 'requested',
      requestedAmount: 2500,
      currency: 'INR',
    }),
    reviewSettlementAtomically: async (input) => ({
      settlementId: input.settlementId,
      settlementNumber: 'STL-20261213-ABCD1234',
      shopId: 'shop-1',
      shopName: 'Fresh Mart',
      sellerId: 'seller-1',
      previousStatus: 'requested',
      status: input.decision,
      approvedAmount: input.approvedAmount ?? 2500,
      currency: 'INR',
    }),
    completeSettlementPayoutAtomically: async (input) => ({
      isIdempotentReplay: false,
      settlementId: input.settlementId,
      settlementNumber: 'STL-20261213-ABCD1234',
      shopId: 'shop-1',
      shopName: 'Fresh Mart',
      sellerId: 'seller-1',
      status: 'completed',
      amount: 2500,
      netPayoutAmount: 2500,
      currency: 'INR',
      referenceNumber: input.payoutReference,
      settledAt: '2026-12-13T12:00:00Z',
    }),
    failSettlementPayoutAtomically: async (input) => ({
      settlementId: input.settlementId,
      settlementNumber: 'STL-20261213-ABCD1234',
      shopId: 'shop-1',
      shopName: 'Fresh Mart',
      sellerId: 'seller-1',
      status: 'failed',
      releasedToAvailable: Boolean(input.releaseFunds),
    }),
    listSettlements: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    findSettlementById: async () => makeSettlement(),
    getPlatformFinanceSettings: async () => ({} as any),
    updatePlatformFinanceSettings: async () => ({} as any),
    getPlatformLedgerEntries: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getAggregateLiabilitySummary: async () => ({} as any),
    adjustSellerBalanceAtomically: async () => ({ isIdempotentReplay: false, entryId: 'e-1', shopId: 'shop-1' }),
    updateCommissionRateAtomically: async () => ({
      scope: 'shop_override',
      shopId: 'shop-1',
      previousRateBps: 1000,
      newRateBps: 1200,
    }),
    listCommissionAuditLogs: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    getCommissionReport: async () => ({ rows: [], totals: {} as any }),
    getFinancialTransactionHistory: async () => ({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    ...overrides,
  }) as FinanceRepository;

describe('Settlement Lifecycle Use Cases', () => {
  it('submits a settlement request and publishes SETTLEMENT_REQUESTED event', async () => {
    const { bus, published } = createMockEventBus();
    const requestSettlement = createRequestSellerSettlement({
      financeRepository: createBaseRepo(),
      eventBus: bus,
    });

    const stl = await requestSettlement({
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
      shopId: 'shop-1',
      requestedAmount: 2500,
      idempotencyKey: 'req-1',
    });

    assert.equal(stl?.settlementNumber, 'STL-20261213-ABCD1234');
    assert.equal(published.length, 1);
    assert.equal(published[0].eventName, NOTIFICATION_EVENTS.SETTLEMENT_REQUESTED);
  });

  it('forbids customers from requesting settlements', async () => {
    const requestSettlement = createRequestSellerSettlement({
      financeRepository: createBaseRepo(),
    });
    await assert.rejects(
      () =>
        requestSettlement({
          actorId: 'cust-1',
          actorRole: 'user',
          shopId: 'shop-1',
        }),
      ForbiddenError,
    );
  });

  it('prevents shopkeepers from approving or completing settlements', async () => {
    const adminUseCases = createAdminSettlementUseCases({
      financeRepository: createBaseRepo(),
      payoutGateway: createManualPayoutGatewayAdapter(),
    });

    await assert.rejects(
      () =>
        adminUseCases.reviewSettlement({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          settlementId: 'stl-1',
          decision: 'approved',
        }),
      ForbiddenError,
    );

    await assert.rejects(
      () =>
        adminUseCases.completePayout({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          settlementId: 'stl-1',
          payoutReference: 'UTR12345',
        }),
      ForbiddenError,
    );
  });

  it('requires rejection reason and UTR reference on admin actions', async () => {
    const adminUseCases = createAdminSettlementUseCases({
      financeRepository: createBaseRepo({
        findSettlementById: async () => makeSettlement({ status: 'approved', approvedAmount: 2500 }),
      }),
      payoutGateway: createManualPayoutGatewayAdapter(),
    });

    await assert.rejects(
      () =>
        adminUseCases.reviewSettlement({
          actorId: 'admin-1',
          actorRole: 'admin',
          settlementId: 'stl-1',
          decision: 'rejected',
          reason: '   ',
        }),
      ValidationError,
    );

    await assert.rejects(
      () =>
        adminUseCases.completePayout({
          actorId: 'admin-1',
          actorRole: 'admin',
          settlementId: 'stl-1',
          payoutReference: '   ',
        }),
      ValidationError,
    );
  });

  it('executes payout via ManualPayoutGatewayAdapter and emits SETTLEMENT_COMPLETED', async () => {
    const { bus, published } = createMockEventBus();
    const repo = createBaseRepo({
      findSettlementById: async () => makeSettlement({ status: 'approved', approvedAmount: 2500 }),
    });
    const adminUseCases = createAdminSettlementUseCases({
      financeRepository: repo,
      payoutGateway: createManualPayoutGatewayAdapter(),
      eventBus: bus,
    });

    await adminUseCases.completePayout({
      actorId: 'admin-1',
      actorRole: 'admin',
      settlementId: 'stl-1',
      payoutReference: 'UTR99887766',
    });

    assert.equal(published.length, 1);
    assert.equal(published[0].eventName, NOTIFICATION_EVENTS.SETTLEMENT_COMPLETED);
    assert.equal(published[0].payload.referenceNumber, 'UTR99887766');
  });

  it('allows seller to cancel a requested settlement', async () => {
    let calledDecision = '';
    const cancel = createCancelSellerSettlement({
      financeRepository: createBaseRepo({
        reviewSettlementAtomically: async (input) => {
          calledDecision = input.decision;
          return {
            settlementId: input.settlementId,
            settlementNumber: 'STL-20261213-ABCD1234',
            shopId: 'shop-1',
            sellerId: 'seller-1',
            previousStatus: 'requested',
            status: 'cancelled',
            approvedAmount: 2500,
            currency: 'INR',
          };
        },
      }),
    });

    await cancel({ actorId: 'seller-1', actorRole: 'shopkeeper', settlementId: 'stl-1' });
    assert.equal(calledDecision, 'cancelled');
  });
});
