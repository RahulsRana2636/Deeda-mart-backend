import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { RecordFailedDeliveryInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import {
  FAILURE_REASON_LABELS,
  canTransitionShipment,
  type DeliveryFailureReasonCode,
} from '../../domain/entities/Shipment.js';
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

export interface RecordFailedDeliveryDependencies {
  shipmentRepository: ShipmentRepository;
  eventBus?: IEventBus;
}

export type RecordFailedDeliveryUseCase = (
  input: RecordFailedDeliveryInputDTO,
) => Promise<ShipmentDTO>;

export const createRecordFailedDelivery = ({
  shipmentRepository,
  eventBus,
}: RecordFailedDeliveryDependencies): RecordFailedDeliveryUseCase => {
  return async (input: RecordFailedDeliveryInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can record failed delivery attempts.');
    }
    if (!input.shipmentId?.trim()) {
      throw new ValidationError('Shipment ID is required.');
    }

    const shipment = await shipmentRepository.findById(input.shipmentId.trim());
    if (!shipment) {
      throw new NotFoundError(`Shipment ${input.shipmentId} not found.`);
    }
    if (input.userRole !== 'admin' && shipment.sellerId !== input.userId) {
      throw new ForbiddenError('You do not own this shipment.');
    }
    if (!canTransitionShipment(shipment.status, 'delivery_failed')) {
      throw new ValidationError(
        `Failed delivery can only be recorded when shipment is "out_for_delivery" (current: ${shipment.status}).`,
      );
    }

    const code = String(input.reasonCode || 'CUSTOMER_UNAVAILABLE').trim().toUpperCase();
    const label =
      FAILURE_REASON_LABELS[code as DeliveryFailureReasonCode] || input.reasonDetails?.trim() || code;
    const reasonText = input.reasonDetails?.trim()
      ? `${label} (${input.reasonDetails.trim()})`
      : label;

    const nextRetryAt = input.nextRetryAt
      ? new Date(input.nextRetryAt).toISOString()
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const updated = await shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: 'delivery_failed',
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'courier',
      eventCode: `DELIVERY_FAILED_${code}`,
      description: `Delivery attempt #${shipment.deliveryAttempts + 1} failed: ${reasonText}`,
      location: input.location?.trim() || shipment.shippingAddressSnapshot?.city || shipment.currentLocation,
      failureReason: reasonText,
      nextRetryAt,
      metadata: { reasonCode: code },
    });

    if (updated.status === 'rto_initiated') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_RTO_INITIATED, {
          shipmentId: updated.id,
          shipmentNumber: updated.shipmentNumber,
          orderId: updated.orderId,
          sellerOrderId: updated.sellerOrderId,
          trackingNumber: updated.trackingNumber,
          trackingUrl: updated.trackingUrl,
          courierName: updated.courierName,
          reason: reasonText,
          attempts: updated.deliveryAttempts,
        }),
      );
    } else {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_DELIVERY_FAILED, {
          shipmentId: updated.id,
          shipmentNumber: updated.shipmentNumber,
          orderId: updated.orderId,
          sellerOrderId: updated.sellerOrderId,
          trackingNumber: updated.trackingNumber,
          trackingUrl: updated.trackingUrl,
          courierName: updated.courierName,
          reason: reasonText,
          attempts: updated.deliveryAttempts,
          maxAttempts: updated.maxDeliveryAttempts,
          nextRetryAt: updated.nextRetryAt,
        }),
      );
    }

    return updated;
  };
};
