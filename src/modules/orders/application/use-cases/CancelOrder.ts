import type { OrderRepository } from '../ports/OrderRepository.js';
import type { OrderDTO } from '../dto/OrderDTO.js';
import type { CancelOrderInputDTO } from '../dto/OrderActionDTO.js';
import type { ProcessOrderRefundUseCase } from '../../../payments/application/use-cases/ProcessOrderRefund.js';
import type { ShipmentRepository } from '../../../shipments/application/ports/ShipmentRepository.js';
import { ValidationError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../shared/logger/Logger.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface CancelOrderDependencies {
  orderRepository: OrderRepository;
  processOrderRefund?: ProcessOrderRefundUseCase;
  shipmentRepository?: ShipmentRepository;
  eventBus?: IEventBus;
}

export type CancelOrderUseCase = (
  input: CancelOrderInputDTO,
) => Promise<OrderDTO & { autoRefund?: Record<string, unknown> | null }>;

export const createCancelOrder = ({
  orderRepository,
  processOrderRefund,
  shipmentRepository,
  eventBus,
}: CancelOrderDependencies): CancelOrderUseCase => {
  return async (input: CancelOrderInputDTO) => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }

    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to cancel order');
    }

    const cancelledOrder = await orderRepository.cancelOrderAtomically({
      orderId: input.orderId.trim(),
      userId: input.userId.trim(),
      userRole: input.userRole.trim(),
      reason: input.reason?.trim() || undefined,
    });

    // Cancel any pre-pickup shipments so courier labels do not stay open
    if (shipmentRepository) {
      try {
        const shipments = await shipmentRepository.findByOrderId(cancelledOrder.orderId);
        for (const shp of shipments) {
          if (shp.status === 'label_created' || shp.status === 'pickup_scheduled') {
            await shipmentRepository.transitionStatusAtomically({
              shipmentId: shp.id,
              newStatus: 'cancelled',
              actorId: input.userId.trim(),
              actorType: input.userRole === 'admin' ? 'admin' : 'system',
              eventCode: 'ORDER_CANCELLED',
              description: input.reason?.trim() || 'Order cancelled prior to pickup',
            });
          }
        }
      } catch {
        // Best-effort cleanup of pre-pickup shipments
      }
    }

    let autoRefund: Record<string, unknown> | null = null;
    if (
      processOrderRefund &&
      (cancelledOrder.paymentStatus === 'paid' || cancelledOrder.paymentStatus === 'partially_refunded')
    ) {
      try {
        const refundRes = await processOrderRefund({
          orderId: cancelledOrder.orderId,
          restock: false, // cancel_order_atomic already released/restocked inventory
          refundType: 'cancellation_full',
          reason: input.reason?.trim() || 'Pre-shipment order cancellation',
          idempotencyKey: `cancel-full:${cancelledOrder.orderId}`,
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
        logger.error('Automatic refund failed after order cancellation', {
          orderId: cancelledOrder.orderId,
          error: err instanceof Error ? err.message : String(err),
        });
        autoRefund = {
          initiated: false,
          error: err instanceof Error ? err.message : 'Automatic refund escalated to exception queue',
        };
      }
    }

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: cancelledOrder.orderId,
        cancelledByUserId: input.userId.trim(),
        cancelledByRole: input.userRole.trim(),
        reason: input.reason?.trim() || undefined,
      }),
    );

    const refreshed =
      autoRefund?.initiated && cancelledOrder.orderId
        ? await orderRepository.findById(cancelledOrder.orderId)
        : null;

    return {
      ...(refreshed || cancelledOrder),
      ...(autoRefund ? { autoRefund } : {}),
    };
  };
};
