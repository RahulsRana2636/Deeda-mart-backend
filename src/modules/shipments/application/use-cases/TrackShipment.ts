import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { PublicTrackingDTO } from '../dto/ShipmentDTO.js';
import { ShipmentMapper } from '../../infrastructure/mappers/ShipmentMapper.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface TrackShipmentInput {
  trackingNumber: string;
  requestingUser?: {
    id: string;
    role: string;
  } | null;
}

export interface TrackShipmentDependencies {
  shipmentRepository: ShipmentRepository;
}

export type TrackShipmentUseCase = (input: TrackShipmentInput) => Promise<PublicTrackingDTO>;

export const createTrackShipment = ({
  shipmentRepository,
}: TrackShipmentDependencies): TrackShipmentUseCase => {
  return async (input: TrackShipmentInput): Promise<PublicTrackingDTO> => {
    const trackingNumber = input.trackingNumber?.trim();
    if (!trackingNumber) {
      throw new ValidationError('Tracking number is required.');
    }

    const shipment = await shipmentRepository.findByTrackingNumber(trackingNumber);
    if (!shipment) {
      throw new NotFoundError(`No shipment found for tracking number "${trackingNumber}".`);
    }

    let includeAuthenticatedDetails = false;
    if (input.requestingUser?.id) {
      const { id, role } = input.requestingUser;
      if (role === 'admin') {
        includeAuthenticatedDetails = true;
      } else if (role === 'shopkeeper' && shipment.sellerId === id) {
        includeAuthenticatedDetails = true;
      } else {
        const ownerId = await shipmentRepository.findOrderOwnerId(shipment.orderId);
        if (ownerId && ownerId === id) {
          includeAuthenticatedDetails = true;
        }
      }
    }

    return ShipmentMapper.toPublicTrackingDTO(shipment, includeAuthenticatedDetails);
  };
};
