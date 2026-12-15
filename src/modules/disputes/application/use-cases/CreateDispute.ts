import type { DisputeRepository } from '../ports/DisputeRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { CreateDisputeInputDTO, DisputeDTO } from '../dto/DisputeDTO.js';
import { DISPUTE_CATEGORIES } from '../../domain/entities/Dispute.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface CreateDisputeDependencies {
  disputeRepository: DisputeRepository;
  mediaStorage: MediaStoragePort;
  eventBus?: IEventBus;
}

export type CreateDisputeUseCase = (input: CreateDisputeInputDTO) => Promise<DisputeDTO>;

export const createCreateDispute = ({
  disputeRepository,
  mediaStorage,
  eventBus,
}: CreateDisputeDependencies): CreateDisputeUseCase => {
  return async (input) => {
    if (!input.customerId) {
      throw new UnauthorizedError('Authentication required to raise a dispute.');
    }
    if (!input.orderId?.trim()) {
      throw new ValidationError('orderId is required.');
    }
    if (!DISPUTE_CATEGORIES.includes(input.category)) {
      throw new ValidationError('Invalid dispute category.');
    }
    if (!input.title?.trim() || input.title.trim().length < 4) {
      throw new ValidationError('A dispute title (minimum 4 characters) is required.');
    }
    if (!input.description?.trim() || input.description.trim().length < 10) {
      throw new ValidationError('A detailed dispute description (minimum 10 characters) is required.');
    }
    if (input.claimedAmount !== undefined && input.claimedAmount < 0) {
      throw new ValidationError('claimedAmount cannot be negative.');
    }

    const evidenceInputs = Array.isArray(input.evidence) ? input.evidence.slice(0, 5) : [];
    const uploadedEvidence: Array<{ imageUrl: string; publicId?: string | null; caption?: string | null }> = [];
    for (let i = 0; i < evidenceInputs.length; i += 1) {
      const ev = evidenceInputs[i];
      if (ev.imageDataUri && ev.imageDataUri.trim() !== '') {
        const uploaded = await mediaStorage.uploadImage({
          dataUri: ev.imageDataUri.trim(),
          mimeType: ev.mimeType,
          fileName: ev.fileName,
          folder: `disputes/${input.orderId.trim()}`,
          publicId: `dsp_${Date.now()}_${i}`,
        });
        uploadedEvidence.push({
          imageUrl: uploaded.url,
          publicId: uploaded.publicId,
          caption: ev.caption?.trim() || null,
        });
      } else if (ev.imageUrl && /^https?:\/\//i.test(ev.imageUrl.trim())) {
        uploadedEvidence.push({
          imageUrl: ev.imageUrl.trim(),
          publicId: null,
          caption: ev.caption?.trim() || null,
        });
      }
    }

    const created = await disputeRepository.createDisputeAtomically({
      orderId: input.orderId.trim(),
      sellerOrderId: input.sellerOrderId?.trim() || undefined,
      returnRequestId: input.returnRequestId?.trim() || undefined,
      refundId: input.refundId?.trim() || undefined,
      customerId: input.customerId,
      userRole: input.userRole || 'user',
      category: input.category,
      title: input.title.trim(),
      description: input.description.trim(),
      claimedAmount: input.claimedAmount ?? 0,
      priority: input.priority || 'normal',
      evidence: uploadedEvidence,
      idempotencyKey: input.idempotencyKey?.trim() || undefined,
    });

    const full = await disputeRepository.findById(created.disputeId, false);
    if (!full) {
      throw new ValidationError('Dispute created but could not be loaded.');
    }

    if (!created.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.ORDER_DISPUTED, {
          disputeId: full.id,
          orderId: full.orderId,
          orderNumber: full.orderNumber || created.orderNumber || full.orderId,
          customerId: full.customerId,
          reason: `${full.title} — ${full.description}`,
          amount: full.claimedAmount,
          currency: full.currency,
        }),
      );
    }

    return {
      ...full,
      isIdempotentReplay: created.isIdempotentReplay,
    };
  };
};
