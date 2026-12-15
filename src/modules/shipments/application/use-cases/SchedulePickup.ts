import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { SchedulePickupInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import type { CourierCode } from '../../domain/entities/Shipment.js';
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

export interface SchedulePickupDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
  eventBus?: IEventBus;
}

export type SchedulePickupUseCase = (input: SchedulePickupInputDTO) => Promise<ShipmentDTO>;

export const createSchedulePickup = ({
  shipmentRepository,
  providerRegistry,
  eventBus,
}: SchedulePickupDependencies): SchedulePickupUseCase => {
  return async (input: SchedulePickupInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can schedule pickups.');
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
    if (shipment.status !== 'label_created') {
      throw new ValidationError(
        `Pickup can only be scheduled when shipment is in "label_created" status (current: ${shipment.status}).`,
      );
    }

    const provider = providerRegistry.get(shipment.provider);
    const pickupResult = await provider.schedulePickup({
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber,
      courierCode: shipment.courierCode as CourierCode,
      pickupDate: input.pickupDate,
      pickupSlot: input.pickupSlot,
    });

    const updated = await shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: 'pickup_scheduled',
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'seller',
      eventCode: 'PICKUP_SCHEDULED',
      description: pickupResult.description,
      location: shipment.shopLocation || shipment.shopName || 'Seller Warehouse',
      pickupScheduledAt: pickupResult.pickupScheduledAt,
      pickupSlot: pickupResult.pickupSlot,
      pickupToken: pickupResult.pickupToken,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_PICKUP_SCHEDULED, {
        shipmentId: updated.id,
        shipmentNumber: updated.shipmentNumber,
        orderId: updated.orderId,
        sellerOrderId: updated.sellerOrderId,
        trackingNumber: updated.trackingNumber,
        trackingUrl: updated.trackingUrl,
        courierName: updated.courierName,
        estimatedDeliveryAt: updated.estimatedDeliveryAt,
        pickupScheduledAt: updated.pickupScheduledAt,
        pickupSlot: updated.pickupSlot,
      }),
    );

    return updated;
  };
};
