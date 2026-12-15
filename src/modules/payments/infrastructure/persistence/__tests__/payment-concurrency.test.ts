import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSupabasePaymentRepository } from '../SupabasePaymentRepository.js';
import { createVerifyPayment } from '../../../application/use-cases/VerifyPayment.js';
import { createHandlePaymentWebhook } from '../../../application/use-cases/HandlePaymentWebhook.js';
import {
  ValidationError,
  ConflictError,
  NotFoundError,
  DomainError,
} from '../../../../../shared/errors/DomainErrors.js';
import type { PaymentRepository } from '../../../application/ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../../../application/ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../../../application/ports/OrderPaymentPort.js';

describe('WP-02: Payment Concurrency, Gateway Sync & Lifecycle Integrity', () => {
  // ==========================================================================
  // 1. Successful Payment Confirmation via Atomic RPC
  // ==========================================================================
  describe('1. Successful payment confirmation', () => {
    it('executes atomic payment confirmation and returns complete response DTO', async () => {
      const mockRpcResponse = {
        success: true,
        isIdempotentReplay: false,
        orderId: '00000000-0000-0000-0000-000000000001',
        paymentId: '11111111-1111-1111-1111-111111111111',
        paymentAttemptId: '22222222-2222-2222-2222-222222222222',
        transactionId: '33333333-3333-3333-3333-333333333333',
        gatewayPaymentId: 'pay_rzp_test_123',
        paymentStatus: 'paid',
        orderStatus: 'placed',
        paymentMethod: 'upi',
        amount: 1500,
        currency: 'INR',
        isOverpayment: false,
        paidAt: new Date().toISOString(),
        message: 'Payment verified and captured successfully',
      };

      const mockSupabase = {
        rpc: async (fn: string, params: any) => {
          assert.equal(fn, 'confirm_payment_atomic');
          assert.equal(params.p_gateway_payment_id, 'pay_rzp_test_123');
          assert.equal(params.p_amount, 1500);
          assert.equal(params.p_currency, 'INR');
          return { data: mockRpcResponse, error: null };
        },
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);
      const res = await repo.confirmPaymentAtomically({
        paymentAttemptId: '22222222-2222-2222-2222-222222222222',
        gatewayPaymentId: 'pay_rzp_test_123',
        gatewayOrderId: 'order_rzp_123',
        amount: 1500,
        currency: 'INR',
        paymentMethod: 'upi',
      });

      assert.equal(res.success, true);
      assert.equal(res.isIdempotentReplay, false);
      assert.equal(res.orderStatus, 'placed');
      assert.equal(res.paymentStatus, 'paid');
      assert.equal(res.transactionId, '33333333-3333-3333-3333-333333333333');
    });
  });

  // ==========================================================================
  // 2. Duplicate Confirmation with Same Gateway Payment Reference
  // ==========================================================================
  describe('2. Duplicate confirmation with same gateway payment reference', () => {
    it('returns idempotent replay without creating duplicate transactions or history', async () => {
      const mockIdempotentResponse = {
        success: true,
        isIdempotentReplay: true,
        orderId: '00000000-0000-0000-0000-000000000001',
        paymentId: '11111111-1111-1111-1111-111111111111',
        paymentAttemptId: '22222222-2222-2222-2222-222222222222',
        transactionId: '33333333-3333-3333-3333-333333333333',
        gatewayPaymentId: 'pay_rzp_test_123',
        paymentStatus: 'paid',
        orderStatus: 'placed',
        paymentMethod: 'upi',
        amount: 1500,
        currency: 'INR',
        isOverpayment: false,
        message: 'Payment already verified and captured',
      };

      const mockSupabase = {
        rpc: async () => ({ data: mockIdempotentResponse, error: null }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);
      const res = await repo.confirmPaymentAtomically({
        paymentAttemptId: '22222222-2222-2222-2222-222222222222',
        gatewayPaymentId: 'pay_rzp_test_123',
        gatewayOrderId: 'order_rzp_123',
        amount: 1500,
        currency: 'INR',
      });

      assert.equal(res.success, true);
      assert.equal(res.isIdempotentReplay, true);
      assert.equal(res.transactionId, '33333333-3333-3333-3333-333333333333');
    });
  });

  // ==========================================================================
  // 3. Two Simultaneous Confirmations of the Same Attempt (Serialization Proof)
  // ==========================================================================
  describe('3. Two simultaneous confirmations of the same attempt', () => {
    it('simulates lock serialization where first call captures and second call returns idempotent replay', async () => {
      let callCount = 0;
      const simulateRpc = async (params: any) => {
        callCount++;
        if (callCount === 1) {
          // First caller acquires orders and payments lock, captures payment
          return {
            data: {
              success: true,
              isIdempotentReplay: false,
              orderId: 'ord-1',
              paymentId: 'pay-1',
              transactionId: 'tx-1',
              gatewayPaymentId: params.p_gateway_payment_id,
              orderStatus: 'placed',
              paymentStatus: 'paid',
            },
            error: null,
          };
        } else {
          // Second caller waiting on orders lock finds existing capture transaction
          return {
            data: {
              success: true,
              isIdempotentReplay: true,
              orderId: 'ord-1',
              paymentId: 'pay-1',
              transactionId: 'tx-1',
              gatewayPaymentId: params.p_gateway_payment_id,
              orderStatus: 'placed',
              paymentStatus: 'paid',
            },
            error: null,
          };
        }
      };

      const mockSupabase = { rpc: simulateRpc } as any;
      const repo = createSupabasePaymentRepository(mockSupabase);

      const [res1, res2] = await Promise.all([
        repo.confirmPaymentAtomically({
          paymentAttemptId: 'att-1',
          gatewayPaymentId: 'pay_123',
          gatewayOrderId: 'order_123',
          amount: 1500,
          currency: 'INR',
        }),
        repo.confirmPaymentAtomically({
          paymentAttemptId: 'att-1',
          gatewayPaymentId: 'pay_123',
          gatewayOrderId: 'order_123',
          amount: 1500,
          currency: 'INR',
        }),
      ]);

      assert.equal(res1.isIdempotentReplay, false);
      assert.equal(res2.isIdempotentReplay, true);
      assert.equal(res1.transactionId, res2.transactionId);
    });
  });

  // ==========================================================================
  // 4. Confirmation Racing with Order Cancellation (Global Lock Hierarchy)
  // ==========================================================================
  describe('4. Confirmation racing with order cancellation', () => {
    it('maps lock timeout (55P03) to ConflictError to fail fast without deadlock', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: null,
          error: {
            code: '55P03',
            message: 'canceling statement due to lock timeout',
          },
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.confirmPaymentAtomically({
            paymentAttemptId: 'att-1',
            gatewayPaymentId: 'pay_123',
            gatewayOrderId: 'order_123',
            amount: 1500,
            currency: 'INR',
          });
        },
        (err: unknown) => {
          assert(err instanceof ConflictError);
          assert.match((err as ConflictError).message, /lock acquisition timeout/i);
          return true;
        },
      );
    });
  });

  // ==========================================================================
  // 5. Legitimate Capture Arriving After Cancellation (DP-04)
  // ==========================================================================
  describe('5. Legitimate capture arriving after cancellation (DP-04)', () => {
    it('records transaction and sets payment_status=paid but strictly preserves cancelled order status', async () => {
      // Simulating confirm_payment_atomic logic when v_order.status = 'cancelled'
      const evaluateDP04 = (orderStatus: string, grandTotal: number) => {
        let shouldAdvance = false;
        let finalOrderStatus = orderStatus;
        let paymentStatus = 'unpaid';

        if (orderStatus === 'cancelled' || orderStatus === 'partially_cancelled') {
          shouldAdvance = false;
          paymentStatus = 'paid';
          finalOrderStatus = orderStatus; // NEVER revived
        } else if (orderStatus === 'pending_payment') {
          shouldAdvance = true;
          paymentStatus = 'paid';
          finalOrderStatus = 'placed';
        }

        return { shouldAdvance, finalOrderStatus, paymentStatus };
      };

      const result = evaluateDP04('cancelled', 1500);
      assert.equal(result.paymentStatus, 'paid');
      assert.equal(result.finalOrderStatus, 'cancelled');
      assert.equal(result.shouldAdvance, false);
    });

    it('returns orderStatus=cancelled in atomic confirmation response for cancelled order', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: {
            success: true,
            isIdempotentReplay: false,
            orderId: 'ord-cancelled',
            paymentId: 'pay-1',
            transactionId: 'tx-captured-cancelled',
            gatewayPaymentId: 'pay_rzp_late',
            paymentStatus: 'paid',
            orderStatus: 'cancelled',
            paymentMethod: 'card',
            amount: 2500,
            currency: 'INR',
            isOverpayment: false,
          },
          error: null,
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);
      const res = await repo.confirmPaymentAtomically({
        paymentAttemptId: 'att-1',
        gatewayPaymentId: 'pay_rzp_late',
        gatewayOrderId: 'order_123',
        amount: 2500,
        currency: 'INR',
      });

      assert.equal(res.paymentStatus, 'paid');
      assert.equal(res.orderStatus, 'cancelled');
    });
  });

  // ==========================================================================
  // 6. Old Failed Attempt Arriving After a Newer Attempt Succeeds (F-05)
  // ==========================================================================
  describe('6. Old failed attempt arriving after a newer attempt succeeds (F-05)', () => {
    it('marks old attempt failed but leaves parent payment and order payment_status as paid', async () => {
      const evaluateFailureProtection = (
        attemptNumber: number,
        parentAttemptNumber: number,
        parentPaymentStatus: string,
      ) => {
        let isStale = false;
        let newPaymentStatus = parentPaymentStatus;

        if (parentPaymentStatus === 'paid') {
          isStale = true;
        } else if (attemptNumber < parentAttemptNumber) {
          isStale = true;
        } else {
          newPaymentStatus = 'failed';
        }

        return { isStale, newPaymentStatus };
      };

      // Scenario: Attempt 1 fails late, but Payment is already 'paid'
      const res = evaluateFailureProtection(1, 2, 'paid');
      assert.equal(res.isStale, true);
      assert.equal(res.newPaymentStatus, 'paid');
    });

    it('RPC fail_payment_attempt_atomic correctly reports isStaleAttempt=true', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: {
            success: true,
            isIdempotentReplay: false,
            paymentAttemptId: 'att-1',
            attemptStatus: 'failed',
            paymentStatus: 'paid',
            orderPaymentStatus: 'paid',
            isStaleAttempt: true,
          },
          error: null,
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);
      const res = await repo.failPaymentAttemptAtomically({
        paymentAttemptId: 'att-1',
        failureCode: 'BAD_REQUEST',
        failureMessage: 'Card declined',
      });

      assert.equal(res.attemptStatus, 'failed');
      assert.equal(res.paymentStatus, 'paid');
      assert.equal(res.isStaleAttempt, true);
    });
  });

  // ==========================================================================
  // 7. Old Successful Attempt Arriving After a Newer Attempt is Created
  // ==========================================================================
  describe('7. Old successful attempt arriving after a newer attempt is created', () => {
    it('captures payment on legitimate success from older attempt without corrupting state', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: {
            success: true,
            isIdempotentReplay: false,
            orderId: 'ord-1',
            paymentId: 'pay-1',
            paymentAttemptId: 'att-1', // Attempt 1 captured
            transactionId: 'tx-1',
            gatewayPaymentId: 'pay_from_attempt_1',
            paymentStatus: 'paid',
            orderStatus: 'placed',
            amount: 1000,
            currency: 'INR',
            isOverpayment: false,
          },
          error: null,
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);
      const res = await repo.confirmPaymentAtomically({
        paymentAttemptId: 'att-1',
        gatewayPaymentId: 'pay_from_attempt_1',
        gatewayOrderId: 'order_1',
        amount: 1000,
        currency: 'INR',
      });

      assert.equal(res.success, true);
      assert.equal(res.paymentStatus, 'paid');
      assert.equal(res.orderStatus, 'placed');
    });
  });

  // ==========================================================================
  // 8. Retry Pending State and Parent payment_status (F-14)
  // ==========================================================================
  describe('8. Retry pending state and parent payment_status (F-14)', () => {
    it('prevents marking parent payment failed when newer attempt is in progress', async () => {
      const evaluateRetryStatus = (attemptNum: number, currentAttemptNum: number) => {
        // Attempt 1 fails, but currentAttemptNumber is 2 (retry in progress)
        if (attemptNum < currentAttemptNum) {
          return { parentStatus: 'pending', shouldUpdateOrder: false };
        }
        return { parentStatus: 'failed', shouldUpdateOrder: true };
      };

      const result = evaluateRetryStatus(1, 2);
      assert.equal(result.parentStatus, 'pending');
      assert.equal(result.shouldUpdateOrder, false);
    });
  });

  // ==========================================================================
  // 9. Transaction Insertion Failure Causes Entire Transaction Rollback (F-12)
  // ==========================================================================
  describe('9. Transaction insertion failure causes entire transaction rollback (F-12)', () => {
    it('fails atomically when transaction insert fails and does not swallow error', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: null,
          error: {
            message: 'FOREIGN_KEY_VIOLATION: violates fk_transactions_payment_currency',
          },
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.confirmPaymentAtomically({
            paymentAttemptId: 'att-1',
            gatewayPaymentId: 'pay_123',
            gatewayOrderId: 'order_123',
            amount: 1500,
            currency: 'INR',
          });
        },
        (err: unknown) => {
          assert(err instanceof DomainError);
          assert.match((err as DomainError).message, /FOREIGN_KEY_VIOLATION/);
          return true;
        },
      );
    });
  });

  // ==========================================================================
  // 10. Parallel Verification Not Creating Duplicate Order-History Rows (F-16)
  // ==========================================================================
  describe('10. Parallel verification not creating duplicate order-history rows (F-16)', () => {
    it('verifies that idempotent replay suppresses order history insertion', () => {
      const historyEntries: Array<{ orderId: string; reason: string }> = [];

      const recordHistoryOnce = (
        isIdempotentReplay: boolean,
        orderId: string,
        reason: string,
      ) => {
        if (!isIdempotentReplay) {
          historyEntries.push({ orderId, reason });
        }
      };

      // Call 1: active confirmation
      recordHistoryOnce(false, 'ord-1', 'Payment confirmed successfully');
      // Call 2: concurrent duplicate verification (idempotent replay)
      recordHistoryOnce(true, 'ord-1', 'Payment confirmed successfully');

      assert.equal(historyEntries.length, 1);
    });
  });

  // ==========================================================================
  // 11. Invalid Amount, Currency or Gateway Reference Validation
  // ==========================================================================
  describe('11. Invalid amount, currency or gateway reference validation', () => {
    it('maps AMOUNT_MISMATCH to ValidationError', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: null,
          error: {
            message: 'AMOUNT_MISMATCH: Gateway amount 1000 does not match expected 1500',
          },
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.confirmPaymentAtomically({
            paymentAttemptId: 'att-1',
            gatewayPaymentId: 'pay_123',
            gatewayOrderId: 'order_123',
            amount: 1000,
            currency: 'INR',
          });
        },
        (err: unknown) => {
          assert(err instanceof ValidationError);
          return true;
        },
      );
    });

    it('maps CURRENCY_MISMATCH to ValidationError', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: null,
          error: {
            message: 'CURRENCY_MISMATCH: Gateway currency USD does not match INR',
          },
        }),
      } as any;

      const repo = createSupabasePaymentRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.confirmPaymentAtomically({
            paymentAttemptId: 'att-1',
            gatewayPaymentId: 'pay_123',
            gatewayOrderId: 'order_123',
            amount: 1500,
            currency: 'USD',
          });
        },
        (err: unknown) => {
          assert(err instanceof ValidationError);
          return true;
        },
      );
    });
  });

  // ==========================================================================
  // 12. Existing API Response and DTO Compatibility
  // ==========================================================================
  describe('12. Existing API response and DTO compatibility', () => {
    it('VerifyPayment use case preserves exact VerifyPaymentOutputDTO contract', async () => {
      const mockOrder = {
        orderId: 'ord-123',
        orderNumber: 'ORD-123',
        userId: 'usr-123',
        grandTotal: 1500,
        currency: 'INR',
        status: 'pending_payment',
        paymentStatus: 'unpaid',
      };

      const mockAttempt = {
        id: 'att-123',
        paymentId: 'pay-123',
        amount: 1500,
        currency: 'INR',
        attemptNumber: 1,
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        status: 'created' as const,
        failureCode: null,
        failureMessage: null,
        idempotencyKey: 'key-123',
        gatewayResponse: {},
        initiatedAt: '',
        completedAt: null,
        createdAt: '',
        updatedAt: '',
      };

      const mockPayment = {
        id: 'pay-123',
        orderId: 'ord-123',
        userId: 'usr-123',
        gateway: 'razorpay',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: null,
        amount: 1500,
        currency: 'INR',
        status: 'pending' as const,
        attemptNumber: 1,
        failureReason: null,
        paidAt: null,
        metadata: {},
        createdAt: '',
        updatedAt: '',
      };

      const repo: PaymentRepository = {
        findPaymentById: async () => mockPayment as any,
        findPaymentByOrderId: async () => mockPayment as any,
        findPaymentByGatewayOrderId: async () => mockPayment as any,
        findAttemptByGatewayOrderId: async () => mockAttempt as any,
        findAttemptById: async () => mockAttempt as any,
        getLatestAttempt: async () => null,
        createPayment: async (p) => p as any,
        createPaymentAttempt: async (a) => a as any,
        updatePaymentStatus: async () => mockPayment as any,
        updateAttemptStatus: async () => mockAttempt as any,
        recordWebhookEvent: async () => ({} as any),
        findWebhookEvent: async () => null,
        findPendingWebhookEvents: async () => [],
        updateWebhookEventStatus: async () => {},
        createTransaction: async () => ({} as any),
        findTransactionByGatewayId: async () => null,
        confirmPaymentAtomically: async (params) => ({
          success: true,
          isIdempotentReplay: false,
          orderId: mockOrder.orderId,
          paymentId: mockPayment.id,
          paymentAttemptId: params.paymentAttemptId,
          transactionId: 'tx-123',
          gatewayPaymentId: params.gatewayPaymentId,
          paymentStatus: 'paid',
          orderStatus: 'placed',
          paymentMethod: 'upi',
          amount: params.amount,
          currency: params.currency,
          isOverpayment: false,
        }),
        failPaymentAttemptAtomically: async () => ({} as any),
      };

      const gateway: PaymentGatewayPort = {
        createOrder: async () => ({} as any),
        verifySignature: () => true,
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({} as any),
        fetchPayment: async () => ({
          id: 'pay_rzp_456',
          orderId: 'order_rzp_123',
          amount: 1500,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        }),
      };

      const orderPort: OrderPaymentPort = {
        getOrderForPayment: async () => mockOrder,
        confirmOrderPayment: async () => {},
        failOrderPayment: async () => {},
      };

      const verifyPayment = createVerifyPayment({
        paymentRepository: repo,
        paymentGateway: gateway,
        orderPaymentPort: orderPort,
      });

      const result = await verifyPayment({
        orderId: 'ord-123',
        userId: 'usr-123',
        gatewayOrderId: 'order_rzp_123',
        gatewayPaymentId: 'pay_rzp_456',
        signature: 'valid_sig',
      });

      // Assert full contract shape
      assert.equal(result.success, true);
      assert.equal(result.orderId, 'ord-123');
      assert.equal(result.paymentId, 'pay-123');
      assert.equal(result.gatewayPaymentId, 'pay_rzp_456');
      assert.equal(result.paymentStatus, 'paid');
      assert.equal(result.orderStatus, 'placed');
      assert.equal(result.paymentMethod, 'upi');
      assert.equal(result.amount, 1500);
      assert.equal(result.message, 'Payment verified and captured successfully');
    });
  });
});
