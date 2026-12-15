import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { OrderPaymentPort } from '../ports/OrderPaymentPort.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type {
  TimeoutPaymentInputDTO,
  TimeoutPaymentOutputDTO,
} from '../dto/TimeoutPaymentDTO.js';
import {
  ValidationError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../shared/logger/Logger.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface TimeoutPaymentDependencies {
  paymentRepository: PaymentRepository;
  orderPaymentPort: OrderPaymentPort;
  paymentGateway?: PaymentGatewayPort;
  eventBus?: IEventBus;
}

export type TimeoutPaymentUseCase = (
  input: TimeoutPaymentInputDTO,
) => Promise<TimeoutPaymentOutputDTO>;

/**
 * Expires an unconfirmed online payment when Razorpay's webhook was disconnected or not received
 * within the waiting window:
 *   1. Queries Razorpay (`fetchOrderPayments`) before failing to detect whether funds were captured.
 *   2. If a captured payment exists at Razorpay, triggers an automatic Razorpay refund and records
 *      both 'capture' and 'refund' in `transactions`, setting `paymentStatus = 'refunded'`.
 *   3. Otherwise marks `orders.status = 'payment_failed'`, records a failed transaction entry, and
 *      releases reserved inventory.
 */
export const createTimeoutPayment = ({
  paymentRepository,
  orderPaymentPort,
  paymentGateway,
  eventBus,
}: TimeoutPaymentDependencies): TimeoutPaymentUseCase => {
  return async (input: TimeoutPaymentInputDTO): Promise<TimeoutPaymentOutputDTO> => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required to timeout payment');
    }

    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to timeout payment');
    }

    const trimmedOrderId = input.orderId.trim();
    const trimmedUserId = input.userId.trim();
    const failureCode = input.failureCode?.trim() || 'WEBHOOK_TIMEOUT';
    const failureMessage =
      input.failureMessage?.trim() ||
      'Payment confirmation webhook was not received; transaction marked as failed';

    const order = await orderPaymentPort.getOrderForPayment(trimmedOrderId, trimmedUserId);

    if (order.paymentMethod?.toLowerCase() === 'cod') {
      throw new ValidationError('Cash on Delivery orders do not require online webhook confirmation');
    }

    if (order.paymentStatus === 'refunded') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: order.status,
        paymentStatus: 'refunded',
        attemptStatus: 'failed',
        message: 'Deducted payment has already been refunded',
      };
    }

    // Last-millisecond race guard: if webhook settled the order, never override paid state
    if (order.paymentStatus === 'paid') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: order.status,
        paymentStatus: 'paid',
        attemptStatus: 'succeeded',
        message: 'Order payment has already been confirmed by webhook',
      };
    }

    const payment = await paymentRepository.findPaymentByOrderId(trimmedOrderId);
    if (!payment) {
      await orderPaymentPort.failOrderPayment(trimmedOrderId, failureMessage);
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: 'payment_failed',
        paymentStatus: 'failed',
        attemptStatus: 'failed',
        message: failureMessage,
      };
    }

    if (payment.status === 'paid') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: order.status,
        paymentStatus: 'paid',
        attemptStatus: 'succeeded',
        message: 'Payment is already confirmed by webhook',
      };
    }

    if (payment.status === 'refunded') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: (payment.metadata?.auto_refund_id as string) || null,
        refundRequired: false,
        orderStatus: 'payment_failed',
        paymentStatus: 'refunded',
        attemptStatus: 'failed',
        message: 'Payment has already been refunded',
      };
    }

    const attempt = input.gatewayOrderId?.trim()
      ? await paymentRepository.findAttemptByGatewayOrderId(input.gatewayOrderId.trim())
      : await paymentRepository.getLatestAttempt(payment.id);

    if (!attempt || attempt.paymentId !== payment.id) {
      await orderPaymentPort.failOrderPayment(trimmedOrderId, failureMessage);
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: 'payment_failed',
        paymentStatus: 'failed',
        attemptStatus: 'failed',
        message: failureMessage,
      };
    }

    if (attempt.status === 'succeeded') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: attempt.id,
        transactionId: null,
        refundId: null,
        refundRequired: false,
        orderStatus: order.status,
        paymentStatus: payment.status,
        attemptStatus: 'succeeded',
        message: 'Payment attempt already succeeded',
      };
    }

    // Check Razorpay gateway before declaring failure: if customer money WAS captured, trigger automatic refund
    const gatewayOrderIdToCheck = attempt.gatewayOrderId || payment.gatewayOrderId;
    if (gatewayOrderIdToCheck && paymentGateway?.fetchOrderPayments) {
      const gatewayPayments = await paymentGateway.fetchOrderPayments(gatewayOrderIdToCheck);

      // Re-check DB after the gateway HTTP call in case the Razorpay webhook landed while checking
      const [freshOrder, freshPayment] = await Promise.all([
        orderPaymentPort.getOrderForPayment(trimmedOrderId, trimmedUserId),
        paymentRepository.findPaymentByOrderId(trimmedOrderId),
      ]);
      if (freshOrder.paymentStatus === 'paid' || freshPayment?.status === 'paid') {
        return {
          success: true,
          orderId: trimmedOrderId,
          paymentAttemptId: attempt.id,
          transactionId: null,
          refundId: null,
          refundRequired: false,
          orderStatus: freshOrder.status,
          paymentStatus: 'paid',
          attemptStatus: 'succeeded',
          message: 'Payment was confirmed by webhook',
        };
      }

      const capturedPayment = gatewayPayments.find((gp) => gp.status === 'captured');

      if (capturedPayment) {
        const refundReason =
          'Payment could not be confirmed in time; automatic refund initiated';

        if (!paymentGateway.refundPayment || !paymentRepository.recordTimeoutRefundAtomically) {
          await paymentRepository.updatePaymentStatus(payment.id, 'paid', {
            gatewayPaymentId: capturedPayment.id,
            paymentMethod: (capturedPayment.method as any) || payment.paymentMethod || null,
            failureReason: 'Payment was received, but automatic refund could not be completed immediately',
            metadata: {
              ...payment.metadata,
              refund_required: true,
              gateway_captured_payment_id: capturedPayment.id,
            },
          });

          eventBus?.publishAsync(
            createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
              orderId: trimmedOrderId,
              paymentId: payment.id,
              gatewayPaymentId: capturedPayment.id,
              amount: order.grandTotal,
              currency: order.currency || 'INR',
              reason: 'Payment was captured at gateway during timeout, but automatic refund is not available and requires manual action',
            }),
          );

          return {
            success: false,
            orderId: trimmedOrderId,
            paymentAttemptId: attempt.id,
            transactionId: null,
            refundId: null,
            refundRequired: true,
            orderStatus: order.status,
            paymentStatus: 'paid',
            attemptStatus: attempt.status,
            message: 'Payment was received and requires refund processing.',
          };
        }

        try {
          const refundResult = await paymentGateway.refundPayment({
            gatewayPaymentId: capturedPayment.id,
            amount: capturedPayment.amount || order.grandTotal,
            notes: {
              orderId: trimmedOrderId,
              paymentId: payment.id,
              reason: 'WEBHOOK_TIMEOUT_AUTO_REFUND',
            },
          });

          const refundTxRes = await paymentRepository.recordTimeoutRefundAtomically({
            paymentAttemptId: attempt.id,
            gatewayPaymentId: capturedPayment.id,
            gatewayRefundId: refundResult.gatewayRefundId,
            refundStatus: refundResult.status,
            amount: order.grandTotal,
            currency: order.currency || 'INR',
            paymentMethod: capturedPayment.method || payment.paymentMethod || order.paymentMethod || null,
            reason: refundReason,
            gatewayResponse: refundResult.rawResponse || {},
          });

          logger.info('Auto-refunded captured payment after webhook timeout', {
            orderId: trimmedOrderId,
            gatewayPaymentId: capturedPayment.id,
            gatewayRefundId: refundResult.gatewayRefundId,
          });

          eventBus?.publishAsync(
            createDomainEvent(NOTIFICATION_EVENTS.REFUND_INITIATED, {
              orderId: trimmedOrderId,
              paymentId: payment.id,
              refundId: refundResult.gatewayRefundId,
              amount: order.grandTotal,
              currency: order.currency || 'INR',
              reason: refundReason,
              refundStatus: refundResult.status,
            }),
          );

          return {
            success: true,
            orderId: trimmedOrderId,
            paymentAttemptId: attempt.id,
            transactionId: refundTxRes.transactionId,
            refundId: refundResult.gatewayRefundId,
            refundRequired: false,
            orderStatus: refundTxRes.orderStatus || 'payment_failed',
            paymentStatus: 'refunded',
            attemptStatus: 'failed',
            message: refundReason,
          };
        } catch (refundErr: unknown) {
          const errMsg =
            refundErr instanceof Error ? refundErr.message : 'Automatic gateway refund failed';
          logger.error('Failed to auto-refund captured payment on webhook timeout', {
            orderId: trimmedOrderId,
            gatewayPaymentId: capturedPayment.id,
            error: errMsg,
          });

          await paymentRepository.updatePaymentStatus(payment.id, 'paid', {
            gatewayPaymentId: capturedPayment.id,
            paymentMethod: (capturedPayment.method as any) || payment.paymentMethod || null,
            failureReason: `REFUND_REQUIRED: ${errMsg}`,
            metadata: {
              ...payment.metadata,
              refund_required: true,
              gateway_captured_payment_id: capturedPayment.id,
              refund_error: errMsg,
            },
          });

          eventBus?.publishAsync(
            createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
              orderId: trimmedOrderId,
              paymentId: payment.id,
              gatewayPaymentId: capturedPayment.id,
              amount: order.grandTotal,
              currency: order.currency || 'INR',
              reason: `Automatic gateway refund failed on webhook timeout: ${errMsg}`,
            }),
          );

          return {
            success: false,
            orderId: trimmedOrderId,
            paymentAttemptId: attempt.id,
            transactionId: null,
            refundId: null,
            refundRequired: true,
            orderStatus: order.status,
            paymentStatus: 'paid',
            attemptStatus: attempt.status,
            message: `Payment was received, but automatic refund failed: ${errMsg}`,
          };
        }
      }
    }

    // No captured payment at Razorpay -> safe to fail payment/order and restore inventory
    const failResult = await paymentRepository.failPaymentAttemptAtomically({
      paymentAttemptId: attempt.id,
      failureCode,
      failureMessage,
      gatewayPaymentId: attempt.gatewayPaymentId || null,
      recordFailedTransaction: true,
    });

    await orderPaymentPort.failOrderPayment(trimmedOrderId, failureMessage);

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_FAILED, {
        orderId: trimmedOrderId,
        paymentId: payment.id,
        reason: failureMessage,
        failureCode,
      }),
    );

    return {
      success: true,
      orderId: trimmedOrderId,
      paymentAttemptId: failResult.paymentAttemptId,
      transactionId: failResult.transactionId ?? null,
      refundId: null,
      refundRequired: false,
      orderStatus: failResult.orderStatus || 'payment_failed',
      paymentStatus: failResult.paymentStatus,
      attemptStatus: failResult.attemptStatus,
      message: failureMessage,
    };
  };
};
