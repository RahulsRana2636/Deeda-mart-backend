import type { DisputeRepository } from '../ports/DisputeRepository.js';
import type { ResolveDisputeInputDTO, DisputeDTO } from '../dto/DisputeDTO.js';
import { DISPUTE_OUTCOMES } from '../../domain/entities/Dispute.js';
import type { ProcessOrderRefundUseCase } from '../../../payments/application/use-cases/ProcessOrderRefund.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface ResolveDisputeDependencies {
  disputeRepository: DisputeRepository;
  processOrderRefund?: ProcessOrderRefundUseCase;
  eventBus?: IEventBus;
}

export type ResolveDisputeUseCase = (
  input: ResolveDisputeInputDTO,
) => Promise<DisputeDTO & { refundResult?: Record<string, unknown> | null }>;

export const createResolveDispute = ({
  disputeRepository,
  processOrderRefund,
  eventBus,
}: ResolveDisputeDependencies): ResolveDisputeUseCase => {
  return async (input) => {
    if (!input.adminId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.adminRole !== 'admin') {
      throw new ForbiddenError('Only administrators can resolve disputes.');
    }
    if (!DISPUTE_OUTCOMES.includes(input.outcome)) {
      throw new ValidationError('Invalid dispute resolution outcome.');
    }
    if (!input.resolutionNotes?.trim()) {
      throw new ValidationError('Resolution notes are mandatory.');
    }
    if (input.resolvedAmount !== undefined && input.resolvedAmount < 0) {
      throw new ValidationError('resolvedAmount cannot be negative.');
    }

    const existing = await disputeRepository.findById(input.disputeId, true);
    if (!existing) {
      throw new NotFoundError(`Dispute ${input.disputeId} not found.`);
    }

    let refundId: string | undefined;
    let refundResult: Record<string, unknown> | null = null;

    const shouldIssueRefund =
      Boolean(input.issueRefund) ||
      ((input.outcome === 'resolved_customer_favor' || input.outcome === 'resolved_partial_refund') &&
        Number(input.resolvedAmount ?? existing.claimedAmount) > 0 &&
        input.issueRefund !== false);

    if (shouldIssueRefund && processOrderRefund) {
      const amount =
        input.resolvedAmount !== undefined && input.resolvedAmount > 0
          ? input.resolvedAmount
          : existing.claimedAmount;

      if (amount > 0) {
        const res = await processOrderRefund({
          orderId: existing.orderId,
          sellerOrderId: existing.sellerOrderId || undefined,
          returnRequestId: existing.returnRequestId || undefined,
          disputeId: existing.id,
          restock: Boolean(input.restock),
          refundAmount: amount,
          refundType: 'dispute_resolution',
          reason: `Dispute ${existing.disputeNumber} resolved (${input.outcome}): ${input.resolutionNotes.trim()}`,
          idempotencyKey: input.idempotencyKey || `dispute-refund:${existing.id}`,
          actorId: input.adminId,
          actorRole: input.adminRole,
        });
        refundResult = res as unknown as Record<string, unknown>;
        refundId = res.refundId;
      }
    }

    await disputeRepository.resolveDisputeAtomically({
      disputeId: existing.id,
      adminId: input.adminId,
      outcome: input.outcome,
      resolutionNotes: input.resolutionNotes.trim(),
      resolvedAmount: input.resolvedAmount ?? (refundResult ? Number(refundResult.approvedAmount || 0) : undefined),
      overrideReturnDecision: Boolean(input.overrideReturnDecision),
      refundId,
    });

    const updated = await disputeRepository.findById(existing.id, true);
    if (!updated) {
      throw new NotFoundError('Dispute not found after resolution.');
    }

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.DISPUTE_RESOLVED, {
        disputeId: updated.id,
        disputeNumber: updated.disputeNumber,
        orderId: updated.orderId,
        orderNumber: updated.orderNumber || updated.orderId,
        customerId: updated.customerId,
        sellerId: updated.sellerId || null,
        outcome: updated.status,
        resolutionNotes: updated.resolutionNotes || input.resolutionNotes.trim(),
        resolvedAmount: updated.resolvedAmount ?? null,
        currency: updated.currency,
      }),
    );

    return {
      ...updated,
      refundResult,
    };
  };
};
