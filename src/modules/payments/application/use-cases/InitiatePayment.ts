import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../ports/OrderPaymentPort.js';
import type {
  InitiatePaymentInputDTO,
  InitiatePaymentOutputDTO,
} from '../dto/InitiatePaymentDTO.js';
import {
  ValidationError,
  UnauthorizedError,
  ConflictError,
} from '../../../../shared/errors/DomainErrors.js';

export interface InitiatePaymentDependencies {
  paymentRepository: PaymentRepository;
  paymentGateway: PaymentGatewayPort;
  orderPaymentPort: OrderPaymentPort;
}

export type InitiatePaymentUseCase = (
  input: InitiatePaymentInputDTO,
) => Promise<InitiatePaymentOutputDTO>;

export const createInitiatePayment = ({
  paymentRepository,
  paymentGateway,
  orderPaymentPort,
}: InitiatePaymentDependencies): InitiatePaymentUseCase => {
  return async (input: InitiatePaymentInputDTO): Promise<InitiatePaymentOutputDTO> => {
    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required to initiate payment');
    }

    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to initiate payment');
    }

    const trimmedOrderId = input.orderId.trim();
    const trimmedUserId = input.userId.trim();

    // 1. Authoritative order retrieval and validation
    const order = await orderPaymentPort.getOrderForPayment(trimmedOrderId, trimmedUserId);

    if (order.paymentStatus === 'paid') {
      throw new ConflictError('Order has already been paid for');
    }

    if (order.status === 'cancelled' || order.status === 'partially_cancelled') {
      throw new ValidationError('Cannot pay for a cancelled order');
    }

    if (order.status === 'payment_failed') {
      throw new ValidationError('Payment for this order has already failed. Please place a new order.');
    }

    if (order.grandTotal <= 0) {
      throw new ValidationError('Order grand total must be greater than zero');
    }

    // 2. Find or create parent payment obligation record
    let payment = await paymentRepository.findPaymentByOrderId(trimmedOrderId);

    if (!payment) {
      payment = await paymentRepository.createPayment({
        orderId: trimmedOrderId,
        userId: trimmedUserId,
        gateway: 'razorpay',
        gatewayOrderId: null,
        gatewayPaymentId: null,
        paymentMethod: input.paymentMethod || null,
        amount: order.grandTotal,
        currency: order.currency || 'INR',
        status: 'pending',
        attemptNumber: 1,
        failureReason: null,
        paidAt: null,
        metadata: {},
      });
    } else if (payment.status === 'paid') {
      throw new ConflictError('Payment obligation for this order has already succeeded');
    }

    // 3. Compute attempt number (sequence tracking for retries)
    const latestAttempt = await paymentRepository.getLatestAttempt(payment.id);
    const nextAttemptNumber = latestAttempt ? latestAttempt.attemptNumber + 1 : 1;
    const idempotencyKey =
      input.idempotencyKey?.trim() || `${payment.id}-attempt-${nextAttemptNumber}-${Date.now()}`;

    // 4. Create gateway order with Razorpay
    const gatewayOrder = await paymentGateway.createOrder({
      receipt: order.orderNumber,
      amount: order.grandTotal,
      currency: order.currency || 'INR',
      notes: {
        orderId: trimmedOrderId,
        paymentId: payment.id,
        attemptNumber: String(nextAttemptNumber),
      },
    });

    // 5. Durably record the gateway session attempt
    const attempt = await paymentRepository.createPaymentAttempt({
      paymentId: payment.id,
      amount: order.grandTotal,
      currency: order.currency || 'INR',
      attemptNumber: nextAttemptNumber,
      gateway: 'razorpay',
      gatewayOrderId: gatewayOrder.gatewayOrderId,
      gatewayPaymentId: null,
      paymentMethod: input.paymentMethod || null,
      status: 'created',
      failureCode: null,
      failureMessage: null,
      idempotencyKey,
      gatewayResponse: {},
      initiatedAt: new Date().toISOString(),
      completedAt: null,
    });

    // 6. Update parent payment with latest gateway order ID and attempt count
    await paymentRepository.updatePaymentStatus(payment.id, 'pending', {
      gatewayOrderId: gatewayOrder.gatewayOrderId,
      attemptNumber: nextAttemptNumber,
      paymentMethod: input.paymentMethod || payment.paymentMethod || null,
    });

    return {
      paymentId: payment.id,
      attemptId: attempt.id,
      gatewayOrderId: gatewayOrder.gatewayOrderId,
      amount: order.grandTotal,
      currency: order.currency || 'INR',
      keyId: gatewayOrder.keyId,
      orderNumber: order.orderNumber,
      attemptNumber: nextAttemptNumber,
    };
  };
};
