import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitiatePayment } from '../InitiatePayment.js';
import type { PaymentRepository } from '../../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../../ports/OrderPaymentPort.js';
import {
  ValidationError,
  UnauthorizedError,
  ConflictError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('InitiatePayment Use Case', () => {
  const mockOrder = {
    orderId: 'order-123',
    orderNumber: 'ORD-20261122-001',
    userId: 'user-456',
    grandTotal: 250000, // ₹2,500.00
    currency: 'INR',
    status: 'pending_payment',
    paymentStatus: 'unpaid',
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
      findPaymentById: async () => null,
      findPaymentByOrderId: async () => null,
      findPaymentByGatewayOrderId: async () => null,
      findAttemptByGatewayOrderId: async () => null,
      findAttemptById: async () => null,
      getLatestAttempt: async () => null,
      createPayment: async (p) => ({
        ...p,
        id: 'payment-1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      createPaymentAttempt: async (a) => ({
        ...a,
        id: 'attempt-1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      updatePaymentStatus: async (_id, status, updates) => ({
        id: 'payment-1',
        orderId: mockOrder.orderId,
        userId: mockOrder.userId,
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        amount: mockOrder.grandTotal,
        currency: mockOrder.currency,
        status,
        attemptNumber: 1,
        failureReason: null,
        paidAt: null,
        metadata: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...updates,
      }),
      updateAttemptStatus: async () => ({} as any),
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
      confirmPaymentAtomically: async () => ({} as any),
      failPaymentAttemptAtomically: async () => ({} as any),
      ...overrides?.paymentRepository,
    };

    const paymentGateway: PaymentGatewayPort = {
      createOrder: async (p) => ({
        gatewayOrderId: 'order_rzp_123',
        amount: p.amount,
        currency: p.currency,
        keyId: 'rzp_test_key_123',
      }),
      verifySignature: () => true,
      verifyWebhookSignature: () => true,
      parseWebhookEvent: () => ({} as any),
      fetchPayment: async () => ({} as any),
      ...overrides?.paymentGateway,
    };

    return { orderPaymentPort, paymentRepository, paymentGateway };
  };

  it('rejects missing or empty orderId with ValidationError', async () => {
    const deps = createMockDeps();
    const initiatePayment = createInitiatePayment(deps);

    await assert.rejects(
      async () => initiatePayment({ orderId: '', userId: 'user-456' }),
      ValidationError,
    );
  });

  it('rejects missing userId with UnauthorizedError', async () => {
    const deps = createMockDeps();
    const initiatePayment = createInitiatePayment(deps);

    await assert.rejects(
      async () => initiatePayment({ orderId: 'order-123', userId: '' }),
      UnauthorizedError,
    );
  });

  it('rejects an order that is already paid', async () => {
    const deps = createMockDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => ({
          ...mockOrder,
          paymentStatus: 'paid',
        }),
      },
    });
    const initiatePayment = createInitiatePayment(deps);

    await assert.rejects(
      async () => initiatePayment({ orderId: 'order-123', userId: 'user-456' }),
      ConflictError,
    );
  });

  it('rejects an order that is cancelled', async () => {
    const deps = createMockDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => ({
          ...mockOrder,
          status: 'cancelled',
        }),
      },
    });
    const initiatePayment = createInitiatePayment(deps);

    await assert.rejects(
      async () => initiatePayment({ orderId: 'order-123', userId: 'user-456' }),
      ValidationError,
    );
  });

  it('initiates payment, creates parent record and first attempt for new order', async () => {
    let createdPayment: any = null;
    let createdAttempt: any = null;

    const deps = createMockDeps({
      paymentRepository: {
        findPaymentByOrderId: async () => null,
        createPayment: async (p) => {
          createdPayment = p;
          return { ...p, id: 'pay-new-1', createdAt: '', updatedAt: '' };
        },
        createPaymentAttempt: async (a) => {
          createdAttempt = a;
          return { ...a, id: 'att-new-1', createdAt: '', updatedAt: '' };
        },
        updatePaymentStatus: async () => ({} as any),
      },
    });

    const initiatePayment = createInitiatePayment(deps);
    const result = await initiatePayment({ orderId: 'order-123', userId: 'user-456' });

    assert.equal(result.paymentId, 'pay-new-1');
    assert.equal(result.gatewayOrderId, 'order_rzp_123');
    assert.equal(result.amount, 250000);
    assert.equal(result.attemptNumber, 1);
    assert.equal(createdPayment.amount, 250000);
    assert.equal(createdAttempt.attemptNumber, 1);
  });

  it('increments attempt number when retrying an existing unpaid order', async () => {
    let createdAttempt: any = null;

    const deps = createMockDeps({
      paymentRepository: {
        findPaymentByOrderId: async () => ({
          id: 'pay-existing-1',
          orderId: 'order-123',
          userId: 'user-456',
          gateway: 'razorpay',
          gatewayOrderId: 'order_rzp_old',
          gatewayPaymentId: null,
          amount: 250000,
          currency: 'INR',
          status: 'pending',
          attemptNumber: 1,
          failureReason: 'User cancelled',
          paidAt: null,
          metadata: {},
          createdAt: '',
          updatedAt: '',
        }),
        getLatestAttempt: async () => ({
          id: 'att-1',
          paymentId: 'pay-existing-1',
          amount: 250000,
          currency: 'INR',
          attemptNumber: 1,
          gateway: 'razorpay',
          gatewayOrderId: 'order_rzp_old',
          gatewayPaymentId: null,
          status: 'failed',
          failureCode: null,
          failureMessage: null,
          idempotencyKey: 'key-1',
          gatewayResponse: {},
          initiatedAt: '',
          completedAt: '',
          createdAt: '',
          updatedAt: '',
        }),
        createPaymentAttempt: async (a) => {
          createdAttempt = a;
          return { ...a, id: 'att-2', createdAt: '', updatedAt: '' };
        },
        updatePaymentStatus: async () => ({} as any),
      },
    });

    const initiatePayment = createInitiatePayment(deps);
    const result = await initiatePayment({ orderId: 'order-123', userId: 'user-456' });

    assert.equal(result.paymentId, 'pay-existing-1');
    assert.equal(result.attemptNumber, 2);
    assert.equal(createdAttempt.attemptNumber, 2);
  });
});
