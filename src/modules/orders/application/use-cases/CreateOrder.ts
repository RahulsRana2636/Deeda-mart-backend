import crypto from 'node:crypto';
import type { OrderRepository } from '../ports/OrderRepository.js';
import type { CreateOrderInputDTO } from '../dto/CreateOrderDTO.js';
import type { OrderDTO } from '../dto/OrderDTO.js';
import { ValidationError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';
import { isValidGstin } from '../../../documents/domain/services/IndianGstRegistry.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { InventoryAlertService } from '../../../inventory/application/services/InventoryAlertService.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

const ALLOWED_PAYMENT_METHODS = new Set(['cod', 'upi', 'card', 'netbanking', 'wallet', 'emi']);

export interface CreateOrderDependencies {
  orderRepository: OrderRepository;
  eventBus?: IEventBus;
  reservationTtlSeconds?: number;
  inventoryAlertService?: InventoryAlertService;
}

export const createCreateOrder = ({
  orderRepository,
  eventBus,
  reservationTtlSeconds,
  inventoryAlertService,
}: CreateOrderDependencies) => {
  return async (input: CreateOrderInputDTO): Promise<OrderDTO> => {
    // 1. Authenticated customer validation
    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Customer must be authenticated to create an order');
    }

    // 2. Shipping address validation
    if (!input.shippingAddressId || input.shippingAddressId.trim() === '') {
      throw new ValidationError('Shipping address ID is required');
    }

    // 3. Payment method validation
    const normalizedPaymentMethod = (input.paymentMethod?.trim() || 'cod').toLowerCase();
    if (!ALLOWED_PAYMENT_METHODS.has(normalizedPaymentMethod)) {
      throw new ValidationError(
        `paymentMethod must be one of: ${Array.from(ALLOWED_PAYMENT_METHODS).join(', ')}`,
      );
    }

    // 4. Idempotency key validation
    if (!input.idempotencyKey || input.idempotencyKey.trim() === '') {
      throw new ValidationError('Idempotency-Key header is required');
    }

    const trimmedKey = input.idempotencyKey.trim();
    if (trimmedKey.length < 8) {
      throw new ValidationError('Idempotency-Key must be at least 8 characters long');
    }

    const trimmedBuyerGstin = input.buyerGstin?.trim().toUpperCase() || undefined;
    if (trimmedBuyerGstin && !isValidGstin(trimmedBuyerGstin)) {
      throw new ValidationError('Invalid 15-character buyer GSTIN format');
    }

    const normalizedCouponCode = input.couponCode?.trim().toUpperCase() || undefined;
    if (normalizedCouponCode && !/^[A-Z0-9_-]{3,32}$/.test(normalizedCouponCode)) {
      throw new ValidationError('Invalid coupon code format');
    }

    const redeemLoyaltyPoints = Boolean(input.redeemLoyaltyPoints);
    const loyaltyPoints =
      input.loyaltyPoints !== undefined && input.loyaltyPoints !== null
        ? Number(input.loyaltyPoints)
        : undefined;
    if (loyaltyPoints !== undefined && (!Number.isInteger(loyaltyPoints) || loyaltyPoints <= 0)) {
      throw new ValidationError('loyaltyPoints must be a positive integer');
    }

    // 5. Generate deterministic payload hash for idempotency integrity check
    const normalizedPayload = JSON.stringify({
      userId: input.userId.trim(),
      shippingAddressId: input.shippingAddressId.trim(),
      paymentMethod: normalizedPaymentMethod,
      ...(normalizedCouponCode ? { couponCode: normalizedCouponCode } : {}),
      ...(redeemLoyaltyPoints ? { redeemLoyaltyPoints: true } : {}),
      ...(loyaltyPoints !== undefined ? { loyaltyPoints } : {}),
    });
    const idempotencyHash = crypto
      .createHash('sha256')
      .update(normalizedPayload)
      .digest('hex');

    // 6. Delegate to atomic database transaction engine
    const createdOrder = await orderRepository.createOrderAtomically({
      userId: input.userId.trim(),
      shippingAddressId: input.shippingAddressId.trim(),
      idempotencyKey: trimmedKey,
      idempotencyHash,
      paymentMethod: normalizedPaymentMethod,
      notes: input.notes?.trim() || undefined,
      reservationTtlSeconds,
      buyerGstin: trimmedBuyerGstin,
      buyerBusinessName: input.buyerBusinessName?.trim() || undefined,
      couponCode: normalizedCouponCode,
      ...(redeemLoyaltyPoints ? { redeemLoyaltyPoints } : {}),
      ...(loyaltyPoints !== undefined ? { loyaltyPoints } : {}),
    });

    // Only COD orders are immediately placed at creation; online orders wait for webhook capture
    if (!createdOrder.isIdempotentReplay && createdOrder.status === 'placed') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.ORDER_PLACED, {
          orderId: createdOrder.orderId,
          source: 'cod',
        }),
      );
      if (inventoryAlertService) {
        void inventoryAlertService.evaluateOrderProductsAndNotify(createdOrder.orderId).catch(() => {});
      }
    }

    return createdOrder;
  };
};

export type CreateOrderUseCase = ReturnType<typeof createCreateOrder>;
