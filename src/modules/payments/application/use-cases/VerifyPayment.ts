import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../ports/OrderPaymentPort.js';
import type {
  VerifyPaymentInputDTO,
  VerifyPaymentOutputDTO,
} from '../dto/VerifyPaymentDTO.js';
import type { PaymentMethod } from '../../domain/entities/PaymentTransaction.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
} from '../../../../shared/errors/DomainErrors.js';

export interface VerifyPaymentDependencies {
  paymentRepository: PaymentRepository;
  paymentGateway: PaymentGatewayPort;
  orderPaymentPort: OrderPaymentPort;
}

export type VerifyPaymentUseCase = (
  input: VerifyPaymentInputDTO,
) => Promise<VerifyPaymentOutputDTO>;

const ALLOWED_METHODS: PaymentMethod[] = ['upi', 'card', 'netbanking', 'wallet', 'emi', 'cod'];

const normalizePaymentMethod = (method?: string | null): PaymentMethod | null => {
  if (!method) return null;
  const lower = method.toLowerCase();
  return (ALLOWED_METHODS.find((m) => m === lower) as PaymentMethod) || null;
};

export const createVerifyPayment = ({
  paymentRepository,
  paymentGateway,
  orderPaymentPort,
}: VerifyPaymentDependencies): VerifyPaymentUseCase => {
  return async (input: VerifyPaymentInputDTO): Promise<VerifyPaymentOutputDTO> => {
    const { orderId, userId, gatewayOrderId, gatewayPaymentId, signature } = input;

    if (!orderId || orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }
    if (!userId || userId.trim() === '') {
      throw new UnauthorizedError('Authentication required');
    }
    if (!gatewayOrderId || gatewayOrderId.trim() === '') {
      throw new ValidationError('Gateway Order ID is required');
    }
    if (!gatewayPaymentId || gatewayPaymentId.trim() === '') {
      throw new ValidationError('Gateway Payment ID is required');
    }
    if (!signature || signature.trim() === '') {
      throw new ValidationError('Payment signature is required');
    }

    const trimmedOrderId = orderId.trim();
    const trimmedUserId = userId.trim();
    const trimmedGatewayOrderId = gatewayOrderId.trim();
    const trimmedGatewayPaymentId = gatewayPaymentId.trim();
    const trimmedSignature = signature.trim();

    // 1. Authoritative order ownership check
    const order = await orderPaymentPort.getOrderForPayment(trimmedOrderId, trimmedUserId);

    // 2. Find payment attempt by gateway order ID
    const attempt = await paymentRepository.findAttemptByGatewayOrderId(trimmedGatewayOrderId);
    if (!attempt) {
      throw new NotFoundError(`Payment attempt for gateway order ${trimmedGatewayOrderId} not found`);
    }

    // 3. Find parent payment record
    const payment = await paymentRepository.findPaymentById(attempt.paymentId);
    if (!payment) {
      throw new NotFoundError(`Parent payment record not found for attempt ${attempt.id}`);
    }

    // Ensure order association integrity
    if (payment.orderId !== trimmedOrderId) {
      throw new ValidationError('Gateway order does not correspond to the requested internal order');
    }

    // 4. Idempotency check: if already settled, return authoritative status without re-processing
    if (payment.status === 'paid' && order.paymentStatus === 'paid') {
      return {
        success: true,
        orderId: trimmedOrderId,
        paymentId: payment.id,
        gatewayPaymentId: trimmedGatewayPaymentId,
        paymentStatus: 'paid',
        orderStatus: order.status,
        paymentMethod: payment.paymentMethod ?? null,
        amount: order.grandTotal,
        message: 'Payment already verified and captured',
      };
    }

    // 5. Cryptographic HMAC signature verification
    const isValidSignature = paymentGateway.verifySignature({
      gatewayOrderId: trimmedGatewayOrderId,
      gatewayPaymentId: trimmedGatewayPaymentId,
      signature: trimmedSignature,
    });

    if (!isValidSignature) {
      // Mark attempt as failed atomically (with F-05 stale-attempt protection)
      await paymentRepository.failPaymentAttemptAtomically({
        paymentAttemptId: attempt.id,
        failureCode: 'INVALID_SIGNATURE',
        failureMessage: 'Cryptographic signature verification failed',
        gatewayPaymentId: trimmedGatewayPaymentId,
      });

      // Backward-compatible hook
      await orderPaymentPort.failOrderPayment(trimmedOrderId, 'Signature verification failed');

      throw new ValidationError('Payment verification failed: Invalid signature');
    }

    // 6. Authoritative gateway verification via fetchPayment
    const gatewayDetails = await paymentGateway.fetchPayment(trimmedGatewayPaymentId);

    // Validate captured status
    if (gatewayDetails.status !== 'captured' && gatewayDetails.status !== 'authorized') {
      await paymentRepository.failPaymentAttemptAtomically({
        paymentAttemptId: attempt.id,
        failureCode: 'PAYMENT_NOT_CAPTURED',
        failureMessage: `Gateway payment status is ${gatewayDetails.status}`,
        gatewayPaymentId: trimmedGatewayPaymentId,
      });

      await orderPaymentPort.failOrderPayment(
        trimmedOrderId,
        `Gateway payment status: ${gatewayDetails.status}`,
      );

      throw new ValidationError(`Payment verification failed: Gateway payment status is ${gatewayDetails.status}`);
    }

    // Validate amount matches expected order total
    if (Math.round(gatewayDetails.amount) !== Math.round(order.grandTotal)) {
      await paymentRepository.failPaymentAttemptAtomically({
        paymentAttemptId: attempt.id,
        failureCode: 'AMOUNT_MISMATCH',
        failureMessage: `Gateway amount ${gatewayDetails.amount} does not match order grand total ${order.grandTotal}`,
        gatewayPaymentId: trimmedGatewayPaymentId,
      });

      await orderPaymentPort.failOrderPayment(trimmedOrderId, 'Payment amount mismatch');

      throw new ValidationError('Payment verification failed: Amount does not match order total');
    }

    // Validate currency
    const expectedCurrency = (order.currency || 'INR').toUpperCase();
    if (gatewayDetails.currency && gatewayDetails.currency.toUpperCase() !== expectedCurrency) {
      await paymentRepository.failPaymentAttemptAtomically({
        paymentAttemptId: attempt.id,
        failureCode: 'CURRENCY_MISMATCH',
        failureMessage: `Gateway currency ${gatewayDetails.currency} does not match order currency ${expectedCurrency}`,
        gatewayPaymentId: trimmedGatewayPaymentId,
      });

      throw new ValidationError('Payment verification failed: Currency mismatch');
    }

    const detectedMethod = normalizePaymentMethod(gatewayDetails.method);

    // 7. Atomic payment confirmation: executes state transitions, ledger entry, and order history atomically
    const confirmResult = await paymentRepository.confirmPaymentAtomically({
      paymentAttemptId: attempt.id,
      gatewayPaymentId: trimmedGatewayPaymentId,
      gatewayOrderId: trimmedGatewayOrderId,
      amount: order.grandTotal,
      currency: expectedCurrency,
      paymentMethod: detectedMethod,
      gatewayResponse: gatewayDetails as unknown as Record<string, unknown>,
    });

    // Backward-compatible hook
    await orderPaymentPort.confirmOrderPayment(trimmedOrderId, payment.id);

    return {
      success: true,
      orderId: trimmedOrderId,
      paymentId: payment.id,
      gatewayPaymentId: trimmedGatewayPaymentId,
      paymentStatus: 'paid',
      orderStatus: confirmResult.orderStatus,
      paymentMethod: detectedMethod,
      amount: order.grandTotal,
      message: confirmResult.message || 'Payment verified and captured successfully',
    };
  };
};
