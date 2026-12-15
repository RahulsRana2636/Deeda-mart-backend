import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlePaymentWebhook } from '../HandlePaymentWebhook.js';
import type { PaymentRepository } from '../../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../../ports/OrderPaymentPort.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

describe('HandlePaymentWebhook Use Case', () => {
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
      getOrderForPayment: async () => ({} as any),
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
      recordWebhookEvent: async (e) => ({
        ...e,
        id: 'event-uuid-1',
        createdAt: new Date().toISOString(),
      }),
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
        const createTx = overrides?.paymentRepository?.createTransaction || paymentRepository.createTransaction;

        await updateAttempt(params.paymentAttemptId, 'succeeded', {
          gatewayPaymentId: params.gatewayPaymentId,
          paymentMethod: params.paymentMethod as any,
        });

        const isOverpayment = params.gatewayPaymentId === 'pay_second_successful_capture';
        if (isOverpayment) {
          await updatePayment(mockPayment.id, 'paid', {
            metadata: {
              overpayment_detected: true,
              additional_captured_payments: [
                {
                  gatewayPaymentId: params.gatewayPaymentId,
                  gatewayOrderId: params.gatewayOrderId,
                  amount: params.amount,
                  capturedAt: new Date().toISOString(),
                },
              ],
            },
          });
          await createTx({
            paymentId: mockPayment.id,
            paymentAttemptId: params.paymentAttemptId,
            currency: params.currency,
            gateway: 'razorpay',
            gatewayTransactionId: params.gatewayPaymentId,
            type: 'capture',
            status: 'succeeded',
            amount: params.amount,
            notes: 'OVERPAYMENT_DETECTED: Multiple captured attempts',
          });
        } else {
          await updatePayment(mockPayment.id, 'paid', {
            gatewayPaymentId: params.gatewayPaymentId,
            paymentMethod: params.paymentMethod as any,
          });
        }

        return {
          success: true,
          isIdempotentReplay: false,
          orderId: mockPayment.orderId,
          paymentId: mockPayment.id,
          paymentAttemptId: params.paymentAttemptId,
          transactionId: 'tx-mock-1',
          gatewayPaymentId: params.gatewayPaymentId,
          paymentStatus: 'paid',
          orderStatus: 'placed',
          paymentMethod: params.paymentMethod || null,
          amount: params.amount,
          currency: params.currency,
          isOverpayment,
        };
      },
      failPaymentAttemptAtomically: async (params) => {
        const updateAttempt = overrides?.paymentRepository?.updateAttemptStatus || paymentRepository.updateAttemptStatus;
        const updatePayment = overrides?.paymentRepository?.updatePaymentStatus || paymentRepository.updatePaymentStatus;

        await updateAttempt(params.paymentAttemptId, 'failed', {
          failureCode: params.failureCode,
          failureMessage: params.failureMessage,
        });

        // F-05: If parent payment is already paid, do not update payment to failed
        const currentPayment = overrides?.paymentRepository?.findPaymentById
          ? await overrides.paymentRepository.findPaymentById('pay-1')
          : mockPayment;

        const isStale = currentPayment?.status === 'paid';
        if (!isStale) {
          await updatePayment(mockPayment.id, 'failed', {
            failureReason: params.failureMessage,
          });
        }

        return {
          success: true,
          isIdempotentReplay: false,
          paymentAttemptId: params.paymentAttemptId,
          attemptStatus: 'failed',
          paymentStatus: currentPayment?.status || 'failed',
          orderPaymentStatus: isStale ? 'paid' : 'failed',
          isStaleAttempt: isStale,
        };
      },
      ...overrides?.paymentRepository,
    };

    const paymentGateway: PaymentGatewayPort = {
      createOrder: async () => ({} as any),
      verifySignature: () => true,
      verifyWebhookSignature: () => true,
      parseWebhookEvent: () => ({
        eventId: 'event_rzp_999',
        eventType: 'payment.captured',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: 'pay_rzp_555',
        amount: 1299,
        method: 'upi',
        payload: {},
      }),
      fetchPayment: async () => ({} as any),
      ...overrides?.paymentGateway,
    };

    return { orderPaymentPort, paymentRepository, paymentGateway };
  };

  it('rejects invalid signature header with ValidationError', async () => {
    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => false,
      },
    });
    const handleWebhook = createHandlePaymentWebhook(deps);

    await assert.rejects(
      async () =>
        handleWebhook({
          rawBody: '{"event":"payment.captured"}',
          signatureHeader: 'bad_signature',
        }),
      ValidationError,
    );
  });

  it('deduplicates already processed event and returns without duplicate transitions', async () => {
    let confirmCalled = false;

    const deps = createMockDeps({
      paymentRepository: {
        findWebhookEvent: async () => ({
          id: 'event-uuid-1',
          gateway: 'razorpay',
          gatewayEventId: 'event_rzp_999',
          eventType: 'payment.captured',
          paymentId: 'pay-1',
          paymentAttemptId: 'att-1',
          transactionId: null,
          signatureVerified: true,
          processingStatus: 'processed',
          payload: {},
          rawBody: '{}',
          processingAttempts: 1,
          errorMessage: null,
          receivedAt: '',
          processedAt: '',
          createdAt: '',
        }),
      },
      orderPaymentPort: {
        confirmOrderPayment: async () => {
          confirmCalled = true;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.captured"}',
      signatureHeader: 'valid_signature',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(confirmCalled, false); // Idempotent: does not re-confirm
  });

  it('processes payment.captured event, captures payment, sets method and confirms order', async () => {
    let capturedPaymentStatus: any = null;
    let savedPaymentMethod: any = null;
    let confirmedOrder: any = null;

    const deps = createMockDeps({
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({
          ...e,
          id: 'event-uuid-1',
          createdAt: new Date().toISOString(),
        }),
        updatePaymentStatus: async (_id, status, updates) => {
          capturedPaymentStatus = status;
          savedPaymentMethod = updates?.paymentMethod;
          return { ...mockPayment, status, ...updates };
        },
      },
      orderPaymentPort: {
        confirmOrderPayment: async (id) => {
          confirmedOrder = id;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.captured"}',
      signatureHeader: 'valid_signature',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(capturedPaymentStatus, 'paid');
    assert.equal(savedPaymentMethod, 'upi');
    assert.equal(confirmedOrder, 'order-123');
  });

  it('rejects payment.captured event if amount does not match expected payment amount', async () => {
    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_mismatch',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_555',
          amount: 500, // tampered amount !== 1299
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({
          ...e,
          id: 'event-uuid-mismatch',
          createdAt: new Date().toISOString(),
        }),
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);

    await assert.rejects(
      async () =>
        handleWebhook({
          rawBody: '{"event":"payment.captured"}',
          signatureHeader: 'valid_sig',
        }),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Webhook amount mismatch/);
        return true;
      },
    );
  });

  it('processes payment.failed event and updates order status to failed', async () => {
    let failedPaymentStatus: any = null;
    let failedOrder: any = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_rzp_failed',
          eventType: 'payment.failed',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_failed',
          errorCode: 'BAD_REQUEST_ERROR',
          errorDescription: 'Card expired',
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({
          ...e,
          id: 'event-uuid-fail',
          createdAt: new Date().toISOString(),
        }),
        updatePaymentStatus: async (_id, status) => {
          failedPaymentStatus = status;
          return { ...mockPayment, status };
        },
      },
      orderPaymentPort: {
        failOrderPayment: async (id, reason) => {
          failedOrder = { id, reason };
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.failed"}',
      signatureHeader: 'valid_signature',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(failedPaymentStatus, 'failed');
    assert.equal(failedOrder.id, 'order-123');
    assert.equal(failedOrder.reason, 'Card expired');
  });

  it('protects against out-of-order race: does not regress paid status on delayed payment.failed event', async () => {
    let updateStatusCalled = false;
    let failOrderCalled = false;

    const alreadyPaidPayment = {
      ...mockPayment,
      status: 'paid' as const,
    };

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_out_of_order',
          eventType: 'payment.failed',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_delayed',
          errorCode: 'BAD_REQUEST_ERROR',
          errorDescription: 'Late failure event',
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        findPaymentById: async () => ({ ...alreadyPaidPayment }),
        recordWebhookEvent: async (e) => ({
          ...e,
          id: 'event-uuid-late',
          createdAt: new Date().toISOString(),
        }),
        updatePaymentStatus: async () => {
          updateStatusCalled = true;
          return alreadyPaidPayment;
        },
      },
      orderPaymentPort: {
        failOrderPayment: async () => {
          failOrderCalled = true;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.failed"}',
      signatureHeader: 'valid_signature',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(updateStatusCalled, false); // Protected: does not regress payment status
    assert.equal(failOrderCalled, false); // Protected: does not regress order status
  });

  it('rejects webhook event with currency mismatch and marks event failed', async () => {
    let markedStatus: string | null = null;
    let markedError: string | null = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_usd_curr',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_usd',
          amount: 1299,
          currency: 'USD', // Invalid: system is strictly INR
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({ ...e, id: 'event-uuid-usd', createdAt: '' } as any),
        updateWebhookEventStatus: async (_id, status, opts) => {
          markedStatus = status;
          markedError = typeof opts === 'string' ? opts : opts?.errorMessage || null;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    await assert.rejects(
      () =>
        handleWebhook({
          rawBody: '{"event":"payment.captured"}',
          signatureHeader: 'valid_sig',
        }),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Webhook currency mismatch: expected INR, got USD/);
        return true;
      },
    );

    assert.equal(markedStatus, 'failed');
    assert.match(markedError || '', /currency mismatch/i);
  });

  it('detects multiple captures / overpayment: records ledger capture and flags metadata without duplicate fulfillment', async () => {
    let orderConfirmCallCount = 0;
    let updatedMetadata: any = null;
    let createdTxNotes: string | null = null;
    let attemptStatusUpdated: string | null = null;

    const alreadyPaidPayment = {
      ...mockPayment,
      status: 'paid' as const,
      gatewayPaymentId: 'pay_first_successful_capture',
      metadata: {},
    };

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_second_capture',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_second_successful_capture', // Different payment ID!
          amount: 1299,
          currency: 'INR',
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        findPaymentById: async () => ({ ...alreadyPaidPayment }),
        recordWebhookEvent: async (e) => ({ ...e, id: 'event-uuid-second', createdAt: '' } as any),
        updateAttemptStatus: async (_id, status) => {
          attemptStatusUpdated = status;
          return { ...mockAttempt, status };
        },
        updatePaymentStatus: async (_id, _status, updates) => {
          updatedMetadata = updates?.metadata;
          return { ...alreadyPaidPayment, ...updates };
        },
        createTransaction: async (tx) => {
          createdTxNotes = tx.notes || null;
          return { ...tx, id: 'tx-second-uuid' } as any;
        },
      },
      orderPaymentPort: {
        confirmOrderPayment: async () => {
          orderConfirmCallCount += 1;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.captured"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(attemptStatusUpdated, 'succeeded');
    assert.equal(orderConfirmCallCount, 0); // No duplicate fulfillment!
    assert.ok(updatedMetadata?.overpayment_detected);
    assert.equal(updatedMetadata?.additional_captured_payments?.length, 1);
    assert.equal(updatedMetadata?.additional_captured_payments[0].gatewayPaymentId, 'pay_second_successful_capture');
    assert.match(createdTxNotes || '', /OVERPAYMENT_DETECTED/);
  });

  it('handles payment.authorized: marks attempt authorized without confirming order or marking payment paid', async () => {
    let orderConfirmed = false;
    let paymentStatusChanged = false;
    let attemptStatus: string | null = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_auth_1',
          eventType: 'payment.authorized',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_auth_123',
          amount: 1299,
          currency: 'INR',
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({ ...e, id: 'event-auth', createdAt: '' } as any),
        updateAttemptStatus: async (_id, status) => {
          attemptStatus = status;
          return { ...mockAttempt, status };
        },
        updatePaymentStatus: async () => {
          paymentStatusChanged = true;
          return { ...mockPayment };
        },
      },
      orderPaymentPort: {
        confirmOrderPayment: async () => {
          orderConfirmed = true;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.authorized"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(attemptStatus, 'authorized');
    assert.equal(paymentStatusChanged, false); // Not marked paid
    assert.equal(orderConfirmed, false); // Order not confirmed on authorization alone
  });

  it('handles unknown or unsupported events by marking status ignored', async () => {
    let finalStatus: string | null = null;

    const deps = createMockDeps({
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'event_unsupported',
          eventType: 'refund.processed',
          payload: {},
        }),
      },
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({ ...e, id: 'event-refund', createdAt: '' } as any),
        updateWebhookEventStatus: async (_id, status) => {
          finalStatus = status;
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"refund.processed"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, false);
    assert.equal(finalStatus, 'ignored');
    assert.equal(result.message, 'Event ignored by policy');
  });

  it('auto-refunds captured payment when late webhook arrives after item is out of stock', async () => {
    let refundIssuedFor: string | null = null;
    let recordedRefundId: string | null = null;
    let webhookFinalStatus: string | null = null;

    const deps = createMockDeps({
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e) => ({ ...e, id: 'evt-late-oos', createdAt: '' } as any),
        confirmPaymentAtomically: async () => {
          throw new ValidationError('INSUFFICIENT_STOCK: Item sold out');
        },
        recordTimeoutRefundAtomically: async (params) => {
          recordedRefundId = params.gatewayRefundId;
          return {
            success: true,
            isIdempotentReplay: false,
            orderId: 'order-123',
            paymentId: 'pay-1',
            paymentAttemptId: params.paymentAttemptId,
            transactionId: 'tx-late-refund-1',
            gatewayPaymentId: params.gatewayPaymentId,
            gatewayRefundId: params.gatewayRefundId,
            paymentStatus: 'refunded',
            orderStatus: 'payment_failed',
            paymentMethod: 'upi',
          };
        },
        updateWebhookEventStatus: async (_id, status) => {
          webhookFinalStatus = status;
        },
      },
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'evt_late_capture',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_late_99',
          amount: 1299,
          currency: 'INR',
          method: 'upi',
          payload: {},
        }),
        refundPayment: async (params) => {
          refundIssuedFor = params.gatewayPaymentId;
          return {
            gatewayRefundId: 'rfnd_late_oos_1',
            gatewayPaymentId: params.gatewayPaymentId,
            amount: params.amount,
            currency: 'INR',
            status: 'processed',
          };
        },
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.captured"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.processed, true);
    assert.equal(refundIssuedFor, 'pay_late_99');
    assert.equal(recordedRefundId, 'rfnd_late_oos_1');
    assert.equal(webhookFinalStatus, 'processed');
  });

  it('marks late payment.captured/order.paid webhooks as ignored when payment was already refunded', async () => {
    let confirmPaymentCalled = false;
    let confirmOrderCalled = false;
    let webhookFinalStatus: string | null = null;
    let linkedPaymentId: string | null | undefined = null;

    const deps = createMockDeps({
      paymentRepository: {
        findWebhookEvent: async () => null,
        findPaymentById: async () => ({ ...mockPayment, status: 'refunded' }),
        recordWebhookEvent: async (e) => ({ ...e, id: 'evt-after-refund', createdAt: '' } as any),
        confirmPaymentAtomically: async () => {
          confirmPaymentCalled = true;
          throw new Error('Should not be called for refunded payment');
        },
        updateWebhookEventStatus: async (_id, status, options) => {
          webhookFinalStatus = status;
          linkedPaymentId = typeof options === 'object' && options !== null ? options.paymentId : null;
        },
      },
      orderPaymentPort: {
        confirmOrderPayment: async () => {
          confirmOrderCalled = true;
        },
      },
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'evt_delayed_after_refund',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_delayed_1',
          amount: 1299,
          currency: 'INR',
          method: 'card',
          payload: {},
        }),
      },
    });

    const handleWebhook = createHandlePaymentWebhook(deps);
    const result = await handleWebhook({
      rawBody: '{"event":"payment.captured"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, false);
    assert.equal(result.message, 'Event ignored: payment already refunded');
    assert.equal(webhookFinalStatus, 'ignored');
    assert.equal(linkedPaymentId, 'pay-1');
    assert.equal(confirmPaymentCalled, false);
    assert.equal(confirmOrderCalled, false);
  });

  it('reconciles inventory on refund.processed webhook when gatewayPaymentId and inventoryRepository are present', async () => {
    let restockCalled = false;
    let restockFlag: boolean | null = null;
    let finalStatus: string | null = null;

    const deps = createMockDeps({
      paymentRepository: {
        findWebhookEvent: async () => null,
        findPaymentByGatewayPaymentId: async (gpid) =>
          gpid === 'pay_rzp_ref_1' ? ({ ...mockPayment, status: 'paid' } as any) : null,
        recordWebhookEvent: async (e) => ({ ...e, id: 'evt-refund-ok', createdAt: '' } as any),
        updateWebhookEventStatus: async (_id, status) => {
          finalStatus = status;
        },
      },
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'evt_refund_proc_1',
          eventType: 'refund.processed',
          gatewayPaymentId: 'pay_rzp_ref_1',
          gatewayRefundId: 'rfnd_rzp_1',
          refundNotes: { restock: 'true', reason: 'Customer return approved' },
          amount: 1299,
          currency: 'INR',
          payload: {},
        }),
      },
    });

    const handleWebhook = createHandlePaymentWebhook({
      ...deps,
      inventoryRepository: {
        restockForRefundAtomically: async (input: any) => {
          restockCalled = true;
          restockFlag = input.restock;
          return {
            success: true,
            isIdempotentReplay: false,
            orderId: input.orderId,
            paymentStatus: 'refunded',
            orderStatus: 'placed',
            refundedUnits: 1,
            restockedUnits: 1,
            transactionId: 'tx-rfnd-1',
            items: [],
          };
        },
      } as any,
    });
    const result = await handleWebhook({
      rawBody: '{"event":"refund.processed"}',
      signatureHeader: 'valid_sig',
    });

    assert.equal(result.received, true);
    assert.equal(result.processed, true);
    assert.equal(finalStatus, 'processed');
    assert.equal(restockCalled, true);
    assert.equal(restockFlag, true);
  });
});
