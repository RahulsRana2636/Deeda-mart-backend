import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { AssignCourierInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import { validateCourierAndService } from '../../domain/entities/Shipment.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface AssignCourierDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
}

export type AssignCourierUseCase = (input: AssignCourierInputDTO) => Promise<ShipmentDTO>;

export const createAssignCourier = ({
  shipmentRepository,
  providerRegistry,
}: AssignCourierDependencies): AssignCourierUseCase => {
  return async (input: AssignCourierInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can assign couriers.');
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
        `Courier can only be changed before pickup is scheduled (current status: ${shipment.status}).`,
      );
    }

    const { courier, service } = validateCourierAndService(
      input.courierCode,
      input.serviceType || shipment.serviceType || 'surface',
    );

    const provider = providerRegistry.get(shipment.provider);
    const providerResult = await provider.createShipment({
      sellerOrderId: shipment.sellerOrderId,
      sellerOrderNumber: shipment.sellerOrderNumber || shipment.shipmentNumber,
      courierCode: courier.code,
      serviceType: service,
      destinationPostalCode: shipment.shippingAddressSnapshot?.postalCode || '110001',
      destinationCity: shipment.shippingAddressSnapshot?.city || 'New Delhi',
      destinationState: shipment.shippingAddressSnapshot?.state || 'Delhi',
      weightGrams: shipment.weightGrams,
      dimensionsCm: shipment.dimensionsCm,
      isCod: shipment.isCod,
      codAmount: shipment.codAmount,
    });

    return shipmentRepository.reassignCourier({
      shipmentId: shipment.id,
      provider: providerResult.provider,
      courierCode: providerResult.courierCode,
      courierName: providerResult.courierName,
      serviceType: providerResult.serviceType,
      trackingNumber: providerResult.trackingNumber,
      trackingUrl: providerResult.trackingUrl,
      estimatedDeliveryAt: providerResult.estimatedDeliveryAt,
      shippingCost: providerResult.shippingCost,
      actorId: input.userId,
      actorType: input.userRole === 'admin' ? 'admin' : 'seller',
      description: `Courier reassigned from ${shipment.courierName} (${shipment.trackingNumber}) to ${providerResult.courierName} (${providerResult.trackingNumber})`,
    });
  };
};
