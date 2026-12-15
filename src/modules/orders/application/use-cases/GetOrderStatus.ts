import type { OrderRepository } from '../ports/OrderRepository.js';
import type { OrderStatusSummaryDTO } from '../dto/OrderDTO.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';

export interface GetOrderStatusInput {
  orderId: string;
  sellerOrderId?: string;
  requestingUser: {
    id: string;
    role: string;
  };
}

export interface GetOrderStatusDependencies {
  orderRepository: OrderRepository;
}

export type GetOrderStatusUseCase = (input: GetOrderStatusInput) => Promise<OrderStatusSummaryDTO>;

const RECONCILIATION_REASON = 'Status automatically reconciled from seller sub-order update';

export const createGetOrderStatus = ({
  orderRepository,
}: GetOrderStatusDependencies): GetOrderStatusUseCase => {
  return async (input: GetOrderStatusInput): Promise<OrderStatusSummaryDTO> => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }

    if (!input.requestingUser || !input.requestingUser.id) {
      throw new UnauthorizedError('Authentication required to view order status');
    }

    const trimmedOrderId = input.orderId.trim();
    const trimmedSellerOrderId = input.sellerOrderId?.trim() || undefined;
    const order = await orderRepository.findById(trimmedOrderId);

    if (!order) {
      throw new NotFoundError(`Order with ID ${trimmedOrderId} not found`);
    }

    const { id: userId, role } = input.requestingUser;

    // Check authorization
    if (role === 'user' && (order as any).userId && (order as any).userId !== userId) {
      throw new ForbiddenError('Access denied: You can only view your own orders');
    }

    const sellerOrders = order.sellerOrders || [];
    if (role === 'shopkeeper') {
      const mySellerOrders = sellerOrders.filter((so) => so.sellerId === userId);
      if (mySellerOrders.length === 0) {
        throw new ForbiddenError('Access denied: You do not have seller orders in this checkout');
      }
      if (trimmedSellerOrderId && !mySellerOrders.some((so) => so.id === trimmedSellerOrderId)) {
        throw new ForbiddenError('Access denied: You do not own this seller order');
      }
    } else if (trimmedSellerOrderId && !sellerOrders.some((so) => so.id === trimmedSellerOrderId)) {
      throw new NotFoundError(`Seller order ${trimmedSellerOrderId} not found in order ${trimmedOrderId}`);
    }

    const fullHistory = await orderRepository.findStatusHistoryByOrderId(trimmedOrderId);

    // Package-specific independent tracking (used by both customer per-package tracking and shopkeeper detail view)
    if (trimmedSellerOrderId) {
      const targetSubOrder = sellerOrders.find((so) => so.id === trimmedSellerOrderId)!;
      const packageHistory = fullHistory.filter(
        (h) =>
          h.sellerOrderId === trimmedSellerOrderId ||
          (h.orderId && !h.sellerOrderId && h.reason !== RECONCILIATION_REASON),
      );

      return {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod ?? null,
        createdAt: order.createdAt,
        sellerOrderStatuses: [
          {
            sellerOrderId: targetSubOrder.id,
            sellerOrderNumber: targetSubOrder.sellerOrderNumber,
            shopId: targetSubOrder.shopId,
            shopName: targetSubOrder.shopNameSnapshot,
            status: targetSubOrder.status,
          },
        ],
        statusHistory: packageHistory,
      };
    }

    // Scoped visibility for seller when no specific sub-order ID is supplied
    if (role === 'shopkeeper') {
      const mySellerOrderIds = new Set(
        sellerOrders.filter((so) => so.sellerId === userId).map((so) => so.id),
      );

      const scopedHistory = fullHistory.filter(
        (h) =>
          (h.orderId && !h.sellerOrderId && h.reason !== RECONCILIATION_REASON) ||
          (h.sellerOrderId && mySellerOrderIds.has(h.sellerOrderId)),
      );

      const scopedSellerOrderStatuses = sellerOrders
        .filter((so) => mySellerOrderIds.has(so.id))
        .map((so) => ({
          sellerOrderId: so.id,
          sellerOrderNumber: so.sellerOrderNumber,
          shopId: so.shopId,
          shopName: so.shopNameSnapshot,
          status: so.status,
        }));

      return {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod ?? null,
        createdAt: order.createdAt,
        sellerOrderStatuses: scopedSellerOrderStatuses,
        statusHistory: scopedHistory,
      };
    }

    // Customer or Admin: sees all seller order statuses and history
    return {
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod ?? null,
      createdAt: order.createdAt,
      sellerOrderStatuses: sellerOrders.map((so) => ({
        sellerOrderId: so.id,
        sellerOrderNumber: so.sellerOrderNumber,
        shopId: so.shopId,
        shopName: so.shopNameSnapshot,
        status: so.status,
      })),
      statusHistory: fullHistory,
    };
  };
};
