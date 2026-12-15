import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { ConfirmDeliveryInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import { canTransitionShipment } from '../../domain/entities/Shipment.js';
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

export interface ConfirmDeliveryDependencies {
  shipmentRepository: ShipmentRepository;
  mediaStorage: MediaStoragePort;
  eventBus?: IEventBus;
}

export type ConfirmDeliveryUseCase = (input: ConfirmDeliveryInputDTO) => Promise<ShipmentDTO>;

export const createConfirmDelivery = ({
  shipmentRepository,
  mediaStorage,
  eventBus,
}: ConfirmDeliveryDependencies): ConfirmDeliveryUseCase => {
  return async (input: ConfirmDeliveryInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can confirm delivery.');
    }
    if (!input.shipmentId?.trim()) {
      throw new ValidationError('Shipment ID is required.');
    }
    if (!input.receiverName?.trim()) {
      throw new ValidationError('Receiver name is required for delivery confirmation.');
    }

    const shipment = await shipmentRepository.findById(input.shipmentId.trim());
    if (!shipment) {
      throw new NotFoundError(`Shipment ${input.shipmentId} not found.`);
    }
    if (input.userRole !== 'admin' && shipment.sellerId !== input.userId) {
      throw new ForbiddenError('You do not own this shipment.');
    }
    if (!canTransitionShipment(shipment.status, 'delivered')) {
      throw new ValidationError(
        `Shipment cannot be marked delivered from "${shipment.status}". Move it to "out_for_delivery" first.`,
      );
    }

    let podImageUrl: string | null = null;
    let podPublicId: string | null = null;

    const hasImage = Boolean(
      (input.podFileBuffer && input.podFileBuffer.length > 0) ||
        (input.podImageDataUri && input.podImageDataUri.trim() !== ''),
    );

    if (hasImage) {
      const uploadResult = await mediaStorage.uploadImage({
        fileBuffer: input.podFileBuffer,
        dataUri: input.podImageDataUri,
        mimeType: input.podMimeType,
        fileName: input.podFileName,
        folder: `pod/${shipment.orderId}`,
        publicId: `pod_${shipment.shipmentNumber}_${Date.now()}`,
      });
      podImageUrl = uploadResult.url;
      podPublicId = uploadResult.publicId;
    }

    const receiverName = input.receiverName.trim();
    const location =
      input.location?.trim() || shipment.shippingAddressSnapshot?.city || shipment.currentLocation;

    const updated = await shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: 'delivered',
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'courier',
      eventCode: 'DELIVERED',
      description: `Delivered to ${receiverName}${podImageUrl ? ' (Proof of Delivery captured)' : ''}.`,
      location: location || null,
      podImageUrl,
      podPublicId,
      podReceiverName: receiverName,
      podNotes: input.notes?.trim() || null,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_DELIVERED, {
        shipmentId: updated.id,
        shipmentNumber: updated.shipmentNumber,
        orderId: updated.orderId,
        sellerOrderId: updated.sellerOrderId,
        trackingNumber: updated.trackingNumber,
        trackingUrl: updated.trackingUrl,
        courierName: updated.courierName,
        receiverName,
        podImageUrl,
        deliveredAt: updated.deliveredAt,
      }),
    );

    return updated;
  };
};
