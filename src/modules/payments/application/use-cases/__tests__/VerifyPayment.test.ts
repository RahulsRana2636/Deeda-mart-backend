import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createVerifyPayment } from '../VerifyPayment.js';
import type { PaymentRepository } from '../../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../../ports/OrderPaymentPort.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('VerifyPayment Use Case', () => {
  const mockOrder = {
    orderId: 'order-123',
    orderNumber: 'ORD-20261122-001',
    userId: 'user-456',
    grandTotal: 1299,
    currency: 'INR',
    status: 'pending_payment',
    paymentStatus: 'unpaid',
  };

  const mockAttempt = {
    id: 'att-1',
    paymentId: 'pay-1',
    amount: 1299,
    currency: 'INR',
    attemptNumber: 1,
    gateway: 'razorpay',
    gatewayOrderId: 'order_rzp_123',
    gatewayPaymentId: null,
    status: 'created' as const,
    failureCode: null,
    failureMessage: null,
    idempotencyKey: 'key-1',
    gatewayResponse: {},
    initiatedAt: '',
    completedAt: null,
    createdAt: '',
    updatedAt: '',
  };

  const mockPayment = {
    id: 'pay-1',
    orderId: 'order-123',
    userId: 'user-456',
    gateway: 'razorpay',
    gatewayOrderId: 'order_rzp_123',
    gatewayPaymentId: null,
    paymentMethod: null,
    amount: 1299,
    currency: 'INR',
    status: 'pending' as const,
    attemptNumber: 1,
    failureReason: null,
    paidAt: null,
    metadata: {},
    createdAt: '',
    updatedAt: '',
  };

  const createMockDeps = (overrides?: {
    orderPaymentPort?: Partial<OrderPaymentPort>;
    paymentRepository?: Partial<PaymentRepository>;
    paymentGateway?: Partial<PaymentGatewayPort>;
  }) => {
    const orderPaymentPort: OrderPaymentPort = {
      getOrderForPayment: async () => ({ ...mockOrder }),
      confirmOrderPayment: async () => {},
      failOrderPayment: async () => {},
      ...overrides?.orderPaymentPort,
    };

    const paymentRepository: PaymentRepository = {
      findPaymentById: async () => ({ ...mockPayment }),
      findPaymentByOrderId: async () => ({ ...mockPayment }),
      findPaymentByGatewayOrderId: async () => ({ ...mockPayment }),
      findAttemptByGatewayOrderId: async () => ({ ...mockAttempt }),
      findAttemptById: async () => ({ ...mockAttempt }),
      getLatestAttempt: async () => null,
      createPayment: async (p) => p as any,
      createPaymentAttempt: async (a) => a as any,
      updatePaymentStatus: async () => ({ ...mockPayment }),
      updateAttemptStatus: async () => ({ ...mockAttempt }),
      recordWebhookEvent: async () => ({} as any),
      findWebhookEvent: async () => null,
      findPendingWebhookEvents: async () => [],
      updateWebhookEventStatus: async () => {},
      createTransaction: async (t) => ({
        ...t,
        id: 'tx-mock-1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }) as any,
      findTransactionByGatewayId: async () => null,
      confirmPaymentAtomically: async (params) => {
        const updateAttempt = overrides?.paymentRepository?.updateAttemptStatus || paymentRepository.updateAttemptStatus;
        const updatePayment = overrides?.paymentRepository?.updatePaymentStatus || paymentRepository.updatePaymentStatus;
        await updateAttempt(params.paymentAttemptId, 'succeeded', {
          gatewayPaymentId: params.gatewayPaymentId,
          paymentMethod: params.paymentMethod as any,
        });
        await updatePayment(mockPayment.id, 'paid', {
          gatewayPaymentId: params.gatewayPaymentId,
          paymentMethod: params.paymentMethod as any,
        });
        return {
          success: true,
          isIdempotentReplay: false,
          orderId: mockOrder.orderId,
          paymentId: mockPayment.id,
          paymentAttemptId: params.paymentAttemptId,
          transactionId: 'tx-mock-1',
          gatewayPaymentId: params.gatewayPaymentId,
          paymentStatus: 'paid',
          orderStatus: 'placed',
          paymentMethod: params.paymentMethod || null,
          amount: params.amount,
          currency: params.currency,
          isOverpayment: false,
        };
      },
      failPaymentAttemptAtomically: async (params) => {
        const updateAttempt = overrides?.paymentRepository?.updateAttemptStatus || paymentRepository.updateAttemptStatus;
        const updatePayment = overrides?.paymentRepository?.updatePaymentStatus || paymentRepository.updatePaymentStatus;
        await updateAttempt(params.paymentAttemptId, 'failed', {
          failureCode: params.failureCode,
          failureMessage: params.failureMessage,
        });
        await updatePayment(mockPayment.id, 'failed', {
          failureReason: params.failureMessage,
        });
        return {
          success: true,
          isIdempotentReplay: false,
          paymentAttemptId: params.paymentAttemptId,
          attemptStatus: 'failed',
          paymentStatus: 'failed',
          orderPaymentStatus: 'failed',
          isStaleAttempt: false,
        };
      },
      ...overrides?.paymentRepository,
    };

    const paymentGateway: PaymentGatewayPort = {
      createOrder: async () => ({} as any),
      verifySignature: () => true,
      verifyWebhookSignature: () => true,
      parseWebhookEvent: () => ({} as any),
      fetchPayment: async () => ({
        id: 'pay_rzp_456',
        orderId: 'order_rzp_123',
        amount: 1299,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
      }),
      ...overrides?.paymentGateway,
    };

    return { orderPaymentPort, paymentRepository, paymentGateway };
  };

  it('rejects missing parameters with ValidationError or UnauthorizedError', async () => {
    const deps = createMockDeps();
    const verifyPayment = createVerifyPayment(deps);

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: '',
          userId: 'user-456',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig',
        }),
      ValidationError,
    );

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: 'order-123',
          userId: '',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig',
        }),
      UnauthorizedError,
    );
  });

  it('throws NotFoundError if gateway order attempt is not found', async () => {
    const deps = createMockDeps({
      paymentRepository: {
        findAttemptByGatewayOrderId: async () => null,
      },
    });
    const verifyPayment = createVerifyPayment(deps);

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: 'order-123',
          userId: 'user-456',
          gatewayOrderId: 'order_rzp_unknown',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig',
        }),
      NotFoundError,
    );
  });

  it('rejects invalid signature with ValidationError and marks attempt failed', async () => {
    let failedAttemptStatus: any = null;
    let failedOrderReason: any = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifySignature: () => false,
      },
      paymentRepository: {
        updateAttemptStatus: async (_id, status, updates) => {
          failedAttemptStatus = status;
          return { ...mockAttempt, status, ...updates };
        },
        updatePaymentStatus: async () => ({ ...mockPayment }),
      },
      orderPaymentPort: {
        failOrderPayment: async (_id, reason) => {
          failedOrderReason = reason;
        },
      },
    });

    const verifyPayment = createVerifyPayment(deps);

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: 'order-123',
          userId: 'user-456',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'bad_sig',
        }),
      ValidationError,
    );

    assert.equal(failedAttemptStatus, 'failed');
    assert.equal(failedOrderReason, 'Signature verification failed');
  });

  it('rejects payment if gateway status is not captured/authorized', async () => {
    const deps = createMockDeps({
      paymentGateway: {
        verifySignature: () => true,
        fetchPayment: async () => ({
          id: 'pay_rzp_456',
          orderId: 'order_rzp_123',
          amount: 1299,
          currency: 'INR',
          status: 'failed',
          method: 'upi',
        }),
      },
    });

    const verifyPayment = createVerifyPayment(deps);

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: 'order-123',
          userId: 'user-456',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig',
        }),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Gateway payment status is failed/);
        return true;
      },
    );
  });

  it('rejects payment if gateway amount mismatches order total', async () => {
    const deps = createMockDeps({
      paymentGateway: {
        verifySignature: () => true,
        fetchPayment: async () => ({
          id: 'pay_rzp_456',
          orderId: 'order_rzp_123',
          amount: 999, // tampered amount
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        }),
      },
    });

    const verifyPayment = createVerifyPayment(deps);

    await assert.rejects(
      async () =>
        verifyPayment({
          orderId: 'order-123',
          userId: 'user-456',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig',
        }),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Amount does not match/);
        return true;
      },
    );
  });

  it('confirms payment, saves payment method and updates order when cryptographic signature & gateway details are valid', async () => {
    let updatedPaymentStatus: any = null;
    let savedPaymentMethod: any = null;
    let confirmedOrderId: any = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifySignature: () => true,
        fetchPayment: async () => ({
          id: 'pay_rzp_456',
          orderId: 'order_rzp_123',
          amount: 1299,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        }),
      },
      paymentRepository: {
        updatePaymentStatus: async (_id, status, updates) => {
          updatedPaymentStatus = status;
          savedPaymentMethod = updates?.paymentMethod;
          return { ...mockPayment, status, ...updates };
        },
      },
      orderPaymentPort: {
        confirmOrderPayment: async (id) => {
          confirmedOrderId = id;
        },
      },
    });

    const verifyPayment = createVerifyPayment(deps);
    const result = await verifyPayment({
      orderId: 'order-123',
      userId: 'user-456',
      gatewayOrderId: 'order_rzp_123',
      gatewayPaymentId: 'pay_rzp_456',
      signature: 'valid_sig',
    });

    assert.equal(result.success, true);
    assert.equal(result.paymentStatus, 'paid');
    assert.equal(result.orderStatus, 'placed');
    assert.equal(result.paymentMethod, 'upi');
    assert.equal(result.amount, 1299);
    assert.equal(updatedPaymentStatus, 'paid');
    assert.equal(savedPaymentMethod, 'upi');
    assert.equal(confirmedOrderId, 'order-123');
  });
});
