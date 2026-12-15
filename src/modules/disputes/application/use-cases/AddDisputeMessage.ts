import type { DisputeRepository } from '../ports/DisputeRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { AddDisputeMessageInputDTO, DisputeDTO } from '../dto/DisputeDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface AddDisputeMessageDependencies {
  disputeRepository: DisputeRepository;
  mediaStorage: MediaStoragePort;
}

export type AddDisputeMessageUseCase = (input: AddDisputeMessageInputDTO) => Promise<DisputeDTO>;

export const createAddDisputeMessage = ({
  disputeRepository,
  mediaStorage,
}: AddDisputeMessageDependencies): AddDisputeMessageUseCase => {
  return async (input) => {
    if (!input.senderId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!input.message?.trim()) {
      throw new ValidationError('Message text is required.');
    }

    const dispute = await disputeRepository.findById(input.disputeId, input.senderRole === 'admin');
    if (!dispute) {
      throw new NotFoundError(`Dispute ${input.disputeId} not found.`);
    }

    const isAdmin = input.senderRole === 'admin';
    const isCustomer = dispute.customerId === input.senderId;
    const isSeller = dispute.sellerId === input.senderId;

    if (!isAdmin && !isCustomer && !isSeller) {
      throw new ForbiddenError('You do not have permission to participate in this dispute.');
    }

    if (input.isInternalAdminNote && !isAdmin) {
      throw new ForbiddenError('Only administrators can add internal notes.');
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
          folder: `disputes/${dispute.orderId}`,
          publicId: `dsp_msg_${Date.now()}_${i}`,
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

    const normalizedRole = isAdmin ? 'admin' : isSeller ? 'shopkeeper' : 'customer';

    await disputeRepository.addMessage({
      disputeId: dispute.id,
      senderId: input.senderId,
      senderRole: normalizedRole,
      message: input.message.trim(),
      isInternalAdminNote: Boolean(input.isInternalAdminNote && isAdmin),
      evidence: uploadedEvidence,
    });

    if (!input.isInternalAdminNote && ['open', 'awaiting_seller', 'awaiting_customer'].includes(dispute.status)) {
      const nextStatus =
        normalizedRole === 'shopkeeper'
          ? 'under_review'
          : normalizedRole === 'admin'
            ? 'under_review'
            : dispute.status;
      if (nextStatus !== dispute.status) {
        await disputeRepository.updateDisputeStatus(dispute.id, nextStatus);
      }
    }

    const updated = await disputeRepository.findById(dispute.id, isAdmin);
    if (!updated) {
      throw new NotFoundError('Dispute not found after update.');
    }
    return updated;
  };
};
