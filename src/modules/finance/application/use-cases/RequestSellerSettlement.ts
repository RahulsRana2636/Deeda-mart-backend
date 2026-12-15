import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';

export const createRequestSellerSettlement =
  ({
    financeRepository,
    eventBus,
  }: {
    financeRepository: FinanceRepository;
    eventBus?: IEventBus;
  }) =>
  async (input: {
    actorId: string;
    actorRole: string;
    shopId: string;
    payoutAccountId?: string;
    requestedAmount?: number;
    sellerNotes?: string;
    idempotencyKey?: string;
  }) => {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can request settlements.');
    }
    if (!input.shopId?.trim()) {
      throw new ValidationError('shopId is required.');
    }
    if (input.requestedAmount !== undefined && (Number.isNaN(Number(input.requestedAmount)) || Number(input.requestedAmount) <= 0)) {
      throw new ValidationError('requestedAmount must be greater than zero.');
    }

    const res = await financeRepository.requestSettlementAtomically({
      shopId: input.shopId.trim(),
      sellerId: input.actorId,
      actorRole: input.actorRole,
      payoutAccountId: input.payoutAccountId?.trim() || undefined,
      requestedAmount: input.requestedAmount !== undefined ? Number(input.requestedAmount) : undefined,
      sellerNotes: input.sellerNotes?.trim() || undefined,
      idempotencyKey: input.idempotencyKey?.trim() || undefined,
    });

    if (!res.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SETTLEMENT_REQUESTED, {
          settlementId: res.settlementId,
          settlementNumber: res.settlementNumber,
          shopId: res.shopId,
          shopName: res.shopName || 'Shop',
          sellerId: res.sellerId,
          amount: res.requestedAmount,
          currency: res.currency || 'INR',
        }),
      );
    }

    return financeRepository.findSettlementById(res.settlementId);
  };

export type RequestSellerSettlementUseCase = ReturnType<typeof createRequestSellerSettlement>;
