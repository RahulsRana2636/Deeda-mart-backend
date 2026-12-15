import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { CreateShipmentInputDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import {
  computePackageSpecsFromItems,
  validateCourierAndService,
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

export interface CreateShipmentDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
  defaultProvider?: string;
  maxDeliveryAttempts?: number;
  eventBus?: IEventBus;
}

export type CreateShipmentUseCase = (input: CreateShipmentInputDTO) => Promise<ShipmentDTO>;

export const createCreateShipment = ({
  shipmentRepository,
  providerRegistry,
  defaultProvider = 'mock',
  maxDeliveryAttempts = 3,
  eventBus,
}: CreateShipmentDependencies): CreateShipmentUseCase => {
  return async (input: CreateShipmentInputDTO): Promise<ShipmentDTO> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required to create a shipment.');
    }
    if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can create shipments.');
    }
    if (!input.sellerOrderId?.trim()) {
      throw new ValidationError('Seller order ID is required.');
    }

    const ctx = await shipmentRepository.getSellerOrderContext(input.sellerOrderId.trim());
    if (!ctx) {
      throw new NotFoundError(`Seller order ${input.sellerOrderId} not found.`);
    }
    if (input.userRole !== 'admin' && ctx.sellerId !== input.userId) {
      throw new ForbiddenError('You do not have permission to ship this seller order.');
    }

    const { courier, service } = validateCourierAndService(
      input.courierCode || 'delhivery',
      input.serviceType || 'surface',
    );

    const derivedSpecs = computePackageSpecsFromItems(ctx.items, input.items);

    const weightGrams =
      input.weightGrams !== undefined && input.weightGrams !== null
        ? Math.round(Number(input.weightGrams))
        : derivedSpecs.weightGrams;
    if (!Number.isFinite(weightGrams) || weightGrams <= 0) {
      throw new ValidationError('Weight in grams must be a positive number.');
    }

    const dimensionsCm = {
      length: Math.max(
        1,
        Number(
          input.dimensionsCm?.length && Number(input.dimensionsCm.length) > 0
            ? input.dimensionsCm.length
            : derivedSpecs.dimensionsCm.length,
        ),
      ),
      width: Math.max(
        1,
        Number(
          input.dimensionsCm?.width && Number(input.dimensionsCm.width) > 0
            ? input.dimensionsCm.width
            : derivedSpecs.dimensionsCm.width,
        ),
      ),
      height: Math.max(
        1,
        Number(
          input.dimensionsCm?.height && Number(input.dimensionsCm.height) > 0
            ? input.dimensionsCm.height
            : derivedSpecs.dimensionsCm.height,
        ),
      ),
    };

    if (input.items && input.items.length > 0) {
      const byId = new Map(ctx.items.map((it) => [it.orderItemId, it]));
      for (const reqItem of input.items) {
        const target = byId.get(reqItem.orderItemId);
        if (!target) {
          throw new ValidationError(`Order item ${reqItem.orderItemId} does not belong to this seller order.`);
        }
        if (!Number.isInteger(reqItem.quantity) || reqItem.quantity <= 0) {
          throw new ValidationError(`Quantity for "${target.productName}" must be a positive integer.`);
        }
        if (reqItem.quantity > target.remainingQuantity) {
          throw new ValidationError(
            `Only ${target.remainingQuantity} unshipped unit(s) remaining for "${target.productName}".`,
          );
        }
      }
    } else if (!ctx.items.some((it) => it.remainingQuantity > 0)) {
      throw new ValidationError('All items in this seller order are already assigned to active shipments.');
    }

    const isCod = ctx.paymentMethod === 'cod' && ctx.paymentStatus !== 'paid';
    const provider = providerRegistry.get(defaultProvider);
    const providerResult = await provider.createShipment({
      sellerOrderId: ctx.sellerOrderId,
      sellerOrderNumber: ctx.sellerOrderNumber,
      courierCode: courier.code,
      serviceType: service,
      destinationPostalCode: ctx.shippingAddressSnapshot?.postalCode || '110001',
      destinationCity: ctx.shippingAddressSnapshot?.city || 'New Delhi',
      destinationState: ctx.shippingAddressSnapshot?.state || 'Delhi',
      weightGrams,
      dimensionsCm,
      isCod,
      codAmount: isCod ? ctx.totalAmount : 0,
    });

    let created = await shipmentRepository.createShipmentAtomically({
      sellerOrderId: ctx.sellerOrderId,
      userId: input.userId,
      userRole: input.userRole,
      provider: providerResult.provider,
      courierCode: providerResult.courierCode,
      courierName: providerResult.courierName,
      serviceType: providerResult.serviceType,
      trackingNumber: providerResult.trackingNumber,
      trackingUrl: providerResult.trackingUrl,
      estimatedDeliveryAt: providerResult.estimatedDeliveryAt,
      shippingCost: providerResult.shippingCost,
      weightGrams,
      dimensionsCm,
      maxDeliveryAttempts,
      providerShipmentId: providerResult.providerShipmentId,
      providerOrderId: providerResult.providerOrderId,
      notes: input.notes?.trim() || undefined,
      items: input.items,
      metadata: providerResult.metadata,
    });

    if (input.autoSchedulePickup) {
      const pickupRes = await provider.schedulePickup({
        shipmentId: created.id,
        trackingNumber: created.trackingNumber,
        courierCode: courier.code,
        pickupSlot: input.pickupSlot,
      });

      created = await shipmentRepository.transitionStatusAtomically({
        shipmentId: created.id,
        newStatus: 'pickup_scheduled',
        actorId: input.userId,
        actorType: input.userRole === 'admin' ? 'admin' : 'seller',
        eventCode: 'PICKUP_SCHEDULED',
        description: pickupRes.description,
        location: ctx.shopLocation || ctx.shopName,
        pickupScheduledAt: pickupRes.pickupScheduledAt,
        pickupSlot: pickupRes.pickupSlot,
        pickupToken: pickupRes.pickupToken,
      });
    }

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.SHIPMENT_CREATED, {
        shipmentId: created.id,
        shipmentNumber: created.shipmentNumber,
        orderId: created.orderId,
        sellerOrderId: created.sellerOrderId,
        trackingNumber: created.trackingNumber,
        trackingUrl: created.trackingUrl,
        courierName: created.courierName,
        estimatedDeliveryAt: created.estimatedDeliveryAt,
        status: created.status,
      }),
    );

    return created;
  };
};
