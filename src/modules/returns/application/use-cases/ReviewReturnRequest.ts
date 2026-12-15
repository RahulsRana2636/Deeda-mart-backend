import type { ReturnRepository } from '../ports/ReturnRepository.js';
import type { ReviewReturnRequestInputDTO, ReturnRequestDTO } from '../dto/ReturnDTO.js';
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

export interface ReviewReturnRequestDependencies {
  returnRepository: ReturnRepository;
  eventBus?: IEventBus;
}

export type ReviewReturnRequestUseCase = (
  input: ReviewReturnRequestInputDTO,
) => Promise<ReturnRequestDTO>;

export const createReviewReturnRequest = ({
  returnRepository,
  eventBus,
}: ReviewReturnRequestDependencies): ReviewReturnRequestUseCase => {
  return async (input) => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required to review return requests.');
    }
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers or administrators can review return requests.');
    }
    if (!input.returnId?.trim()) {
      throw new ValidationError('returnId is required.');
    }

    if (input.decision === 'rejected' && !input.rejectionReason?.trim()) {
      throw new ValidationError('Rejection reason is required when rejecting a return request.');
    }

    if (input.decision === 'overridden_approved') {
      if (input.actorRole !== 'admin') {
        throw new ForbiddenError('Only administrators can override a return decision.');
      }
      if (!input.overrideReason?.trim()) {
        throw new ValidationError('An override reason is required when overriding a return decision.');
      }
    }

    if (input.approvedRefundAmount !== undefined && input.approvedRefundAmount < 0) {
      throw new ValidationError('approvedRefundAmount cannot be negative.');
    }

    await returnRepository.reviewReturnRequestAtomically({
      returnId: input.returnId.trim(),
      actorId: input.actorId,
      actorRole: input.actorRole,
      decision: input.decision,
      rejectionReason: input.rejectionReason?.trim(),
      sellerNotes: input.sellerNotes?.trim(),
      overrideReason: input.overrideReason?.trim(),
      approvedRefundAmount: input.approvedRefundAmount,
    });

    const updated = await returnRepository.findById(input.returnId.trim());
    if (!updated) {
      throw new NotFoundError(`Return request ${input.returnId} not found.`);
    }

    if (input.decision === 'approved' || input.decision === 'rejected' || input.decision === 'overridden_approved') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.RETURN_DECISION, {
          returnId: updated.id,
          orderId: updated.orderId,
          orderNumber: updated.orderNumber || updated.orderId,
          customerId: updated.customerId,
          decision: input.decision === 'rejected' ? 'rejected' : 'approved',
          reason:
            input.decision === 'rejected'
              ? updated.rejectionReason || undefined
              : updated.adminOverrideReason || updated.sellerNotes || undefined,
          refundAmount: updated.approvedRefundAmount ?? updated.requestedRefundAmount,
          currency: updated.currency,
        }),
      );
    }

    return updated;
  };
};
