import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type {
  RefundChannel,
  RefundRepository,
  RefundType,
} from '../ports/RefundRepository.js';
import type { OrderRepository } from '../../../orders/application/ports/OrderRepository.js';
import type { InventoryRepository } from '../../../inventory/application/ports/InventoryRepository.js';
import type { RestockRefundResultDTO } from '../../../inventory/application/dto/InventoryDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface ProcessOrderRefundInputDTO {
  orderId: string;
  sellerOrderId?: string;
  returnRequestId?: string;
  disputeId?: string;
  items?: Array<{ orderItemId: string; quantity: number }>;
  restock: boolean;
  refundAmount?: number;
  shippingRefundAmount?: number;
  refundType?: RefundType;
  refundChannel?: RefundChannel;
  payoutDestination?: Record<string, unknown>;
  manualPayoutReference?: string;
  deferManualSettlement?: boolean;
  reason: string;
  idempotencyKey?: string;
  movementType?: 'refund_restock' | 'return_restock';
  actorId: string;
  actorRole: string;
}

export interface ProcessOrderRefundDependencies {
  orderRepository: OrderRepository;
  paymentRepository: PaymentRepository;
  paymentGateway: PaymentGatewayPort;
  inventoryRepository: InventoryRepository;
  refundRepository?: RefundRepository;
  eventBus?: IEventBus;
}

export type ProcessOrderRefundResultDTO = RestockRefundResultDTO & {
  refundId?: string;
  refundNumber?: string;
  refundStatus?: string;
  approvedAmount?: number;
  commissionReversedAmount?: number;
  sellerDebitAmount?: number;
  gatewayRefundId?: string | null;
};

export type ProcessOrderRefundUseCase = (
  input: ProcessOrderRefundInputDTO,
) => Promise<ProcessOrderRefundResultDTO>;

export const createProcessOrderRefund = ({
  orderRepository,
  paymentRepository,
  paymentGateway,
  inventoryRepository,
  refundRepository,
  eventBus,
}: ProcessOrderRefundDependencies): ProcessOrderRefundUseCase => {
  return async (input) => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required to process refund');
    }

    const isCustomer = input.actorRole === 'user' || input.actorRole === 'customer';
    if (input.actorRole !== 'admin' && input.actorRole !== 'shopkeeper' && !isCustomer) {
      throw new ForbiddenError('Insufficient permissions to process refund');
    }

    const order = await orderRepository.findById(input.orderId.trim());
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found`);
    }

    if (input.actorRole === 'shopkeeper') {
      if (!input.sellerOrderId) {
        throw new ValidationError('sellerOrderId is required when a shopkeeper initiates a refund');
      }
      const ownsSubOrder = (order.sellerOrders || []).some(
        (so) => so.id === input.sellerOrderId && so.sellerId === input.actorId,
      );
      if (!ownsSubOrder) {
        throw new ForbiddenError('You do not own this seller sub-order');
      }
    }

    // Two-phase DB-locked refund pipeline (Phase 8 authoritative path)
    if (refundRepository) {
      const reserved = await refundRepository.reserveRefundAtomically({
        orderId: order.orderId,
        sellerOrderId: input.sellerOrderId,
        returnRequestId: input.returnRequestId,
        disputeId: input.disputeId,
        items: input.items,
        refundAmount: input.refundAmount,
        shippingRefundAmount: input.shippingRefundAmount,
        refundType: input.refundType || (input.returnRequestId ? 'return_partial' : 'admin_exception'),
        refundChannel: input.refundChannel,
        reason: input.reason,
        payoutDestination: input.payoutDestination,
        actorId: input.actorId,
        actorRole: input.actorRole,
        idempotencyKey: input.idempotencyKey,
      });

      if (reserved.isIdempotentReplay && reserved.status === 'succeeded') {
        return {
          success: true,
          isIdempotentReplay: true,
          orderId: order.orderId,
          paymentStatus: order.paymentStatus,
          orderStatus: order.status,
          refundedUnits: 0,
          restockedUnits: 0,
          transactionId: null,
          items: [],
          refundId: reserved.refundId,
          refundNumber: reserved.refundNumber,
          refundStatus: reserved.status,
          approvedAmount: reserved.approvedAmount,
          commissionReversedAmount: reserved.commissionReversedAmount,
          sellerDebitAmount: reserved.sellerDebitAmount,
          gatewayRefundId: reserved.gatewayRefundId || null,
        };
      }

      if (reserved.isOnlinePaid && reserved.gatewayPaymentId && paymentGateway.refundPayment) {
        let gatewayRefund;
        try {
          gatewayRefund = await paymentGateway.refundPayment({
            gatewayPaymentId: reserved.gatewayPaymentId,
            amount: reserved.approvedAmount,
            notes: {
              orderId: order.orderId,
              refundId: reserved.refundId,
              refundNumber: reserved.refundNumber,
              reason: input.reason,
              restock: input.restock ? 'true' : 'false',
            },
          });
        } catch (gatewayErr: unknown) {
          const message =
            gatewayErr instanceof Error ? gatewayErr.message : 'Razorpay refund failed';
          await refundRepository.markRefundExceptionAtomically({
            refundId: reserved.refundId,
            failureCode: 'GATEWAY_REFUND_FAILED',
            failureMessage: message,
            actorId: input.actorId,
            actorRole: input.actorRole,
          });

          eventBus?.publishAsync(
            createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
              orderId: order.orderId,
              gatewayPaymentId: reserved.gatewayPaymentId,
              amount: reserved.approvedAmount,
              currency: reserved.currency || order.currency || 'INR',
              reason: `Refund ${reserved.refundNumber} failed at gateway: ${message}`,
            }),
          );

          throw gatewayErr;
        }

        const finalized = await refundRepository.finalizeRefundAtomically({
          refundId: reserved.refundId,
          gatewayRefundId: gatewayRefund.gatewayRefundId,
          refundStatus: gatewayRefund.status === 'pending' ? 'pending' : 'succeeded',
          restock: input.restock,
          movementType: input.movementType || 'refund_restock',
          actorId: input.actorId,
          actorRole: input.actorRole,
          notes: input.reason,
          gatewayResponse: gatewayRefund.rawResponse || {},
        });

        eventBus?.publishAsync(
          createDomainEvent(
            finalized.status === 'succeeded'
              ? NOTIFICATION_EVENTS.REFUND_COMPLETED
              : NOTIFICATION_EVENTS.REFUND_INITIATED,
            {
              orderId: order.orderId,
              refundId: gatewayRefund.gatewayRefundId,
              refundRecordId: reserved.refundId,
              refundNumber: reserved.refundNumber,
              amount: reserved.approvedAmount,
              currency: reserved.currency || order.currency || 'INR',
              reason: input.reason,
              refundStatus: finalized.status,
            },
          ),
        );

        return {
          success: true,
          isIdempotentReplay: finalized.isIdempotentReplay,
          orderId: order.orderId,
          paymentStatus: finalized.paymentStatus,
          orderStatus: finalized.orderStatus,
          refundedUnits: finalized.refundedUnits,
          restockedUnits: finalized.restockedUnits,
          transactionId: finalized.transactionId,
          items: [],
          refundId: reserved.refundId,
          refundNumber: reserved.refundNumber,
          refundStatus: finalized.status,
          approvedAmount: reserved.approvedAmount,
          commissionReversedAmount: finalized.commissionReversedAmount,
          sellerDebitAmount: finalized.sellerDebitAmount,
          gatewayRefundId: gatewayRefund.gatewayRefundId,
        };
      }

      // COD or manual payout channel
      if (input.deferManualSettlement) {
        eventBus?.publishAsync(
          createDomainEvent(NOTIFICATION_EVENTS.REFUND_INITIATED, {
            orderId: order.orderId,
            refundId: reserved.refundNumber,
            refundRecordId: reserved.refundId,
            refundNumber: reserved.refundNumber,
            amount: reserved.approvedAmount,
            currency: reserved.currency || order.currency || 'INR',
            reason: input.reason,
            refundStatus: 'processing',
          }),
        );

        return {
          success: true,
          isIdempotentReplay: false,
          orderId: order.orderId,
          paymentStatus: order.paymentStatus,
          orderStatus: order.status,
          refundedUnits: 0,
          restockedUnits: 0,
          transactionId: null,
          items: [],
          refundId: reserved.refundId,
          refundNumber: reserved.refundNumber,
          refundStatus: 'processing',
          approvedAmount: reserved.approvedAmount,
          commissionReversedAmount: reserved.commissionReversedAmount,
          sellerDebitAmount: reserved.sellerDebitAmount,
          gatewayRefundId: null,
        };
      }

      const finalizedCod = await refundRepository.finalizeRefundAtomically({
        refundId: reserved.refundId,
        manualPayoutReference:
          input.manualPayoutReference?.trim() || `MANUAL-${reserved.refundNumber}`,
        refundStatus: 'succeeded',
        restock: input.restock,
        movementType: input.movementType || 'refund_restock',
        actorId: input.actorId,
        actorRole: input.actorRole,
        notes: input.reason,
      });

      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
          orderId: order.orderId,
          refundId: reserved.refundNumber,
          refundRecordId: reserved.refundId,
          refundNumber: reserved.refundNumber,
          amount: reserved.approvedAmount,
          currency: reserved.currency || order.currency || 'INR',
          reason: input.reason,
          refundStatus: 'succeeded',
        }),
      );

      return {
        success: true,
        isIdempotentReplay: finalizedCod.isIdempotentReplay,
        orderId: order.orderId,
        paymentStatus: finalizedCod.paymentStatus,
        orderStatus: finalizedCod.orderStatus,
        refundedUnits: finalizedCod.refundedUnits,
        restockedUnits: finalizedCod.restockedUnits,
        transactionId: finalizedCod.transactionId,
        items: [],
        refundId: reserved.refundId,
        refundNumber: reserved.refundNumber,
        refundStatus: finalizedCod.status,
        approvedAmount: reserved.approvedAmount,
        commissionReversedAmount: finalizedCod.commissionReversedAmount,
        sellerDebitAmount: finalizedCod.sellerDebitAmount,
        gatewayRefundId: null,
      };
    }

    // Legacy fallback when refundRepository is not injected (preserves existing unit test contract)
    if (isCustomer) {
      throw new ForbiddenError('Only admins and shopkeepers can process refunds');
    }

    const payment = await paymentRepository.findPaymentByOrderId(order.orderId);
    let gatewayRefundId: string | null = null;
    const isOnlinePaid =
      payment &&
      (payment.status === 'paid' || payment.status === 'partially_refunded') &&
      Boolean(payment.gatewayPaymentId);

    const effectiveAmount =
      input.refundAmount && input.refundAmount > 0 ? input.refundAmount : order.grandTotal;

    if (isOnlinePaid && paymentGateway.refundPayment && payment.gatewayPaymentId) {
      const gatewayRefund = await paymentGateway.refundPayment({
        gatewayPaymentId: payment.gatewayPaymentId,
        amount: effectiveAmount,
        notes: {
          orderId: order.orderId,
          reason: input.reason,
          restock: input.restock ? 'true' : 'false',
        },
      });
      gatewayRefundId = gatewayRefund.gatewayRefundId;
    }

    const restockRes = await inventoryRepository.restockForRefundAtomically({
      orderId: order.orderId,
      sellerOrderId: input.sellerOrderId,
      items: input.items,
      restock: input.restock,
      refundReference: gatewayRefundId || undefined,
      refundAmount: isOnlinePaid ? effectiveAmount : undefined,
      reason: input.reason,
      actorId: input.actorId,
      actorRole: input.actorRole,
      idempotencyKey: input.idempotencyKey || (gatewayRefundId ? `gateway:${gatewayRefundId}` : undefined),
      movementType: input.movementType || 'refund_restock',
    });

    if (!restockRes.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
          orderId: order.orderId,
          paymentId: payment?.id,
          refundId: gatewayRefundId,
          amount: effectiveAmount,
          currency: order.currency || 'INR',
          reason: input.reason,
          refundStatus: 'processed',
        }),
      );
    }

    return {
      ...restockRes,
      gatewayRefundId,
    };
  };
};
