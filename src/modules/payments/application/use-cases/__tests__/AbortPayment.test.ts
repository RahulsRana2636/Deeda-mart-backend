import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAbortPayment } from '../AbortPayment.js';
import { createPaymentRouter } from '../../../presentation/http/routes/payment.routes.js';
import { validateAbortPayment } from '../../../presentation/http/middlewares/paymentValidation.js';
import type { PaymentRepository } from '../../ports/PaymentRepository.js';
import type { OrderPaymentPort } from '../../ports/OrderPaymentPort.js';
import type { PaymentController } from '../../../presentation/http/controllers/PaymentController.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

describe('AbortPayment & Webhook-Only Routing', () => {
  const createDeps = (overrides?: {
    orderPaymentPort?: Partial<OrderPaymentPort>;
    paymentRepository?: Partial<PaymentRepository>;
  }) => {
    const orderPaymentPort: OrderPaymentPort = {
      getOrderForPayment: async () => ({
        orderId: 'ord-1',
        orderNumber: 'ORD-001',
        userId: 'usr-1',
        grandTotal: 1999,
        currency: 'INR',
        status: 'pending_payment',
        paymentStatus: 'unpaid',
      }),
      confirmOrderPayment: async () => {},
      failOrderPayment: async () => {},
      ...overrides?.orderPaymentPort,
    };

    const paymentRepository: PaymentRepository = {
      findPaymentById: async () => null,
      findPaymentByOrderId: async () => ({
        id: 'pay-1',
        orderId: 'ord-1',
        userId: 'usr-1',
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        paymentMethod: 'card',
        amount: 1999,
        currency: 'INR',
        status: 'pending',
        attemptNumber: 1,
        failureReason: null,
        paidAt: null,
        metadata: {},
        createdAt: '',
        updatedAt: '',
      }),
      findPaymentByGatewayOrderId: async () => null,
      findAttemptByGatewayOrderId: async () => ({
        id: 'att-1',
        paymentId: 'pay-1',
        amount: 1999,
        currency: 'INR',
        attemptNumber: 1,
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        paymentMethod: 'card',
        status: 'created',
        failureCode: null,
        failureMessage: null,
        idempotencyKey: 'k-1',
        gatewayResponse: {},
        initiatedAt: '',
        completedAt: null,
        createdAt: '',
        updatedAt: '',
      }),
      findAttemptById: async () => null,
      getLatestAttempt: async () => null,
      createPayment: async (p) => p as any,
      createPaymentAttempt: async (a) => a as any,
      updatePaymentStatus: async () => ({} as any),
      updateAttemptStatus: async () => ({} as any),
      recordWebhookEvent: async (e) => e as any,
      findWebhookEvent: async () => null,
      findPendingWebhookEvents: async () => [],
      updateWebhookEventStatus: async () => {},
      createTransaction: async (t) => t as any,
      findTransactionByGatewayId: async () => null,
      confirmPaymentAtomically: async () => ({} as any),
      failPaymentAttemptAtomically: async (params) => ({
        success: true,
        isIdempotentReplay: false,
        paymentAttemptId: params.paymentAttemptId,
        attemptStatus: 'failed',
        paymentStatus: 'failed',
        orderPaymentStatus: 'failed',
        orderStatus: 'payment_failed',
        isStaleAttempt: false,
      }),
      ...overrides?.paymentRepository,
    };

    return { paymentRepository, orderPaymentPort };
  };

  it('marks unsubmitted dismissed checkout as payment_failed via failPaymentAttemptAtomically', async () => {
    let failAttemptCalled = false;
    const deps = createDeps({
      paymentRepository: {
        failPaymentAttemptAtomically: async (params) => {
          failAttemptCalled = true;
          assert.equal(params.failureCode, 'CHECKOUT_DISMISSED');
          return {
            success: true,
            isIdempotentReplay: false,
            paymentAttemptId: params.paymentAttemptId,
            attemptStatus: 'failed',
            paymentStatus: 'failed',
            orderPaymentStatus: 'failed',
            orderStatus: 'payment_failed',
            isStaleAttempt: false,
          };
        },
      },
    });

    const abortPayment = createAbortPayment(deps);
    const result = await abortPayment({
      orderId: 'ord-1',
      userId: 'usr-1',
      gatewayOrderId: 'order_rzp_123',
    });

    assert.equal(failAttemptCalled, true);
    assert.equal(result.orderStatus, 'payment_failed');
    assert.equal(result.paymentStatus, 'failed');
  });

  it('never marks an already-paid order as failed when abort arrives late', async () => {
    let failAttemptCalled = false;
    const deps = createDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => ({
          orderId: 'ord-1',
          orderNumber: 'ORD-001',
          userId: 'usr-1',
          grandTotal: 1999,
          currency: 'INR',
          status: 'placed',
          paymentStatus: 'paid',
        }),
      },
      paymentRepository: {
        failPaymentAttemptAtomically: async () => {
          failAttemptCalled = true;
          return {} as any;
        },
      },
    });

    const abortPayment = createAbortPayment(deps);
    const result = await abortPayment({
      orderId: 'ord-1',
      userId: 'usr-1',
      gatewayOrderId: 'order_rzp_123',
    });

    assert.equal(failAttemptCalled, false);
    assert.equal(result.paymentStatus, 'paid');
    assert.equal(result.orderStatus, 'placed');
  });

  it('rejects abort if gatewayOrderId belongs to a different payment record', async () => {
    const deps = createDeps({
      paymentRepository: {
        findAttemptByGatewayOrderId: async () => ({
          id: 'att-other',
          paymentId: 'pay-OTHER',
          amount: 1999,
          currency: 'INR',
          attemptNumber: 1,
          gateway: 'razorpay',
          gatewayOrderId: 'order_rzp_other',
          gatewayPaymentId: null,
          status: 'created',
          failureCode: null,
          failureMessage: null,
          idempotencyKey: 'k-2',
          gatewayResponse: {},
          initiatedAt: '',
          completedAt: null,
          createdAt: '',
          updatedAt: '',
        }),
      },
    });

    const abortPayment = createAbortPayment(deps);
    await assert.rejects(
      () => abortPayment({ orderId: 'ord-1', userId: 'usr-1', gatewayOrderId: 'order_rzp_other' }),
      ValidationError,
    );
  });

  it('removes /verify route from payment router so settlement is webhook-only', () => {
    const dummyController: PaymentController = {
      initiatePayment: async () => {},
      verifyPayment: async () => {},
      abortPayment: async () => {},
      timeoutPayment: async () => {},
      handleWebhook: async () => {},
    };
    const router = createPaymentRouter(dummyController, (_req, _res, next) => next());
    const paths = (router.stack || [])
      .filter((layer: any) => layer.route)
      .map((layer: any) => layer.route.path);

    assert.ok(paths.includes('/initiate'));
    assert.ok(paths.includes('/abort'));
    assert.ok(paths.includes('/webhook/razorpay'));
    assert.equal(paths.includes('/verify'), false);
  });

  it('validates /abort request payload via validateAbortPayment', () => {
    assert.throws(
      () =>
        validateAbortPayment(
          { body: { orderId: 'invalid-uuid' } } as any,
          {} as any,
          () => {},
        ),
      ValidationError,
    );

    let nextCalled = false;
    validateAbortPayment(
      {
        body: {
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          gatewayOrderId: 'order_rzp_123',
        },
      } as any,
      {} as any,
      () => {
        nextCalled = true;
      },
    );
    assert.equal(nextCalled, true);
  });
});
