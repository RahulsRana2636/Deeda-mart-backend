import type { OrderRepository } from '../ports/OrderRepository.js';
import type { SellerOrderDTO } from '../dto/OrderDTO.js';
import type { UpdateOrderStatusInputDTO } from '../dto/OrderActionDTO.js';
import {
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface UpdateOrderStatusDependencies {
  orderRepository: OrderRepository;
  eventBus?: IEventBus;
}

export type UpdateOrderStatusUseCase = (input: UpdateOrderStatusInputDTO) => Promise<SellerOrderDTO>;

const ALLOWED_SELLER_ORDER_STATUSES = new Set([
  'pending',
  'placed',
  'accepted',
  'processing',
  'packed',
  'ready_for_pickup',
  'shipped',
  'delivered',
  'rejected',
  'cancelled',
  'returned',
  'partially_returned',
]);

export const createUpdateOrderStatus = ({
  orderRepository,
  eventBus,
}: UpdateOrderStatusDependencies): UpdateOrderStatusUseCase => {
  return async (input: UpdateOrderStatusInputDTO): Promise<SellerOrderDTO> => {
    if (!input.sellerOrderId || input.sellerOrderId.trim() === '') {
      throw new ValidationError('Seller order ID is required');
    }

    if (!input.newStatus || input.newStatus.trim() === '') {
      throw new ValidationError('New status is required');
    }

    const normalizedStatus = input.newStatus.trim();
    if (!ALLOWED_SELLER_ORDER_STATUSES.has(normalizedStatus)) {
      throw new ValidationError(`Invalid seller order status: ${normalizedStatus}`);
    }

    const trimmedReason = input.reason?.trim() || undefined;
    if (normalizedStatus === 'rejected' && !trimmedReason) {
      throw new ValidationError('A rejection reason is required when rejecting an order');
    }

    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to update order status');
    }

    const userRole = input.userRole.trim();
    if (userRole !== 'shopkeeper' && userRole !== 'admin') {
      throw new ForbiddenError('Only sellers or admins can update seller order statuses');
    }

    const updated = await orderRepository.updateSellerOrderStatusAtomically({
      sellerOrderId: input.sellerOrderId.trim(),
      newStatus: normalizedStatus,
      userId: input.userId.trim(),
      userRole,
      reason: trimmedReason,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.SELLER_STATUS_UPDATED, {
        sellerOrderId: updated.id,
        orderId: updated.orderId || '',
        newStatus: updated.status,
        reason: trimmedReason,
      }),
    );

    return updated;
  };
};
