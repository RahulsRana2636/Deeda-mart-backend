import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitiatePayment } from '../application/use-cases/InitiatePayment.js';
import { createVerifyPayment } from '../application/use-cases/VerifyPayment.js';
import { createHandlePaymentWebhook } from '../application/use-cases/HandlePaymentWebhook.js';
import type { PaymentRepository } from '../application/ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../application/ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../application/ports/OrderPaymentPort.js';
import type { PaymentTransaction, PaymentAttempt } from '../domain/entities/PaymentTransaction.js';
import {
  ValidationError,
  ForbiddenError,
  ConflictError,
} from '../../../shared/errors/DomainErrors.js';

describe('Payment Lifecycle & Edge Cases End-to-End Integration', () => {
  // In-memory simulation of persistent storage to test state transitions across full lifecycle
  const createLifecycleHarness = () => {
    let orderState = {
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      orderNumber: 'ORD-20261122-8A7B6C5D',
      userId: 'usr-customer-1',
      grandTotal: 1299,
      currency: 'INR',
      status: 'pending_payment',
      paymentStatus: 'unpaid',
    };

    let paymentRecord: PaymentTransaction | null = null;
    const attemptsMap = new Map<string, PaymentAttempt>();
    const webhookEventsMap = new Map<string, any>();
    const transactionsMap = new Map<string, any>();
    let attemptSequence = 0;

    const paymentRepository: PaymentRepository = {
      async findPaymentById(id: string) {
        return paymentRecord?.id === id ? { ...paymentRecord } : null;
      },
      async findPaymentByOrderId(orderId: string) {
        return paymentRecord?.orderId === orderId ? { ...paymentRecord } : null;
      },
      async findPaymentByGatewayOrderId(gatewayOrderId: string) {
        return paymentRecord?.gatewayOrderId === gatewayOrderId ? { ...paymentRecord } : null;
      },
      async findAttemptByGatewayOrderId(gatewayOrderId: string) {
        const attempts = Array.from(attemptsMap.values()).filter(
          (a) => a.gatewayOrderId === gatewayOrderId,
        );
        attempts.sort((a, b) => b.attemptNumber - a.attemptNumber);
        return attempts[0] ? { ...attempts[0] } : null;
      },
      async findAttemptById(id: string) {
        const attempt = attemptsMap.get(id);
        return attempt ? { ...attempt } : null;
      },
      async getLatestAttempt(paymentId: string) {
        const attempts = Array.from(attemptsMap.values()).filter(
          (a) => a.paymentId === paymentId,
        );
        attempts.sort((a, b) => b.attemptNumber - a.attemptNumber);
        return attempts[0] ? { ...attempts[0] } : null;
      },
      async createPayment(payment) {
        paymentRecord = {
          ...payment,
          id: 'pay-uuid-root',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        return { ...paymentRecord };
      },
      async createPaymentAttempt(attempt) {
        attemptSequence += 1;
        const newAttempt: PaymentAttempt = {
          ...attempt,
          id: `att-uuid-${attemptSequence}`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        attemptsMap.set(newAttempt.id, newAttempt);
        return { ...newAttempt };
      },
      async updatePaymentStatus(paymentId, status, updates) {
        if (!paymentRecord || paymentRecord.id !== paymentId) {
          throw new Error('Payment not found');
        }
        paymentRecord = {
          ...paymentRecord,
          status,
          ...updates,
          updatedAt: new Date().toISOString(),
        };
        return { ...paymentRecord };
      },
      async updateAttemptStatus(attemptId, status, updates) {
        const attempt = attemptsMap.get(attemptId);
        if (!attempt) throw new Error('Attempt not found');
        const updated = {
          ...attempt,
          status,
          ...updates,
          updatedAt: new Date().toISOString(),
        };
        attemptsMap.set(attemptId, updated);
        return { ...updated };
      },
      async recordWebhookEvent(event) {
        const saved = { ...event, id: `evt-uuid-${Date.now()}`, createdAt: new Date().toISOString() };
        webhookEventsMap.set(`${event.gateway}:${event.gatewayEventId}`, saved);
        return saved as any;
      },
      async findWebhookEvent(gateway, gatewayEventId) {
        const event = webhookEventsMap.get(`${gateway}:${gatewayEventId}`);
        return event ? { ...event } : null;
      },
      async findPendingWebhookEvents(gateway, limit = 50) {
        return Array.from(webhookEventsMap.values())
          .filter((e) => e.gateway === gateway && ['received', 'processing'].includes(e.processingStatus))
          .slice(0, limit);
      },
      async updateWebhookEventStatus(id, status, options) {
        const isString = typeof options === 'string';
        const errorMessage = isString ? options : options?.errorMessage;
        const paymentId = isString ? undefined : options?.paymentId;
        const paymentAttemptId = isString ? undefined : options?.paymentAttemptId;
        const transactionId = isString ? undefined : options?.transactionId;

        for (const [key, val] of webhookEventsMap.entries()) {
          if (val.id === id) {
            webhookEventsMap.set(key, {
              ...val,
              processingStatus: status,
              errorMessage: errorMessage || null,
              ...(paymentId !== undefined ? { paymentId } : {}),
              ...(paymentAttemptId !== undefined ? { paymentAttemptId } : {}),
              ...(transactionId !== undefined ? { transactionId } : {}),
            });
          }
        }
      },
      async createTransaction(entry) {
        const id = `tx-uuid-${transactionsMap.size + 1}`;
        const record = {
          ...entry,
          id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        transactionsMap.set(id, record);
        return { ...record } as any;
      },
      async findTransactionByGatewayId(gateway, gatewayTransactionId, type) {
        const found = Array.from(transactionsMap.values()).find(
          (t) => t.gateway === gateway && t.gatewayTransactionId === gatewayTransactionId && t.type === type,
        );
        return found ? { ...found } : null;
      },
      async confirmPaymentAtomically(params) {
        const attempt = attemptsMap.get(params.paymentAttemptId);
        if (attempt) {
          attempt.status = 'succeeded';
          attempt.gatewayPaymentId = params.gatewayPaymentId;
          if (params.paymentMethod) attempt.paymentMethod = params.paymentMethod as any;
          attempt.completedAt = new Date().toISOString();
        }
        if (paymentRecord) {
          paymentRecord.status = 'paid';
          paymentRecord.gatewayPaymentId = params.gatewayPaymentId;
          if (params.paymentMethod) paymentRecord.paymentMethod = params.paymentMethod as any;
          paymentRecord.paidAt = new Date().toISOString();
        }
        if (orderState.status === 'pending_payment') {
          orderState.status = 'placed';
        }
        orderState.paymentStatus = 'paid';

        const txId = `tx-uuid-${transactionsMap.size + 1}`;
        transactionsMap.set(txId, {
          id: txId,
          paymentId: paymentRecord?.id || 'pay-uuid-root',
          paymentAttemptId: params.paymentAttemptId,
          currency: params.currency,
          gateway: 'razorpay',
          gatewayTransactionId: params.gatewayPaymentId,
          type: 'capture',
          status: 'succeeded',
          amount: params.amount,
        });

        return {
          success: true,
          isIdempotentReplay: false,
          orderId: orderState.orderId,
          paymentId: paymentRecord?.id || 'pay-uuid-root',
          paymentAttemptId: params.paymentAttemptId,
          transactionId: txId,
          gatewayPaymentId: params.gatewayPaymentId,
          paymentStatus: 'paid',
          orderStatus: orderState.status,
          paymentMethod: params.paymentMethod || null,
          amount: params.amount,
          currency: params.currency,
          isOverpayment: false,
        };
      },
      async failPaymentAttemptAtomically(params) {
        const attempt = attemptsMap.get(params.paymentAttemptId);
        if (attempt) {
          attempt.status = 'failed';
          attempt.failureCode = params.failureCode;
          attempt.failureMessage = params.failureMessage;
        }
        if (paymentRecord && paymentRecord.status !== 'paid') {
          paymentRecord.status = 'failed';
          paymentRecord.failureReason = params.failureMessage;
        }
        if (orderState.paymentStatus !== 'paid') {
          orderState.paymentStatus = 'failed';
        }
        return {
          success: true,
          isIdempotentReplay: false,
          paymentAttemptId: params.paymentAttemptId,
          attemptStatus: 'failed',
          paymentStatus: paymentRecord?.status || 'failed',
          orderPaymentStatus: orderState.paymentStatus,
          isStaleAttempt: false,
        };
      },
    };

    const orderPaymentPort: OrderPaymentPort = {
      async getOrderForPayment(orderId: string, userId: string) {
        if (orderState.orderId !== orderId) throw new Error('Order not found');
        if (orderState.userId !== userId) {
          throw new ForbiddenError('You do not have permission to pay for this order');
        }
        return { ...orderState };
      },
      async confirmOrderPayment(orderId: string) {
        if (orderState.orderId !== orderId) throw new Error('Order not found');
        orderState.status = 'placed';
        orderState.paymentStatus = 'paid';
      },
      async failOrderPayment(orderId: string) {
        if (orderState.orderId !== orderId) throw new Error('Order not found');
        orderState.paymentStatus = 'failed';
      },
    };

    let gatewayAmountToReturn = 1299;
    let gatewayStatusToReturn = 'captured';
    let gatewayMethodToReturn = 'upi';
    let signatureValid = true;

    const paymentGateway: PaymentGatewayPort = {
      async createOrder(params) {
        return {
          gatewayOrderId: `order_rzp_${Date.now()}_att_${params.notes?.attemptNumber}`,
          amount: params.amount,
          currency: params.currency,
          keyId: 'rzp_test_mockKey123',
        };
      },
      verifySignature() {
        return signatureValid;
      },
      verifyWebhookSignature() {
        return signatureValid;
      },
      parseWebhookEvent(rawBody) {
        const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : JSON.parse(rawBody.toString('utf8'));
        return {
          eventId: parsed.id || 'evt_mock',
          eventType: parsed.event || 'payment.captured',
          gatewayOrderId: parsed.payload?.payment?.entity?.order_id,
          gatewayPaymentId: parsed.payload?.payment?.entity?.id,
          amount: parsed.payload?.payment?.entity?.amount ? parsed.payload.payment.entity.amount / 100 : 1299,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          payload: parsed,
        };
      },
      async fetchPayment(id) {
        return {
          id,
          orderId: 'order_rzp_mock',
          amount: gatewayAmountToReturn,
          currency: 'INR',
          status: gatewayStatusToReturn,
          method: gatewayMethodToReturn,
        };
      },
    };

    return {
      orderPaymentPort,
      paymentRepository,
      paymentGateway,
      getOrderState: () => ({ ...orderState }),
      getPaymentRecord: () => (paymentRecord ? { ...paymentRecord } : null),
      getAllAttempts: () => Array.from(attemptsMap.values()),
      setGatewayAmount: (amt: number) => { gatewayAmountToReturn = amt; },
      setGatewayStatus: (st: string) => { gatewayStatusToReturn = st; },
      setGatewayMethod: (m: string) => { gatewayMethodToReturn = m; },
      setSignatureValid: (v: boolean) => { signatureValid = v; },
    };
  };

  it('Happy Path: Complete order payment, method capture, and idempotent webhook replay', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);
    const verifyPayment = createVerifyPayment(harness);
    const handleWebhook = createHandlePaymentWebhook(harness);

    // 1. Customer initiates payment
    const initResult = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      paymentMethod: 'upi',
    });

    assert.equal(initResult.amount, 1299);
    assert.equal(initResult.currency, 'INR');
    assert.equal(initResult.attemptNumber, 1);
    assert.ok(initResult.gatewayOrderId.startsWith('order_rzp_'));

    // 2. Customer completes checkout and frontend invokes verifyPayment
    const verifyResult = await verifyPayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      gatewayOrderId: initResult.gatewayOrderId,
      gatewayPaymentId: 'pay_rzp_mock_success_001',
      signature: 'valid_crypto_signature_hex',
    });

    assert.equal(verifyResult.success, true);
    assert.equal(verifyResult.paymentStatus, 'paid');
    assert.equal(verifyResult.orderStatus, 'placed');
    assert.equal(verifyResult.paymentMethod, 'upi');
    assert.equal(verifyResult.amount, 1299);

    // Verify internal state updated authoritatively
    const order = harness.getOrderState();
    assert.equal(order.status, 'placed');
    assert.equal(order.paymentStatus, 'paid');

    const payment = harness.getPaymentRecord();
    assert.equal(payment?.status, 'paid');
    assert.equal(payment?.paymentMethod, 'upi');

    // 3. Delayed webhook arrives after order was already verified
    const webhookResult = await handleWebhook({
      rawBody: JSON.stringify({
        id: 'evt_delayed_001',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_rzp_mock_success_001',
              order_id: initResult.gatewayOrderId,
              amount: 129900, // in paise
              method: 'upi',
            },
          },
        },
      }),
      signatureHeader: 'valid_webhook_sig',
    });

    assert.equal(webhookResult.received, true);
    assert.equal(webhookResult.processed, true);
    // Order and payment remain confirmed without corruption
    assert.equal(harness.getOrderState().paymentStatus, 'paid');
  });

  it('Customer Retry Scenario: Multiple attempts on same internal order with method changes', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);
    const verifyPayment = createVerifyPayment(harness);

    // Attempt 1: Customer chooses 'card'
    const attempt1 = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      paymentMethod: 'card',
    });
    assert.equal(attempt1.attemptNumber, 1);

    // Simulate card OTP failure or bad signature
    harness.setSignatureValid(false);
    await assert.rejects(
      () =>
        verifyPayment({
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          userId: 'usr-customer-1',
          gatewayOrderId: attempt1.gatewayOrderId,
          gatewayPaymentId: 'pay_declined_123',
          signature: 'invalid_sig',
        }),
      ValidationError,
    );

    // Internal order is still pending/unpaid (not cancelled, no duplicate order created!)
    assert.equal(harness.getOrderState().status, 'pending_payment');

    // Attempt 2: Customer switches method to 'upi' and retries on same order
    harness.setSignatureValid(true);
    harness.setGatewayMethod('upi');
    const attempt2 = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      paymentMethod: 'upi',
    });

    assert.equal(attempt2.attemptNumber, 2);
    assert.notEqual(attempt2.gatewayOrderId, attempt1.gatewayOrderId);

    // Customer completes UPI successfully
    const verify2 = await verifyPayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      gatewayOrderId: attempt2.gatewayOrderId,
      gatewayPaymentId: 'pay_upi_success_456',
      signature: 'valid_sig',
    });

    assert.equal(verify2.success, true);
    assert.equal(verify2.paymentStatus, 'paid');
    assert.equal(verify2.orderStatus, 'placed');
    assert.equal(verify2.paymentMethod, 'upi');

    // Audit trail verification: both attempts preserved with their respective methods!
    const allAttempts = harness.getAllAttempts();
    assert.equal(allAttempts.length, 2);
    assert.equal(allAttempts[0].attemptNumber, 1);
    assert.equal(allAttempts[0].paymentMethod, 'card');
    assert.equal(allAttempts[0].status, 'failed');

    assert.equal(allAttempts[1].attemptNumber, 2);
    assert.equal(allAttempts[1].paymentMethod, 'upi');
    assert.equal(allAttempts[1].status, 'succeeded');
  });

  it('Zero-Trust: Rejects payment initiation on already paid order', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);
    const verifyPayment = createVerifyPayment(harness);

    const init = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
    });

    await verifyPayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      gatewayOrderId: init.gatewayOrderId,
      gatewayPaymentId: 'pay_123',
      signature: 'sig',
    });

    // Attempting to initiate payment on already paid order throws ConflictError
    await assert.rejects(
      () =>
        initiatePayment({
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          userId: 'usr-customer-1',
        }),
      ConflictError,
    );
  });

  it('Zero-Trust: Rejects cross-user authorization tampering', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);

    // Malicious user attempts to pay for customer 1's order
    await assert.rejects(
      () =>
        initiatePayment({
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          userId: 'usr-malicious-attacker',
        }),
      ForbiddenError,
    );
  });

  it('Zero-Trust: Detects and rejects gateway amount tampering', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);
    const verifyPayment = createVerifyPayment(harness);

    const init = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
    });

    // Gateway reports amount 100 instead of 1299
    harness.setGatewayAmount(100);

    await assert.rejects(
      () =>
        verifyPayment({
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          userId: 'usr-customer-1',
          gatewayOrderId: init.gatewayOrderId,
          gatewayPaymentId: 'pay_tampered_123',
          signature: 'sig',
        }),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Amount does not match/);
        return true;
      },
    );

    assert.equal(harness.getOrderState().paymentStatus, 'failed');
    assert.equal(harness.getOrderState().status, 'pending_payment'); // order is not confirmed
  });

  it('Zero-Trust: Out-of-order webhook delivery never regresses paid order status', async () => {
    const harness = createLifecycleHarness();
    const initiatePayment = createInitiatePayment(harness);
    const verifyPayment = createVerifyPayment(harness);
    const handleWebhook = createHandlePaymentWebhook(harness);

    const init = await initiatePayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
    });

    await verifyPayment({
      orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
      userId: 'usr-customer-1',
      gatewayOrderId: init.gatewayOrderId,
      gatewayPaymentId: 'pay_valid_123',
      signature: 'sig',
    });

    assert.equal(harness.getOrderState().paymentStatus, 'paid');

    // Out-of-order payment.failed webhook arrives
    const webhookResult = await handleWebhook({
      rawBody: JSON.stringify({
        id: 'evt_delayed_fail',
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_valid_123',
              order_id: init.gatewayOrderId,
              error_description: 'Belated failure notice',
            },
          },
        },
      }),
      signatureHeader: 'valid_sig',
    });

    assert.equal(webhookResult.received, true);
    assert.equal(webhookResult.processed, true);
    // Order payment status remains paid!
    assert.equal(harness.getOrderState().paymentStatus, 'paid');
    assert.equal(harness.getOrderState().status, 'placed');
  });
});
