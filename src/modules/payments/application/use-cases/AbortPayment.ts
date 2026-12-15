import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { OrderPaymentPort } from '../ports/OrderPaymentPort.js';
import type {
  AbortPaymentInputDTO,
  AbortPaymentOutputDTO,
} from '../dto/AbortPaymentDTO.js';
import {
  ValidationError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface AbortPaymentDependencies {
  paymentRepository: PaymentRepository;
  orderPaymentPort: OrderPaymentPort;
  eventBus?: IEventBus;
}

export type AbortPaymentUseCase = (
  input: AbortPaymentInputDTO,
) => Promise<AbortPaymentOutputDTO>;

/**
 * Handles customer-dismissed Razorpay popups (modal.ondismiss) when no payment was submitted.
 * Razorpay does not emit a webhook when checkout is closed without attempting payment.
 * Never overrides already-paid orders or non-created attempts that may settle via webhook.
 */
export const createAbortPayment = ({
  paymentRepository,
  orderPaymentPort,
  eventBus,
}: AbortPaymentDependencies): AbortPaymentUseCase => {
  return async (input: AbortPaymentInputDTO): Promise<AbortPaymentOutputDTO> => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required to abort payment');
    }

    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to abort payment');
    }

    const trimmedOrderId = input.orderId.trim();
    const trimmedUserId = input.userId.trim();

    const order = await orderPaymentPort.getOrderForPayment(trimmedOrderId, trimmedUserId);

    if (order.paymentStatus === 'paid') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        orderStatus: order.status,
        paymentStatus: 'paid',
        attemptStatus: 'succeeded',
        message: 'Order is already paid',
      };
    }

    const payment = await paymentRepository.findPaymentByOrderId(trimmedOrderId);
    if (!payment) {
      await orderPaymentPort.failOrderPayment(
        trimmedOrderId,
        'Customer closed payment checkout without completing payment',
      );
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        orderStatus: 'payment_failed',
        paymentStatus: 'failed',
        attemptStatus: 'failed',
        message: 'Checkout dismissed and marked as payment failed',
      };
    }

    if (payment.status === 'paid') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: null,
        orderStatus: order.status,
        paymentStatus: 'paid',
        attemptStatus: 'succeeded',
        message: 'Payment is already settled',
      };
    }

    const attempt = input.gatewayOrderId?.trim()
      ? await paymentRepository.findAttemptByGatewayOrderId(input.gatewayOrderId.trim())
      : await paymentRepository.getLatestAttempt(payment.id);

    if (!attempt || attempt.paymentId !== payment.id) {
      throw new ValidationError('No matching payment attempt found for this order');
    }

    if (attempt.status === 'succeeded') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: attempt.id,
        orderStatus: order.status,
        paymentStatus: payment.status,
        attemptStatus: 'succeeded',
        message: 'Payment attempt already succeeded',
      };
    }

    if (attempt.status === 'failed') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: attempt.id,
        orderStatus: order.status === 'pending_payment' ? 'payment_failed' : order.status,
        paymentStatus: 'failed',
        attemptStatus: 'failed',
        message: 'Payment attempt already marked failed',
      };
    }

    // Do not abort an attempt that already captured a gateway payment ref or authorization; let webhook settle it
    if (attempt.status !== 'created' || attempt.gatewayPaymentId) {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentAttemptId: attempt.id,
        orderStatus: order.status,
        paymentStatus: payment.status,
        attemptStatus: attempt.status,
        message: 'Payment attempt is awaiting gateway webhook confirmation',
      };
    }

    const failResult = await paymentRepository.failPaymentAttemptAtomically({
      paymentAttemptId: attempt.id,
      failureCode: 'CHECKOUT_DISMISSED',
      failureMessage: 'Customer closed payment checkout without completing payment',
      gatewayPaymentId: null,
    });

    await orderPaymentPort.failOrderPayment(
      trimmedOrderId,
      'Customer closed payment checkout without completing payment',
    );

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_FAILED, {
        orderId: trimmedOrderId,
        paymentId: payment.id,
        reason: 'Customer closed payment checkout without completing payment',
        failureCode: 'CHECKOUT_DISMISSED',
      }),
    );

    return {
      success: true,
      orderId: trimmedOrderId,
      paymentAttemptId: failResult.paymentAttemptId,
      orderStatus: failResult.orderStatus || 'payment_failed',
      paymentStatus: failResult.paymentStatus,
      attemptStatus: failResult.attemptStatus,
      message: 'Payment checkout dismissed; order marked as failed',
    };
  };
};
