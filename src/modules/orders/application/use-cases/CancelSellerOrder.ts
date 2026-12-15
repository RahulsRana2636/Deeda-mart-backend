import type { OrderRepository } from '../ports/OrderRepository.js';
import type { OrderDTO } from '../dto/OrderDTO.js';
import type { ProcessOrderRefundUseCase } from '../../../payments/application/use-cases/ProcessOrderRefund.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  DomainError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface CancelSellerOrderDependencies {
  orderRepository: OrderRepository;
  processOrderRefund?: ProcessOrderRefundUseCase;
  eventBus?: IEventBus;
}

export interface CancelSellerOrderInputDTO {
  orderId: string;
  sellerOrderId: string;
  userId: string;
  userRole: string;
  reason?: string;
}

export type CancelSellerOrderUseCase = (
  input: CancelSellerOrderInputDTO,
) => Promise<{
  order: OrderDTO | null;
  sellerOrderId: string;
  sellerOrderStatus: string;
  parentOrderStatus: string;
  autoRefund?: Record<string, unknown> | null;
}>;

export const createCancelSellerOrder = ({
  orderRepository,
  processOrderRefund,
  eventBus,
}: CancelSellerOrderDependencies): CancelSellerOrderUseCase => {
  return async (input) => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required to cancel package');
    }
    if (!input.orderId?.trim() || !input.sellerOrderId?.trim()) {
      throw new ValidationError('orderId and sellerOrderId are required');
    }
    if (!orderRepository.cancelSellerOrderAtomically) {
      throw new DomainError('Package cancellation is not supported by repository');
    }

    const res = await orderRepository.cancelSellerOrderAtomically({
      orderId: input.orderId.trim(),
      sellerOrderId: input.sellerOrderId.trim(),
      userId: input.userId.trim(),
      userRole: input.userRole.trim(),
      reason: input.reason?.trim(),
    });

    let autoRefund: Record<string, unknown> | null = null;
    if (
      processOrderRefund &&
      (res.paymentStatus === 'paid' || res.paymentStatus === 'partially_refunded') &&
      res.cancelledAmount > 0
    ) {
      try {
        const order = await orderRepository.findById(input.orderId.trim());
        const targetSo = order?.sellerOrders?.find((so) => so.id === input.sellerOrderId.trim());
        const refundRes = await processOrderRefund({
          orderId: input.orderId.trim(),
          sellerOrderId: input.sellerOrderId.trim(),
          items: (targetSo?.items || []).map((item) => ({
            orderItemId: item.id,
            quantity: item.quantity,
          })),
          restock: false, // cancel_seller_order_atomic already restored stock
          refundAmount: res.cancelledAmount,
          refundType: res.isFullOrderCancelled ? 'cancellation_full' : 'cancellation_partial',
          reason: input.reason?.trim() || 'Pre-shipment package cancellation',
          idempotencyKey: `cancel-pkg:${input.sellerOrderId.trim()}`,
          actorId: input.userId.trim(),
          actorRole: input.userRole.trim(),
        });
        autoRefund = {
          initiated: true,
          refundId: refundRes.refundId,
          refundNumber: refundRes.refundNumber,
          refundStatus: refundRes.refundStatus,
          approvedAmount: refundRes.approvedAmount,
          gatewayRefundId: refundRes.gatewayRefundId,
        };
      } catch (err: unknown) {
        logger.error('Automatic refund failed after seller package cancellation', {
          orderId: input.orderId,
          sellerOrderId: input.sellerOrderId,
          error: err instanceof Error ? err.message : String(err),
        });
        autoRefund = {
          initiated: false,
          error: err instanceof Error ? err.message : 'Package refund escalated to exception queue',
        };
      }
    }

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: input.orderId.trim(),
        cancelledByUserId: input.userId.trim(),
        cancelledByRole: input.userRole.trim(),
        reason: input.reason?.trim() || 'Seller package cancelled',
      }),
    );

    const updatedOrder = await orderRepository.findById(input.orderId.trim());

    return {
      order: updatedOrder,
      sellerOrderId: res.sellerOrderId,
      sellerOrderStatus: res.sellerOrderStatus,
      parentOrderStatus: res.parentOrderStatus,
      ...(autoRefund ? { autoRefund } : {}),
    };
  };
};
