import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { CourierRateQuoteDTO } from '../dto/ShipmentDTO.js';
import { computePackageSpecsFromItems } from '../../domain/entities/Shipment.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface GetShippingRatesInput {
  sellerOrderId: string;
  weightGrams?: number;
  provider?: string;
  userId: string;
  userRole: string;
}

export interface GetShippingRatesDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
}

export type GetShippingRatesUseCase = (
  input: GetShippingRatesInput,
) => Promise<CourierRateQuoteDTO[]>;

export const createGetShippingRates = ({
  shipmentRepository,
  providerRegistry,
}: GetShippingRatesDependencies): GetShippingRatesUseCase => {
  return async (input: GetShippingRatesInput): Promise<CourierRateQuoteDTO[]> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can fetch shipping rates.');
    }
    if (!input.sellerOrderId?.trim()) {
      throw new ValidationError('Seller order ID is required.');
    }

    const ctx = await shipmentRepository.getSellerOrderContext(input.sellerOrderId.trim());
    if (!ctx) {
      throw new NotFoundError(`Seller order ${input.sellerOrderId} not found.`);
    }
    if (input.userRole !== 'admin' && ctx.sellerId !== input.userId) {
      throw new ForbiddenError('You do not own this seller order.');
    }

    const derivedSpecs = computePackageSpecsFromItems(ctx.items);
    const weightGrams =
      input.weightGrams && input.weightGrams > 0
        ? input.weightGrams
        : derivedSpecs.weightGrams;
    const isCod = ctx.paymentMethod === 'cod' && ctx.paymentStatus !== 'paid';
    const provider = providerRegistry.get(input.provider);

    return provider.calculateRates({
      originLocation: ctx.shopLocation,
      destinationPostalCode: ctx.shippingAddressSnapshot?.postalCode || '110001',
      destinationState: ctx.shippingAddressSnapshot?.state || 'Delhi',
      weightGrams,
      isCod,
      codAmount: isCod ? ctx.totalAmount : 0,
    });
  };
};
