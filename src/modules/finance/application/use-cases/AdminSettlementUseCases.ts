import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import type { PayoutMethod } from '../../domain/entities/FinanceEntities.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';
import type { PayoutGatewayPort } from '../ports/PayoutGatewayPort.js';

export const createAdminSettlementUseCases = ({
  financeRepository,
  payoutGateway,
  eventBus,
}: {
  financeRepository: FinanceRepository;
  payoutGateway: PayoutGatewayPort;
  eventBus?: IEventBus;
}) => ({
  async listSellerSettlements(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can view settlements.');
    }
    return financeRepository.listSettlements({
      sellerId: input.actorRole === 'admin' ? undefined : input.actorId,
      shopId: input.shopId,
      status: input.status,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      search: input.search,
      page: input.page,
      limit: input.limit,
    });
  },

  async getSettlementById(input: {
    actorId: string;
    actorRole: string;
    settlementId: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can view settlement details.');
    }
    const stl = await financeRepository.findSettlementById(input.settlementId);
    if (!stl) throw new NotFoundError(`Settlement ${input.settlementId} not found.`);
    if (input.actorRole !== 'admin' && stl.sellerId !== input.actorId) {
      throw new ForbiddenError('You do not have access to this settlement.');
    }
    return stl;
  },

  async reviewSettlement(input: {
    actorId: string;
    actorRole: string;
    settlementId: string;
    decision: 'under_review' | 'approved' | 'rejected';
    approvedAmount?: number;
    adminNotes?: string;
    reason?: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can review settlements.');
    }
    if (!['under_review', 'approved', 'rejected'].includes(input.decision)) {
      throw new ValidationError('Decision must be under_review, approved, or rejected.');
    }
    if (input.decision === 'rejected' && !input.reason?.trim()) {
      throw new ValidationError('Rejection reason is mandatory.');
    }

    const res = await financeRepository.reviewSettlementAtomically({
      settlementId: input.settlementId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      decision: input.decision,
      approvedAmount: input.approvedAmount,
      adminNotes: input.adminNotes,
      reason: input.reason,
    });

    if (input.decision === 'approved' || input.decision === 'rejected') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SETTLEMENT_STATUS_UPDATED, {
          settlementId: res.settlementId,
          settlementNumber: res.settlementNumber,
          shopId: res.shopId,
          shopName: res.shopName || 'Shop',
          sellerId: res.sellerId,
          status: input.decision,
          amount: res.approvedAmount,
          currency: res.currency || 'INR',
          reason: input.reason || input.adminNotes,
        }),
      );
    }

    return financeRepository.findSettlementById(res.settlementId);
  },

  async completePayout(input: {
    actorId: string;
    actorRole: string;
    settlementId: string;
    payoutMethod?: PayoutMethod;
    payoutReference: string;
    payoutFeeAmount?: number;
    adminNotes?: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can complete settlement payouts.');
    }

    const existing = await financeRepository.findSettlementById(input.settlementId);
    if (!existing) throw new NotFoundError(`Settlement ${input.settlementId} not found.`);

    if (existing.status === 'completed') {
      return existing;
    }

    const payoutAmount = Number(existing.approvedAmount ?? existing.requestedAmount);
    const execResult = await payoutGateway.executePayout({
      settlementId: existing.id,
      settlementNumber: existing.settlementNumber,
      amount: payoutAmount,
      currency: existing.currency,
      payoutMethod: input.payoutMethod || existing.payoutMethod,
      payoutReference: input.payoutReference,
      destination: existing.payoutDestinationSnapshot,
    });

    const completed = await financeRepository.completeSettlementPayoutAtomically({
      settlementId: existing.id,
      adminId: input.actorId,
      payoutMethod: input.payoutMethod || existing.payoutMethod,
      payoutReference: execResult.payoutReference,
      gateway: execResult.gateway,
      payoutFeeAmount: input.payoutFeeAmount ?? 0,
      adminNotes: input.adminNotes,
    });

    if (!completed.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SETTLEMENT_COMPLETED, {
          settlementId: completed.settlementId,
          shopId: completed.shopId,
          shopName: completed.shopName || existing.shopName || 'Shop',
          sellerId: completed.sellerId,
          amount: completed.amount,
          currency: completed.currency || 'INR',
          referenceNumber: completed.referenceNumber,
          settledAt: completed.settledAt,
        }),
      );
    }

    return financeRepository.findSettlementById(existing.id);
  },

  async failPayout(input: {
    actorId: string;
    actorRole: string;
    settlementId: string;
    failureReason: string;
    releaseFunds?: boolean;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can mark settlement payouts as failed.');
    }
    if (!input.failureReason?.trim()) {
      throw new ValidationError('Failure reason is required.');
    }

    const res = await financeRepository.failSettlementPayoutAtomically({
      settlementId: input.settlementId,
      adminId: input.actorId,
      failureReason: input.failureReason.trim(),
      releaseFunds: Boolean(input.releaseFunds),
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.SETTLEMENT_STATUS_UPDATED, {
        settlementId: res.settlementId,
        settlementNumber: res.settlementNumber,
        shopId: res.shopId,
        shopName: res.shopName || 'Shop',
        sellerId: res.sellerId,
        status: 'failed',
        amount: 0,
        currency: 'INR',
        reason: input.failureReason.trim(),
      }),
    );

    return financeRepository.findSettlementById(res.settlementId);
  },
});

export type AdminSettlementUseCases = ReturnType<typeof createAdminSettlementUseCases>;
