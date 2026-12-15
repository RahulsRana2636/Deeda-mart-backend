import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeoutPayment } from '../TimeoutPayment.js';
import { createPaymentRouter } from '../../../presentation/http/routes/payment.routes.js';
import { validateTimeoutPayment } from '../../../presentation/http/middlewares/paymentValidation.js';
import type { PaymentRepository } from '../../ports/PaymentRepository.js';
import type { OrderPaymentPort } from '../../ports/OrderPaymentPort.js';
import type { PaymentGatewayPort } from '../../ports/PaymentGatewayPort.js';
import type { PaymentController } from '../../../presentation/http/controllers/PaymentController.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

describe('TimeoutPayment & Webhook-Disconnected Handling', () => {
  const createDeps = (overrides?: {
    orderPaymentPort?: Partial<OrderPaymentPort>;
    paymentRepository?: Partial<PaymentRepository>;
  }) => {
    const orderPaymentPort: OrderPaymentPort = {
      getOrderForPayment: async () => ({
        orderId: 'ord-timeout-1',
        orderNumber: 'ORD-T-001',
        userId: 'usr-1',
        grandTotal: 95,
        currency: 'INR',
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        paymentMethod: 'card',
      }),
      confirmOrderPayment: async () => {},
      failOrderPayment: async () => {},
      ...overrides?.orderPaymentPort,
    };

    const paymentRepository: PaymentRepository = {
      findPaymentById: async () => null,
      findPaymentByOrderId: async () => ({
        id: 'pay-timeout-1',
        orderId: 'ord-timeout-1',
        userId: 'usr-1',
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_timeout_1',
        gatewayPaymentId: null,
        paymentMethod: 'card',
        amount: 95,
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
      findAttemptByGatewayOrderId: async () => null,
      findAttemptById: async () => null,
      getLatestAttempt: async () => ({
        id: 'att-timeout-1',
        paymentId: 'pay-timeout-1',
        amount: 95,
        currency: 'INR',
        attemptNumber: 1,
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_timeout_1',
        gatewayPaymentId: null,
        paymentMethod: 'card',
        status: 'created',
        failureCode: null,
        failureMessage: null,
        idempotencyKey: 'key-timeout-1',
        gatewayResponse: {},
        initiatedAt: '',
        completedAt: null,
        createdAt: '',
        updatedAt: '',
      }),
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
        transactionId: 'tx-failed-1',
        isStaleAttempt: false,
      }),
      ...overrides?.paymentRepository,
    };

    return { paymentRepository, orderPaymentPort };
  };

  it('marks unpaid online order as payment_failed and requests failed transaction ledger entry on timeout', async () => {
    let capturedRecordFailedTx = false;
    let capturedCode = '';

    const deps = createDeps({
      paymentRepository: {
        failPaymentAttemptAtomically: async (params) => {
          capturedRecordFailedTx = Boolean(params.recordFailedTransaction);
          capturedCode = params.failureCode;
          return {
            success: true,
            isIdempotentReplay: false,
            paymentAttemptId: params.paymentAttemptId,
            attemptStatus: 'failed',
            paymentStatus: 'failed',
            orderPaymentStatus: 'failed',
            orderStatus: 'payment_failed',
            transactionId: 'tx-failed-1',
            isStaleAttempt: false,
          };
        },
      },
    });

    const timeoutPayment = createTimeoutPayment(deps);
    const result = await timeoutPayment({
      orderId: 'ord-timeout-1',
      userId: 'usr-1',
    });

    assert.equal(capturedRecordFailedTx, true);
    assert.equal(capturedCode, 'WEBHOOK_TIMEOUT');
    assert.equal(result.orderStatus, 'payment_failed');
    assert.equal(result.paymentStatus, 'failed');
    assert.equal(result.transactionId, 'tx-failed-1');
  });

  it('rejects COD orders cleanly with ValidationError', async () => {
    const deps = createDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => ({
          orderId: 'ord-cod-1',
          orderNumber: 'ORD-COD-001',
          userId: 'usr-1',
          grandTotal: 95,
          currency: 'INR',
          status: 'placed',
          paymentStatus: 'unpaid',
          paymentMethod: 'cod',
        }),
      },
    });

    const timeoutPayment = createTimeoutPayment(deps);
    await assert.rejects(
      () => timeoutPayment({ orderId: 'ord-cod-1', userId: 'usr-1' }),
      ValidationError,
    );
  });

  it('preserves paid state without calling failPaymentAttemptAtomically if webhook already confirmed', async () => {
    let failCalled = false;
    const deps = createDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => ({
          orderId: 'ord-timeout-1',
          orderNumber: 'ORD-T-001',
          userId: 'usr-1',
          grandTotal: 95,
          currency: 'INR',
          status: 'placed',
          paymentStatus: 'paid',
          paymentMethod: 'card',
        }),
      },
      paymentRepository: {
        failPaymentAttemptAtomically: async () => {
          failCalled = true;
          return {} as any;
        },
      },
    });

    const timeoutPayment = createTimeoutPayment(deps);
    const result = await timeoutPayment({
      orderId: 'ord-timeout-1',
      userId: 'usr-1',
    });

    assert.equal(failCalled, false);
    assert.equal(result.paymentStatus, 'paid');
    assert.equal(result.orderStatus, 'placed');
  });

  it('mounts POST /timeout on payment router and validates payload', () => {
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

    assert.ok(paths.includes('/timeout'));
    assert.throws(
      () => validateTimeoutPayment({ body: { orderId: 'not-a-uuid' } } as any, {} as any, () => {}),
      ValidationError,
    );
  });

  it('auto-refunds captured payment at Razorpay when webhook timed out and records refund', async () => {
    let refundCalledWith: any = null;
    let recordedRefundArgs: any = null;
    let failAttemptCalled = false;

    const deps = createDeps({
      paymentRepository: {
        failPaymentAttemptAtomically: async () => {
          failAttemptCalled = true;
          return {} as any;
        },
        recordTimeoutRefundAtomically: async (params) => {
          recordedRefundArgs = params;
          return {
            success: true,
            isIdempotentReplay: false,
            orderId: 'ord-timeout-1',
            paymentId: 'pay-timeout-1',
            paymentAttemptId: params.paymentAttemptId,
            transactionId: 'tx-refund-1',
            gatewayPaymentId: params.gatewayPaymentId,
            gatewayRefundId: params.gatewayRefundId,
            paymentStatus: 'refunded',
            orderStatus: 'payment_failed',
            paymentMethod: params.paymentMethod || 'card',
          };
        },
      },
    });

    const paymentGateway: Partial<PaymentGatewayPort> = {
      fetchOrderPayments: async () => [
        {
          id: 'pay_rzp_captured_99',
          orderId: 'order_rzp_timeout_1',
          amount: 95,
          currency: 'INR',
          status: 'captured',
          method: 'card',
        },
      ],
      refundPayment: async (params) => {
        refundCalledWith = params;
        return {
          gatewayRefundId: 'rfnd_auto_99',
          gatewayPaymentId: params.gatewayPaymentId,
          amount: params.amount,
          currency: 'INR',
          status: 'processed',
        };
      },
    };

    const timeoutPayment = createTimeoutPayment({
      ...deps,
      paymentGateway: paymentGateway as PaymentGatewayPort,
    });

    const result = await timeoutPayment({
      orderId: 'ord-timeout-1',
      userId: 'usr-1',
    });

    assert.equal(failAttemptCalled, false);
    assert.equal(refundCalledWith.gatewayPaymentId, 'pay_rzp_captured_99');
    assert.equal(refundCalledWith.amount, 95);
    assert.equal(recordedRefundArgs.gatewayRefundId, 'rfnd_auto_99');
    assert.equal(result.paymentStatus, 'refunded');
    assert.equal(result.orderStatus, 'payment_failed');
    assert.equal(result.refundId, 'rfnd_auto_99');
    assert.equal(result.refundRequired, false);
  });

  it('preserves paid capture truth with refund_required flag if Razorpay refund API fails', async () => {
    let capturedUpdateArgs: any = null;

    const deps = createDeps({
      paymentRepository: {
        updatePaymentStatus: async (_id, status, updates) => {
          capturedUpdateArgs = { status, updates };
          return {} as any;
        },
        recordTimeoutRefundAtomically: async () => ({} as any),
      },
    });

    const paymentGateway: Partial<PaymentGatewayPort> = {
      fetchOrderPayments: async () => [
        {
          id: 'pay_rzp_captured_100',
          orderId: 'order_rzp_timeout_1',
          amount: 95,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        },
      ],
      refundPayment: async () => {
        throw new Error('Razorpay refund endpoint unavailable');
      },
    };

    const timeoutPayment = createTimeoutPayment({
      ...deps,
      paymentGateway: paymentGateway as PaymentGatewayPort,
    });

    const result = await timeoutPayment({
      orderId: 'ord-timeout-1',
      userId: 'usr-1',
    });

    assert.equal(result.success, false);
    assert.equal(result.refundRequired, true);
    assert.equal(result.paymentStatus, 'paid');
    assert.equal(capturedUpdateArgs.status, 'paid');
    assert.equal(capturedUpdateArgs.updates.metadata.refund_required, true);
  });

  it('aborts auto-refund if webhook confirms payment as paid while checking Razorpay gateway', async () => {
    let callCount = 0;
    let refundCalled = false;

    const deps = createDeps({
      orderPaymentPort: {
        getOrderForPayment: async () => {
          callCount += 1;
          return {
            orderId: 'ord-timeout-1',
            orderNumber: 'ORD-T-001',
            userId: 'usr-1',
            grandTotal: 95,
            currency: 'INR',
            status: callCount > 1 ? 'placed' : 'pending_payment',
            paymentStatus: callCount > 1 ? 'paid' : 'unpaid',
            paymentMethod: 'upi',
          };
        },
      },
    });

    const paymentGateway: Partial<PaymentGatewayPort> = {
      fetchOrderPayments: async () => [
        {
          id: 'pay_rzp_captured_race',
          orderId: 'order_rzp_timeout_1',
          amount: 95,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        },
      ],
      refundPayment: async () => {
        refundCalled = true;
        return {} as any;
      },
    };

    const timeoutPayment = createTimeoutPayment({
      ...deps,
      paymentGateway: paymentGateway as PaymentGatewayPort,
    });

    const result = await timeoutPayment({
      orderId: 'ord-timeout-1',
      userId: 'usr-1',
    });

    assert.equal(refundCalled, false);
    assert.equal(result.paymentStatus, 'paid');
    assert.equal(result.orderStatus, 'placed');
  });
});
