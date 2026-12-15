import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSupabasePaymentRepository } from '../SupabasePaymentRepository.js';
import { DomainError } from '../../../../../shared/errors/DomainErrors.js';

describe('SupabasePaymentRepository', () => {
  const createMockSupabase = (overrides: {
    data?: any;
    error?: any;
  } = {}) => {
    const chain = {
      select: () => chain,
      insert: () => chain,
      update: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      then: (resolve: (val: any) => void) => {
        if (overrides.error) resolve({ data: null, error: overrides.error });
        else resolve({ data: overrides.data, error: null });
      },
      maybeSingle: async () => {
        if (overrides.error) return { data: null, error: overrides.error };
        return { data: overrides.data, error: null };
      },
      single: async () => {
        if (overrides.error) return { data: null, error: overrides.error };
        return { data: overrides.data, error: null };
      },
    };

    return {
      from: () => chain,
    } as any;
  };

  const samplePaymentRow = {
    id: 'pay-uuid-1',
    order_id: 'ord-uuid-1',
    user_id: 'usr-1',
    gateway: 'razorpay',
    gateway_order_id: 'order_rzp_123',
    gateway_payment_id: 'pay_rzp_456',
    payment_method: 'upi',
    amount: 1299,
    currency: 'INR',
    status: 'paid',
    attempt_number: 1,
    failure_reason: null,
    paid_at: new Date().toISOString(),
    metadata: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const sampleAttemptRow = {
    id: 'att-uuid-1',
    payment_id: 'pay-uuid-1',
    amount: 1299,
    currency: 'INR',
    attempt_number: 1,
    gateway: 'razorpay',
    gateway_order_id: 'order_rzp_123',
    gateway_payment_id: 'pay_rzp_456',
    payment_method: 'upi',
    status: 'succeeded',
    failure_code: null,
    failure_message: null,
    idempotency_key: 'idemp-1',
    gateway_response: {},
    initiated_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  describe('findPaymentByOrderId', () => {
    it('returns mapped payment transaction when found', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: samplePaymentRow }),
      );
      const payment = await repo.findPaymentByOrderId('ord-uuid-1');

      assert.ok(payment);
      assert.equal(payment.id, 'pay-uuid-1');
      assert.equal(payment.orderId, 'ord-uuid-1');
      assert.equal(payment.amount, 1299);
      assert.equal(payment.paymentMethod, 'upi');
      assert.equal(payment.status, 'paid');
    });

    it('returns null when payment is not found', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: null }),
      );
      const payment = await repo.findPaymentByOrderId('nonexistent');
      assert.equal(payment, null);
    });

    it('throws DomainError on database failure', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ error: { message: 'Connection lost' } }),
      );
      await assert.rejects(
        () => repo.findPaymentByOrderId('ord-uuid-1'),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /Failed to fetch payment by order ID/);
          return true;
        },
      );
    });
  });

  describe('createPayment & createPaymentAttempt', () => {
    it('creates and maps payment record correctly', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: samplePaymentRow }),
      );
      const created = await repo.createPayment({
        orderId: 'ord-uuid-1',
        userId: 'usr-1',
        gateway: 'razorpay',
        gatewayOrderId: null,
        gatewayPaymentId: null,
        paymentMethod: null,
        amount: 1299,
        currency: 'INR',
        status: 'pending',
        attemptNumber: 1,
        failureReason: null,
        paidAt: null,
        metadata: {},
      });

      assert.equal(created.id, 'pay-uuid-1');
      assert.equal(created.amount, 1299);
    });

    it('creates and maps payment attempt record correctly', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: sampleAttemptRow }),
      );
      const created = await repo.createPaymentAttempt({
        paymentId: 'pay-uuid-1',
        amount: 1299,
        currency: 'INR',
        attemptNumber: 1,
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        paymentMethod: 'upi',
        status: 'created',
        failureCode: null,
        failureMessage: null,
        idempotencyKey: 'idemp-1',
        gatewayResponse: {},
        initiatedAt: new Date().toISOString(),
        completedAt: null,
      });

      assert.equal(created.id, 'att-uuid-1');
      assert.equal(created.paymentMethod, 'upi');
      assert.equal(created.status, 'succeeded');
    });
  });

  describe('updatePaymentStatus & updateAttemptStatus', () => {
    it('updates payment status and returns updated entity', async () => {
      const updatedRow = { ...samplePaymentRow, status: 'paid', payment_method: 'card' };
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: updatedRow }),
      );

      const result = await repo.updatePaymentStatus('pay-uuid-1', 'paid', {
        paymentMethod: 'card',
      });
      assert.equal(result.status, 'paid');
      assert.equal(result.paymentMethod, 'card');
    });
  });

  describe('createTransaction & findTransactionByGatewayId', () => {
    const sampleTxRow = {
      id: 'tx-uuid-1',
      payment_id: 'pay-uuid-1',
      payment_attempt_id: 'att-uuid-1',
      gateway: 'razorpay',
      gateway_transaction_id: 'pay_rzp_456',
      type: 'capture',
      status: 'succeeded',
      amount: 1299,
      currency: 'INR',
      idempotency_key: 'idemp-tx-1',
      gateway_response: {},
      failure_code: null,
      failure_message: null,
      notes: null,
      processed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    it('creates and maps transaction ledger entry correctly', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: sampleTxRow }),
      );
      const created = await repo.createTransaction({
        paymentId: 'pay-uuid-1',
        paymentAttemptId: 'att-uuid-1',
        gateway: 'razorpay',
        gatewayTransactionId: 'pay_rzp_456',
        type: 'capture',
        status: 'succeeded',
        amount: 1299,
        currency: 'INR',
        idempotencyKey: 'idemp-tx-1',
        gatewayResponse: {},
        failureCode: null,
        failureMessage: null,
        notes: null,
        processedAt: new Date().toISOString(),
      });

      assert.equal(created.id, 'tx-uuid-1');
      assert.equal(created.type, 'capture');
      assert.equal(created.status, 'succeeded');
      assert.equal(created.amount, 1299);
      assert.equal(created.gatewayTransactionId, 'pay_rzp_456');
    });

    it('finds transaction by gateway transaction ID', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: sampleTxRow }),
      );
      const found = await repo.findTransactionByGatewayId('razorpay', 'pay_rzp_456', 'capture');

      assert.ok(found);
      assert.equal(found.id, 'tx-uuid-1');
      assert.equal(found.gatewayTransactionId, 'pay_rzp_456');
    });
  });

  describe('recordWebhookEvent & findPendingWebhookEvents', () => {
    const sampleEventRow = {
      id: 'event-uuid-1',
      gateway: 'razorpay',
      gateway_event_id: 'evt_123',
      event_type: 'payment.captured',
      payment_id: 'pay-uuid-1',
      payment_attempt_id: 'att-uuid-1',
      transaction_id: 'tx-uuid-1',
      signature_verified: true,
      processing_status: 'processing',
      payload: { event: 'payment.captured' },
      raw_body: '{"event":"payment.captured"}',
      processing_attempts: 1,
      error_message: null,
      received_at: new Date().toISOString(),
      processed_at: null,
      created_at: new Date().toISOString(),
    };

    it('records incoming webhook event and returns mapped entity', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: sampleEventRow }),
      );

      const created = await repo.recordWebhookEvent({
        gateway: 'razorpay',
        gatewayEventId: 'evt_123',
        eventType: 'payment.captured',
        paymentId: 'pay-uuid-1',
        paymentAttemptId: 'att-uuid-1',
        transactionId: 'tx-uuid-1',
        signatureVerified: true,
        processingStatus: 'processing',
        payload: { event: 'payment.captured' },
        rawBody: '{"event":"payment.captured"}',
        processingAttempts: 1,
        errorMessage: null,
        receivedAt: new Date().toISOString(),
        processedAt: null,
      });

      assert.equal(created.id, 'event-uuid-1');
      assert.equal(created.gatewayEventId, 'evt_123');
      assert.equal(created.processingStatus, 'processing');
    });

    it('finds pending webhook events for recovery', async () => {
      const repo = createSupabasePaymentRepository(
        createMockSupabase({ data: [sampleEventRow] }),
      );

      const pending = await repo.findPendingWebhookEvents('razorpay', 10);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].gatewayEventId, 'evt_123');
    });
  });
});
