import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShipmentDTO, UpdateShipmentStatusInputDTO } from '../dto/ShipmentDTO.js';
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

export interface UpdateShipmentStatusDependencies {
  shipmentRepository: ShipmentRepository;
  eventBus?: IEventBus;
}

export type UpdateShipmentStatusUseCase = (
  input: UpdateShipmentStatusInputDTO,
) => Promise<ShipmentDTO>;

const ALLOWED_SCAN_STATUSES = new Set([
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'rto_initiated',
  'rto_delivered',
]);

const DEFAULT_DESCRIPTIONS: Record<string, (courier: string, location?: string) => string> = {
  picked_up: (c, loc) => `Package picked up by ${c} executive${loc ? ` at ${loc}` : ''}.`,
  in_transit: (c, loc) => `In transit via ${c} hub${loc ? ` (${loc})` : ''}.`,
  out_for_delivery: (c, loc) => `Out for delivery with ${c} delivery partner${loc ? ` in ${loc}` : ''}.`,
  rto_initiated: (c, loc) => `Return to Origin (RTO) initiated by ${c}${loc ? ` from ${loc}` : ''}.`,
  rto_delivered: (c, loc) => `RTO package returned to seller via ${c}${loc ? ` at ${loc}` : ''}.`,
};

const EVENT_CODES: Record<string, string> = {
  picked_up: 'PICKED_UP',
  in_transit: 'IN_TRANSIT',
  out_for_delivery: 'OUT_FOR_DELIVERY',
  rto_initiated: 'RTO_INITIATED',
  rto_delivered: 'RTO_DELIVERED',
};

export const createUpdateShipmentStatus = ({
  shipmentRepository,
  eventBus,
}: UpdateShipmentStatusDependencies): UpdateShipmentStatusUseCase => {
  return async (input: UpdateShipmentStatusInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can update shipment tracking.');
    }
    if (!input.shipmentId?.trim()) {
      throw new ValidationError('Shipment ID is required.');
    }
    if (!ALLOWED_SCAN_STATUSES.has(input.newStatus)) {
      throw new ValidationError(`Invalid shipment scan status: ${input.newStatus}`);
    }

    const shipment = await shipmentRepository.findById(input.shipmentId.trim());
    if (!shipment) {
      throw new NotFoundError(`Shipment ${input.shipmentId} not found.`);
    }
    if (input.userRole !== 'admin' && shipment.sellerId !== input.userId) {
      throw new ForbiddenError('You do not own this shipment.');
    }
    if (!canTransitionShipment(shipment.status, input.newStatus)) {
      throw new ValidationError(
        `Cannot move shipment from "${shipment.status}" to "${input.newStatus}".`,
      );
    }

    const location = input.location?.trim() || shipment.shippingAddressSnapshot?.city || shipment.currentLocation;
    const description =
      input.description?.trim() ||
      DEFAULT_DESCRIPTIONS[input.newStatus](shipment.courierName, location || undefined);

    const updated = await shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: input.newStatus,
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'courier',
      eventCode: EVENT_CODES[input.newStatus] || 'TRACKING_UPDATE',
      description,
      location: location || null,
    });

    if (updated.status === 'in_transit' || updated.status === 'picked_up') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_IN_TRANSIT, {
          shipmentId: updated.id,
          shipmentNumber: updated.shipmentNumber,
          orderId: updated.orderId,
          sellerOrderId: updated.sellerOrderId,
          trackingNumber: updated.trackingNumber,
          trackingUrl: updated.trackingUrl,
          courierName: updated.courierName,
          estimatedDeliveryAt: updated.estimatedDeliveryAt,
          location: updated.currentLocation,
          status: updated.status,
        }),
      );
    } else if (updated.status === 'out_for_delivery') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_OUT_FOR_DELIVERY, {
          shipmentId: updated.id,
          shipmentNumber: updated.shipmentNumber,
          orderId: updated.orderId,
          sellerOrderId: updated.sellerOrderId,
          trackingNumber: updated.trackingNumber,
          trackingUrl: updated.trackingUrl,
          courierName: updated.courierName,
          estimatedDeliveryAt: updated.estimatedDeliveryAt,
          location: updated.currentLocation,
        }),
      );
    } else if (updated.status === 'rto_initiated') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_RTO_INITIATED, {
          shipmentId: updated.id,
          shipmentNumber: updated.shipmentNumber,
          orderId: updated.orderId,
          sellerOrderId: updated.sellerOrderId,
          trackingNumber: updated.trackingNumber,
          trackingUrl: updated.trackingUrl,
          courierName: updated.courierName,
          reason: description,
        }),
      );
    }

    return updated;
  };
};
