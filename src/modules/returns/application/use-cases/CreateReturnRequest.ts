import type { ReturnRepository } from '../ports/ReturnRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import type { CreateReturnRequestInputDTO, ReturnRequestDTO } from '../dto/ReturnDTO.js';
import { RETURN_REASON_CODES } from '../../domain/entities/ReturnRequest.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface CreateReturnRequestDependencies {
  returnRepository: ReturnRepository;
  mediaStorage: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  eventBus?: IEventBus;
  defaultReturnWindowDays?: number;
  maxEvidenceImages?: number;
}

export type CreateReturnRequestUseCase = (
  input: CreateReturnRequestInputDTO,
) => Promise<ReturnRequestDTO>;

export const createCreateReturnRequest = ({
  returnRepository,
  mediaStorage,
  mediaUseCases,
  eventBus,
  defaultReturnWindowDays = 7,
  maxEvidenceImages = 5,
}: CreateReturnRequestDependencies): CreateReturnRequestUseCase => {
  return async (input) => {
    if (!input.customerId) {
      throw new UnauthorizedError('Authentication required to request a return.');
    }
    if (!input.orderId?.trim() || !input.sellerOrderId?.trim()) {
      throw new ValidationError('orderId and sellerOrderId are required.');
    }
    if (!RETURN_REASON_CODES.includes(input.reasonCode)) {
      throw new ValidationError('Invalid return reason selected.');
    }
    if (!['refund', 'replacement', 'exchange'].includes(input.resolutionType || 'refund')) {
      throw new ValidationError('resolutionType must be refund, replacement, or exchange.');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError('At least one item must be selected for return.');
    }
    for (const item of input.items) {
      if (!item.orderItemId?.trim() || !Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ValidationError('Each return item requires a valid orderItemId and positive integer quantity.');
      }
    }

    const evidenceInputs = Array.isArray(input.evidence) ? input.evidence : [];
    if (evidenceInputs.length > maxEvidenceImages) {
      throw new ValidationError(`At most ${maxEvidenceImages} evidence images can be uploaded per return.`);
    }

    const uploadedEvidence: Array<{
      imageUrl: string;
      publicId?: string | null;
      caption?: string | null;
      mediaAssetId?: string | null;
      width?: number | null;
      height?: number | null;
      format?: string | null;
      bytes?: number | null;
    }> = [];
    for (let i = 0; i < evidenceInputs.length; i += 1) {
      const ev = evidenceInputs[i];
      if (ev.imageDataUri && ev.imageDataUri.trim() !== '') {
        const uploaded = await mediaStorage.uploadImage({
          dataUri: ev.imageDataUri.trim(),
          mimeType: ev.mimeType,
          fileName: ev.fileName,
          folder: `returns/${input.orderId.trim()}`,
          publicId: `ret_${input.sellerOrderId.trim().slice(0, 8)}_${Date.now()}_${i}`,
        });
        let mediaAssetId: string | null = null;
        if (mediaUseCases) {
          const asset = await mediaUseCases.recordEntityMediaMetadata({
            secureUrl: uploaded.url,
            publicId: uploaded.publicId,
            assetId: uploaded.assetId ?? null,
            provider: uploaded.provider,
            folder: 'returns',
            format: uploaded.format,
            width: uploaded.width ?? null,
            height: uploaded.height ?? null,
            bytes: uploaded.bytes,
            altText: ev.caption?.trim() || `Return evidence ${i + 1}`,
            entityType: 'return',
            entityId: input.orderId.trim(),
            slot: 'evidence',
            uploadedBy: input.customerId.trim(),
          });
          mediaAssetId = asset?.id ?? null;
        }
        uploadedEvidence.push({
          imageUrl: uploaded.url,
          publicId: uploaded.publicId,
          caption: ev.caption?.trim() || null,
          mediaAssetId,
          width: uploaded.width ?? null,
          height: uploaded.height ?? null,
          format: uploaded.format,
          bytes: uploaded.bytes,
        });
      } else if (ev.imageUrl && /^https?:\/\//i.test(ev.imageUrl.trim())) {
        uploadedEvidence.push({
          imageUrl: ev.imageUrl.trim(),
          publicId: null,
          caption: ev.caption?.trim() || null,
        });
      }
    }

    const created = await returnRepository.createReturnRequestAtomically({
      orderId: input.orderId.trim(),
      sellerOrderId: input.sellerOrderId.trim(),
      customerId: input.customerId.trim(),
      userRole: input.userRole || 'user',
      resolutionType: input.resolutionType || 'refund',
      reasonCode: input.reasonCode,
      reasonDetails: input.reasonDetails?.trim() || undefined,
      items: input.items.map((item) => ({
        orderItemId: item.orderItemId.trim(),
        quantity: item.quantity,
        replacementProductId: item.replacementProductId?.trim() || undefined,
        replacementVariant: item.replacementVariant || undefined,
      })),
      evidence: uploadedEvidence,
      payoutDestination: input.payoutDestination || {},
      idempotencyKey: input.idempotencyKey?.trim() || undefined,
      defaultWindowDays: defaultReturnWindowDays,
    });

    const fullReturn = await returnRepository.findById(created.returnId);
    if (!fullReturn) {
      throw new ValidationError('Return request was created but could not be loaded.');
    }

    if (!created.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.RETURN_REQUESTED, {
          returnId: fullReturn.id,
          orderId: fullReturn.orderId,
          orderNumber: fullReturn.orderNumber || created.orderNumber || fullReturn.orderId,
          sellerOrderId: fullReturn.sellerOrderId,
          customerId: fullReturn.customerId,
          sellerId: fullReturn.sellerId,
          shopName: fullReturn.shopName || created.shopName || 'Seller Store',
          reason: fullReturn.reasonDetails
            ? `${fullReturn.reasonCode.replace(/_/g, ' ')}: ${fullReturn.reasonDetails}`
            : fullReturn.reasonCode.replace(/_/g, ' '),
          items: fullReturn.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            lineTotal: item.refundableLineAmount,
          })),
        }),
      );
    }

    return {
      ...fullReturn,
      isIdempotentReplay: created.isIdempotentReplay,
    };
  };
};
