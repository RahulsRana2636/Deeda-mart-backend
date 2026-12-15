import type { OrderRepository } from '../ports/OrderRepository.js';
import type { OrderDTO } from '../dto/OrderDTO.js';
import { OrderMapper } from '../../infrastructure/mappers/OrderMapper.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';

export interface GetOrderByIdInput {
  orderId: string;
  requestingUser: {
    id: string;
    role: string;
  };
}

export interface GetOrderByIdDependencies {
  orderRepository: OrderRepository;
  expireStalePendingOrder?: (orderId: string, userId: string) => Promise<boolean>;
  stalePendingPaymentMs?: number;
}

const DEFAULT_STALE_PENDING_PAYMENT_MS = 120_000;

export type GetOrderByIdUseCase = (input: GetOrderByIdInput) => Promise<OrderDTO>;

export const createGetOrderById = ({
  orderRepository,
  expireStalePendingOrder,
  stalePendingPaymentMs = DEFAULT_STALE_PENDING_PAYMENT_MS,
}: GetOrderByIdDependencies): GetOrderByIdUseCase => {
  return async (input: GetOrderByIdInput): Promise<OrderDTO> => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }

    if (!input.requestingUser || !input.requestingUser.id) {
      throw new UnauthorizedError('Authentication required to view order');
    }

    const trimmedOrderId = input.orderId.trim();
    let order = await orderRepository.findById(trimmedOrderId);

    if (!order) {
      throw new NotFoundError(`Order with ID ${trimmedOrderId} not found`);
    }

    if (
      expireStalePendingOrder &&
      order.status === 'pending_payment' &&
      order.paymentMethod &&
      order.paymentMethod.toLowerCase() !== 'cod' &&
      (order as any).userId &&
      Date.now() - Date.parse(order.createdAt) >= stalePendingPaymentMs
    ) {
      const expired = await expireStalePendingOrder(order.orderId, (order as any).userId);
      if (expired) {
        order = (await orderRepository.findById(trimmedOrderId)) || order;
      }
    }

    const { id: userId, role } = input.requestingUser;

    // 1. Admin access: full visibility
    if (role === 'admin') {
      return order;
    }

    // 2. Customer access: can view only own orders
    if (role === 'user') {
      if ((order as any).userId && (order as any).userId !== userId) {
        throw new ForbiddenError('Access denied: You can only view your own orders');
      }
      return OrderMapper.sanitizeForCustomer(order);
    }

    // 3. Seller access: can view only orders containing items from their shop
    if (role === 'shopkeeper') {
      const sellerOrders = order.sellerOrders || [];
      const mySellerOrders = sellerOrders.filter((so) => so.sellerId === userId);

      if (mySellerOrders.length === 0) {
        throw new ForbiddenError('Access denied: You do not have seller orders in this checkout');
      }

      // Return order with only this seller's sub-orders visible
      return {
        ...order,
        sellerOrders: mySellerOrders,
      };
    }

    throw new ForbiddenError('Access denied');
  };
};
