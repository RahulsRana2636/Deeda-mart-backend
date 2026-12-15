import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPaymentController } from '../PaymentController.js';
import {
  validateInitiatePayment,
  validateVerifyPayment,
} from '../../middlewares/paymentValidation.js';
import { UnauthorizedError, ValidationError } from '../../../../../../shared/errors/DomainErrors.js';

describe('PaymentController & Middlewares', () => {
  const createMockReqRes = (overrides: {
    user?: any;
    body?: any;
    headers?: any;
    params?: any;
  } = {}) => {
    const req = {
      user: overrides.user,
      body: overrides.body || {},
      headers: overrides.headers || {},
      params: overrides.params || {},
    } as any;

    let statusCode = 200;
    let jsonBody: any = null;

    const res = {
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      json: (data: any) => {
        jsonBody = data;
        return res;
      },
      getStatusCode: () => statusCode,
      getJsonBody: () => jsonBody,
    } as any;

    let nextError: any = null;
    const next = (err?: any) => {
      if (err) nextError = err;
    };

    return { req, res, next, getNextError: () => nextError };
  };

  describe('validateInitiatePayment', () => {
    it('throws ValidationError if orderId is missing', () => {
      const { req, res, next } = createMockReqRes({ body: {} });
      assert.throws(
        () => validateInitiatePayment(req, res, next),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /orderId is required/);
          return true;
        },
      );
    });

    it('throws ValidationError if orderId is not a valid UUID', () => {
      const { req, res, next } = createMockReqRes({ body: { orderId: 'invalid-uuid-123' } });
      assert.throws(
        () => validateInitiatePayment(req, res, next),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /must be a valid UUID/);
          return true;
        },
      );
    });

    it('throws ValidationError if paymentMethod is unknown', () => {
      const { req, res, next } = createMockReqRes({
        body: { orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e', paymentMethod: 'bitcoin' },
      });
      assert.throws(
        () => validateInitiatePayment(req, res, next),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /paymentMethod must be one of/);
          return true;
        },
      );
    });

    it('calls next() without error for valid input', () => {
      let nextCalled = false;
      const { req, res } = createMockReqRes({
        body: { orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e', paymentMethod: 'upi' },
      });
      validateInitiatePayment(req, res, () => {
        nextCalled = true;
      });
      assert.ok(nextCalled);
    });
  });

  describe('PaymentController.initiatePayment', () => {
    it('throws UnauthorizedError if user is not authenticated', async () => {
      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
      });

      const { req, res, next, getNextError } = createMockReqRes({
        user: undefined,
        body: { orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e' },
      });

      await controller.initiatePayment(req, res, next);
      const err = getNextError();
      assert.ok(err instanceof UnauthorizedError);
      assert.match(err.message, /Authentication required/);
    });

    it('successfully initiates payment and responds with 200 JSON', async () => {
      const mockResult = {
        paymentId: 'pay-uuid-1',
        attemptId: 'att-uuid-1',
        gatewayOrderId: 'order_rzp_999',
        amount: 1299,
        currency: 'INR',
        keyId: 'rzp_test_key',
        orderNumber: 'ORD-2026-001',
        attemptNumber: 1,
      };

      const controller = createPaymentController({
        initiatePayment: async (input: any) => {
          assert.equal(input.orderId, '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e');
          assert.equal(input.userId, 'usr-123');
          assert.equal(input.paymentMethod, 'upi');
          return mockResult;
        },
      });

      const { req, res, next } = createMockReqRes({
        user: { id: 'usr-123', role: 'user' },
        body: {
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          paymentMethod: 'upi',
        },
      });

      await controller.initiatePayment(req, res, next);
      assert.equal(res.getStatusCode(), 200);
      const body = res.getJsonBody();
      assert.equal(body.success, true);
      assert.equal(body.data.gatewayOrderId, 'order_rzp_999');
      assert.equal(body.data.amount, 1299);
    });
  });

  describe('validateVerifyPayment', () => {
    it('throws ValidationError if parameters are missing', () => {
      const { req, res, next } = createMockReqRes({ body: {} });
      assert.throws(
        () => validateVerifyPayment(req, res, next),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /orderId must be a valid UUID/);
          return true;
        },
      );
    });

    it('calls next() for valid verify parameters', () => {
      let nextCalled = false;
      const { req, res } = createMockReqRes({
        body: {
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'valid_sig_123',
        },
      });
      validateVerifyPayment(req, res, () => {
        nextCalled = true;
      });
      assert.ok(nextCalled);
    });
  });

  describe('PaymentController.verifyPayment', () => {
    it('throws UnauthorizedError if user is not authenticated', async () => {
      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
        verifyPayment: async () => ({} as any),
      });

      const { req, res, next, getNextError } = createMockReqRes({
        user: undefined,
        body: {
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig_123',
        },
      });

      await controller.verifyPayment(req, res, next);
      const err = getNextError();
      assert.ok(err instanceof UnauthorizedError);
      assert.match(err.message, /Authentication required/);
    });

    it('successfully verifies payment and confirms order with 200 JSON', async () => {
      const mockResult = {
        success: true,
        orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
        paymentId: 'pay-uuid-1',
        gatewayPaymentId: 'pay_rzp_456',
        paymentStatus: 'paid',
        orderStatus: 'placed',
        paymentMethod: 'upi',
        amount: 1299,
        message: 'Payment verified and captured successfully',
      };

      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
        verifyPayment: async (input: any) => {
          assert.equal(input.orderId, '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e');
          assert.equal(input.userId, 'usr-123');
          assert.equal(input.gatewayOrderId, 'order_rzp_123');
          assert.equal(input.gatewayPaymentId, 'pay_rzp_456');
          assert.equal(input.signature, 'sig_123');
          return mockResult;
        },
      });

      const { req, res, next } = createMockReqRes({
        user: { id: 'usr-123', role: 'user' },
        body: {
          orderId: '0ebe30ca-4b67-48a5-85fa-fe5fa809d44e',
          gatewayOrderId: 'order_rzp_123',
          gatewayPaymentId: 'pay_rzp_456',
          signature: 'sig_123',
        },
      });

      await controller.verifyPayment(req, res, next);
      assert.equal(res.getStatusCode(), 200);
      const body = res.getJsonBody();
      assert.equal(body.success, true);
      assert.equal(body.data.paymentStatus, 'paid');
      assert.equal(body.data.orderStatus, 'placed');
      assert.equal(body.data.paymentMethod, 'upi');
    });
  });

  describe('PaymentController.handleWebhook', () => {
    it('throws ValidationError when rawBody is missing and does not fallback to JSON.stringify', async () => {
      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
        handlePaymentWebhook: async () => ({} as any),
      });

      const { req, res, next, getNextError } = createMockReqRes({
        headers: { 'x-razorpay-signature': 'a'.repeat(64) },
        body: { event: 'payment.captured' },
      });
      // req.rawBody is intentionally undefined

      await controller.handleWebhook(req, res, next);
      const err = getNextError();
      assert.ok(err instanceof ValidationError);
      assert.match(err.message, /Raw request body is required/);
    });

    it('throws ValidationError when X-Razorpay-Signature header is missing', async () => {
      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
        handlePaymentWebhook: async () => ({} as any),
      });

      const { req, res, next, getNextError } = createMockReqRes({
        headers: {},
        body: { event: 'payment.captured' },
      });
      (req as any).rawBody = '{"event":"payment.captured"}';

      await controller.handleWebhook(req, res, next);
      const err = getNextError();
      assert.ok(err instanceof ValidationError);
      assert.match(err.message, /Missing X-Razorpay-Signature/);
    });

    it('successfully receives and processes webhook, passing eventIdHeader and returning 200 { status: "ok" }', async () => {
      const mockResult = {
        received: true,
        processed: true,
        eventId: 'evt_123',
        eventType: 'payment.captured',
        message: 'Webhook processed successfully',
      };

      const controller = createPaymentController({
        initiatePayment: async () => ({} as any),
        handlePaymentWebhook: async (input: any) => {
          assert.equal(input.signatureHeader, 'rzp_sig_header_123');
          assert.equal(input.eventIdHeader, 'evt_header_777');
          assert.ok(input.rawBody.includes('payment.captured'));
          return mockResult;
        },
      });

      const { req, res, next } = createMockReqRes({
        headers: {
          'x-razorpay-signature': 'rzp_sig_header_123',
          'x-razorpay-event-id': 'evt_header_777',
        },
        body: {
          event: 'payment.captured',
        },
      });
      (req as any).rawBody = '{"event":"payment.captured"}';

      await controller.handleWebhook(req, res, next);
      assert.equal(res.getStatusCode(), 200);
      const body = res.getJsonBody();
      assert.equal(body.status, 'ok');
      assert.equal(body.data.eventId, 'evt_123');
    });
  });
});
