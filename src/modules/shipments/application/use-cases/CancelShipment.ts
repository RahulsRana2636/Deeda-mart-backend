import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { CancelShipmentInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import { isShipmentCancellable, type CourierCode } from '../../domain/entities/Shipment.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface CancelShipmentDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
}

export type CancelShipmentUseCase = (input: CancelShipmentInputDTO) => Promise<ShipmentDTO>;

export const createCancelShipment = ({
  shipmentRepository,
  providerRegistry,
}: CancelShipmentDependencies): CancelShipmentUseCase => {
  return async (input: CancelShipmentInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can cancel shipments.');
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
    if (!isShipmentCancellable(shipment.status)) {
      throw new ValidationError(
        `Shipment cannot be cancelled once picked up (current status: ${shipment.status}).`,
      );
    }

    const provider = providerRegistry.get(shipment.provider);
    await provider.cancelShipment({
      trackingNumber: shipment.trackingNumber,
      courierCode: shipment.courierCode as CourierCode,
      reason: input.reason,
    });

    const reasonText = input.reason?.trim() || 'Shipment cancelled before pickup.';
    return shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: 'cancelled',
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'seller',
      eventCode: 'SHIPMENT_CANCELLED',
      description: reasonText,
      location: shipment.currentLocation,
    });
  };
};
