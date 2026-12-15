import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShipmentDTO } from '../dto/ShipmentDTO.js';
import { ShippingLabelService } from '../../infrastructure/services/ShippingLabelService.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export type LabelFormat = 'pdf' | 'html' | 'json';

export interface GetShippingLabelInput {
  shipmentId: string;
  format?: LabelFormat;
  userId: string;
  userRole: string;
}

export interface GetShippingLabelResult {
  shipment: ShipmentDTO;
  pdfBuffer?: Buffer;
  htmlContent?: string;
}

export interface GetShippingLabelDependencies {
  shipmentRepository: ShipmentRepository;
}

export type GetShippingLabelUseCase = (
  input: GetShippingLabelInput,
) => Promise<GetShippingLabelResult>;

export const createGetShippingLabel = ({
  shipmentRepository,
}: GetShippingLabelDependencies): GetShippingLabelUseCase => {
  return async (input: GetShippingLabelInput): Promise<GetShippingLabelResult> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can download shipping labels.');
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

    const format = input.format || 'pdf';
    if (format === 'json') {
      return { shipment };
    }
    if (format === 'html') {
      return {
        shipment,
        htmlContent: ShippingLabelService.renderHtml(shipment),
      };
    }

    return {
      shipment,
      pdfBuffer: ShippingLabelService.renderPdf(shipment),
    };
  };
};
