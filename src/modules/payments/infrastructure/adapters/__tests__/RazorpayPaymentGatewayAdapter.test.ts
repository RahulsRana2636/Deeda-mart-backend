import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRazorpayPaymentGatewayAdapter } from '../RazorpayPaymentGatewayAdapter.js';
import { ValidationError, DomainError } from '../../../../../shared/errors/DomainErrors.js';

describe('RazorpayPaymentGatewayAdapter', () => {
  const config = {
    keyId: 'rzp_test_mockKeyId123',
    keySecret: 'mockKeySecret456789',
    webhookSecret: 'mockWebhookSecret987654',
  };

  const createMockRazorpayClient = (overrides: {
    ordersCreate?: (params: any) => Promise<any>;
    paymentsFetch?: (id: string) => Promise<any>;
  } = {}) => {
    return {
      orders: {
        create: overrides.ordersCreate || (async (params: any) => ({
          id: 'order_rzp_12345',
          amount: params.amount,
          currency: params.currency,
          receipt: params.receipt,
          status: 'created',
        })),
      },
      payments: {
        fetch: overrides.paymentsFetch || (async (id: string) => ({
          id,
          order_id: 'order_rzp_12345',
          amount: 50000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          email: 'customer@example.com',
          contact: '+919876543210',
        })),
      },
    } as any;
  };

  describe('createOrder', () => {
    it('creates an order successfully with correct amount in paise and truncated receipt', async () => {
      let passedParams: any = null;
      const mockClient = createMockRazorpayClient({
        ordersCreate: async (params) => {
          passedParams = params;
          return {
            id: 'order_mock_999',
            amount: params.amount,
            currency: params.currency,
          };
        },
      });

      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);
      const result = await adapter.createOrder({
        amount: 250, // 250 INR standard
        currency: 'INR',
        receipt: 'receipt_very_long_receipt_identifier_that_exceeds_forty_characters_limit_123456789',
        notes: { orderId: 'ord-123' },
      });

      assert.equal(result.gatewayOrderId, 'order_mock_999');
      assert.equal(result.amount, 250);
      assert.equal(result.currency, 'INR');
      assert.equal(result.keyId, config.keyId);
      assert.equal(passedParams.amount, 25000); // 25000 paise sent to Razorpay
      assert.equal(passedParams.currency, 'INR');
      assert.ok(passedParams.receipt.length <= 40);
    });

    it('throws ValidationError if amount is 0 or negative', async () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());

      await assert.rejects(
        () => adapter.createOrder({ amount: 0, currency: 'INR', receipt: 'rcpt_1' }),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /greater than zero/);
          return true;
        },
      );
    });

    it('wraps gateway client errors in DomainError', async () => {
      const mockClient = createMockRazorpayClient({
        ordersCreate: async () => {
          throw new Error('Network timeout contacting Razorpay');
        },
      });

      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);

      await assert.rejects(
        () => adapter.createOrder({ amount: 1000, currency: 'INR', receipt: 'rcpt_1' }),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /Razorpay order creation failed/);
          return true;
        },
      );
    });
  });

  describe('verifySignature', () => {
    it('returns true when HMAC-SHA256 signature is valid', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const gatewayOrderId = 'order_valid_123';
      const gatewayPaymentId = 'pay_valid_456';

      const validSignature = crypto
        .createHmac('sha256', config.keySecret)
        .update(`${gatewayOrderId}|${gatewayPaymentId}`)
        .digest('hex');

      const isValid = adapter.verifySignature({
        gatewayOrderId,
        gatewayPaymentId,
        signature: validSignature,
      });

      assert.equal(isValid, true);
    });

    it('returns false when signature does not match', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());

      const isValid = adapter.verifySignature({
        gatewayOrderId: 'order_123',
        gatewayPaymentId: 'pay_456',
        signature: 'invalid_tampered_signature_hex_value_1234567890abcdef',
      });

      assert.equal(isValid, false);
    });

    it('returns false when any required parameter is empty', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());

      assert.equal(
        adapter.verifySignature({ gatewayOrderId: '', gatewayPaymentId: 'pay_1', signature: 'sig' }),
        false,
      );
      assert.equal(
        adapter.verifySignature({ gatewayOrderId: 'ord_1', gatewayPaymentId: '', signature: 'sig' }),
        false,
      );
      assert.equal(
        adapter.verifySignature({ gatewayOrderId: 'ord_1', gatewayPaymentId: 'pay_1', signature: '' }),
        false,
      );
    });
  });

  describe('verifyWebhookSignature', () => {
    it('returns true for a valid webhook signature with string body', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1' } } } });

      const signature = crypto
        .createHmac('sha256', config.webhookSecret)
        .update(rawBody)
        .digest('hex');

      const isValid = adapter.verifyWebhookSignature(rawBody, signature);
      assert.equal(isValid, true);
    });

    it('returns true for a valid webhook signature with Buffer body', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const rawBodyBuffer = Buffer.from(JSON.stringify({ event: 'payment.authorized' }), 'utf8');

      const signature = crypto
        .createHmac('sha256', config.webhookSecret)
        .update(rawBodyBuffer)
        .digest('hex');

      const isValid = adapter.verifyWebhookSignature(rawBodyBuffer, signature);
      assert.equal(isValid, true);
    });

    it('returns false when webhook signature does not match', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const rawBody = '{"event":"payment.captured"}';
      const fakeValidHex = 'a'.repeat(64);

      const isValid = adapter.verifyWebhookSignature(rawBody, fakeValidHex);
      assert.equal(isValid, false);
    });

    it('returns false when webhook signature is malformed or not 64-hex chars', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const rawBody = '{"event":"payment.captured"}';

      assert.equal(adapter.verifyWebhookSignature(rawBody, 'short_signature'), false);
      assert.equal(adapter.verifyWebhookSignature(rawBody, 'z'.repeat(64)), false); // non-hex
      assert.equal(adapter.verifyWebhookSignature(rawBody, ''), false);
    });

    it('returns false when request body has been modified after signing', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const originalBody = '{"event":"payment.captured","amount":5000}';
      const tamperedBody = '{"event":"payment.captured","amount":1000}';

      const signature = crypto
        .createHmac('sha256', config.webhookSecret)
        .update(originalBody)
        .digest('hex');

      assert.equal(adapter.verifyWebhookSignature(tamperedBody, signature), false);
    });

    it('throws DomainError when RAZORPAY_WEBHOOK_SECRET is empty or missing', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(
        { ...config, webhookSecret: '' },
        createMockRazorpayClient(),
      );
      assert.throws(
        () => adapter.verifyWebhookSignature('{"event":"test"}', 'a'.repeat(64)),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /RAZORPAY_WEBHOOK_SECRET is not configured/);
          return true;
        },
      );
    });
  });

  describe('parseWebhookEvent', () => {
    it('correctly parses payment.captured payload', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const payload = {
        id: 'evt_cap_001',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_captured_123',
              order_id: 'order_rzp_999',
              amount: 79900,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      };

      const result = adapter.parseWebhookEvent(JSON.stringify(payload));
      assert.equal(result.eventId, 'evt_cap_001');
      assert.equal(result.eventType, 'payment.captured');
      assert.equal(result.gatewayOrderId, 'order_rzp_999');
      assert.equal(result.gatewayPaymentId, 'pay_captured_123');
      assert.equal(result.amount, 799); // 79900 paise converted to 799 INR
      assert.equal(result.currency, 'INR');
      assert.equal(result.status, 'captured');
    });

    it('gives precedence to eventIdHeader over payload id', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const payload = { id: 'evt_payload_111', event: 'payment.captured', payload: {} };

      const result = adapter.parseWebhookEvent(JSON.stringify(payload), 'evt_header_999');
      assert.equal(result.eventId, 'evt_header_999');
    });

    it('correctly parses payment.failed payload with error details', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());
      const payload = {
        id: 'evt_failed_002',
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_456',
              order_id: 'order_rzp_888',
              amount: 50000,
              currency: 'INR',
              status: 'failed',
              error_code: 'BAD_REQUEST_ERROR',
              error_description: 'Payment was declined by bank',
            },
          },
        },
      };

      const result = adapter.parseWebhookEvent(JSON.stringify(payload));
      assert.equal(result.eventType, 'payment.failed');
      assert.equal(result.errorCode, 'BAD_REQUEST_ERROR');
      assert.equal(result.errorDescription, 'Payment was declined by bank');
    });

    it('throws ValidationError when payload is malformed JSON', () => {
      const adapter = createRazorpayPaymentGatewayAdapter(config, createMockRazorpayClient());

      assert.throws(
        () => adapter.parseWebhookEvent('invalid json {{{'),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /Unable to parse gateway webhook payload/);
          return true;
        },
      );
    });
  });

  describe('fetchPayment', () => {
    it('fetches and maps gateway payment details successfully', async () => {
      const mockClient = createMockRazorpayClient();
      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);

      const payment = await adapter.fetchPayment('pay_valid_123');
      assert.equal(payment.id, 'pay_valid_123');
      assert.equal(payment.orderId, 'order_rzp_12345');
      assert.equal(payment.amount, 500); // 50000 paise converted to 500 INR
      assert.equal(payment.status, 'captured');
      assert.equal(payment.method, 'upi');
    });

    it('throws DomainError if payment fetch fails', async () => {
      const mockClient = createMockRazorpayClient({
        paymentsFetch: async () => {
          throw new Error('Payment not found');
        },
      });

      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);

      await assert.rejects(
        () => adapter.fetchPayment('pay_nonexistent'),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /Razorpay fetchPayment failed/);
          return true;
        },
      );
    });
  });

  describe('fetchOrderPayments & refundPayment', () => {
    it('fetches order payments and maps paise to INR cleanly', async () => {
      const mockClient = {
        orders: {
          create: async () => ({}),
          fetchPayments: async (orderId: string) => ({
            items: [
              {
                id: 'pay_1',
                order_id: orderId,
                amount: 9500,
                currency: 'INR',
                status: 'captured',
                method: 'card',
              },
            ],
          }),
        },
        payments: { fetch: async () => ({}) },
      } as any;

      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);
      const payments = await adapter.fetchOrderPayments!('order_rzp_99');

      assert.equal(payments.length, 1);
      assert.equal(payments[0].id, 'pay_1');
      assert.equal(payments[0].amount, 95);
      assert.equal(payments[0].status, 'captured');
      assert.equal(payments[0].method, 'card');
    });

    it('issues Razorpay refund in paise and converts response amount back to INR', async () => {
      let refundArgs: any = null;
      const mockClient = {
        orders: { create: async () => ({}) },
        payments: {
          fetch: async () => ({}),
          refund: async (paymentId: string, params: any) => {
            refundArgs = { paymentId, params };
            return {
              id: 'rfnd_mock_1',
              payment_id: paymentId,
              amount: params.amount,
              currency: 'INR',
              status: 'processed',
            };
          },
        },
      } as any;

      const adapter = createRazorpayPaymentGatewayAdapter(config, mockClient);
      const refund = await adapter.refundPayment!({
        gatewayPaymentId: 'pay_1',
        amount: 95,
        notes: { reason: 'WEBHOOK_TIMEOUT_AUTO_REFUND' },
      });

      assert.equal(refundArgs.paymentId, 'pay_1');
      assert.equal(refundArgs.params.amount, 9500);
      assert.equal(refund.gatewayRefundId, 'rfnd_mock_1');
      assert.equal(refund.amount, 95);
      assert.equal(refund.status, 'processed');
    });
  });
});
