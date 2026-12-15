import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOrderPaymentAdapter } from '../OrderPaymentAdapter.js';
import {
  NotFoundError,
  ForbiddenError,
  DomainError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('OrderPaymentAdapter', () => {
  const defaultOrder = {
    id: 'ord-uuid-1',
    order_number: 'ORD-2026-001',
    user_id: 'usr-123',
    grand_total: 1299,
    currency: 'INR',
    status: 'pending_payment',
    payment_status: 'unpaid',
    customer_name: 'John Doe',
    customer_phone: '+919876543210',
  };

  const createMockSupabase = (overrides: {
    orderData?: any;
    orderError?: any;
    updateError?: any;
    insertHistoryError?: any;
    onUpdate?: (updates: any) => void;
  } = {}) => {
    const resolvedOrderData =
      overrides.orderData !== undefined ? overrides.orderData : defaultOrder;

    return {
      from: (table: string) => {
        if (table === 'orders') {
          return {
            select: () => ({
              eq: (_col: string, _val: any) => ({
                maybeSingle: async () => {
                  if (overrides.orderError) return { data: null, error: overrides.orderError };
                  return { data: resolvedOrderData, error: null };
                },
              }),
            }),
            update: (updates: any) => {
              if (overrides.onUpdate) overrides.onUpdate(updates);
              return {
                eq: (_col: string, _val: any) => {
                  if (overrides.updateError) return Promise.resolve({ error: overrides.updateError });
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        }

        if (table === 'order_status_history') {
          return {
            insert: async (_row: any) => {
              if (overrides.insertHistoryError) return { error: overrides.insertHistoryError };
              return { error: null };
            },
          };
        }

        if (table === 'seller_orders') {
          return {
            update: (_updates: any) => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }

        return {} as any;
      },
    } as any;
  };

  describe('getOrderForPayment', () => {
    it('returns mapped order details when order exists and belongs to user', async () => {
      const mockOrder = {
        id: 'ord-uuid-1',
        order_number: 'ORD-2026-001',
        user_id: 'usr-123',
        grand_total: 1299,
        currency: 'INR',
        status: 'pending_payment',
        payment_status: 'unpaid',
        customer_name: 'John Doe',
        customer_phone: '+919876543210',
      };

      const adapter = createOrderPaymentAdapter(createMockSupabase({ orderData: mockOrder }));
      const result = await adapter.getOrderForPayment('ord-uuid-1', 'usr-123');

      assert.equal(result.orderId, 'ord-uuid-1');
      assert.equal(result.orderNumber, 'ORD-2026-001');
      assert.equal(result.userId, 'usr-123');
      assert.equal(result.grandTotal, 1299);
      assert.equal(result.status, 'pending_payment');
      assert.equal(result.paymentStatus, 'unpaid');
    });

    it('throws NotFoundError if order does not exist', async () => {
      const adapter = createOrderPaymentAdapter(createMockSupabase({ orderData: null }));

      await assert.rejects(
        () => adapter.getOrderForPayment('nonexistent-id', 'usr-123'),
        (err: any) => {
          assert.ok(err instanceof NotFoundError);
          assert.match(err.message, /not found/);
          return true;
        },
      );
    });

    it('throws ForbiddenError if order belongs to a different user', async () => {
      const mockOrder = {
        id: 'ord-uuid-2',
        order_number: 'ORD-2026-002',
        user_id: 'other-user',
        grand_total: 1299,
        status: 'pending_payment',
        payment_status: 'unpaid',
      };

      const adapter = createOrderPaymentAdapter(createMockSupabase({ orderData: mockOrder }));

      await assert.rejects(
        () => adapter.getOrderForPayment('ord-uuid-2', 'attacker-user'),
        (err: any) => {
          assert.ok(err instanceof ForbiddenError);
          assert.match(err.message, /permission/);
          return true;
        },
      );
    });

    it('throws DomainError if database query fails', async () => {
      const adapter = createOrderPaymentAdapter(
        createMockSupabase({ orderError: { message: 'Database connection failed' } }),
      );

      await assert.rejects(
        () => adapter.getOrderForPayment('ord-uuid-3', 'usr-123'),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /Failed to fetch order for payment/);
          return true;
        },
      );
    });
  });

  describe('confirmOrderPayment', () => {
    it('successfully confirms order payment and writes history', async () => {
      const adapter = createOrderPaymentAdapter(createMockSupabase());
      await assert.doesNotReject(() =>
        adapter.confirmOrderPayment('ord-uuid-1', 'pay-txn-123'),
      );
    });

    it('does not regress fulfillment status if order is already shipped', async () => {
      let appliedUpdates: any = null;
      const shippedOrder = {
        ...defaultOrder,
        status: 'shipped',
        payment_status: 'unpaid',
      };

      const adapter = createOrderPaymentAdapter(
        createMockSupabase({
          orderData: shippedOrder,
          onUpdate: (u) => {
            appliedUpdates = u;
          },
        }),
      );

      await adapter.confirmOrderPayment('ord-uuid-1', 'pay-txn-123');
      assert.ok(appliedUpdates);
      assert.equal(appliedUpdates.payment_status, 'paid');
      assert.equal(appliedUpdates.status, undefined); // Status was NOT overwritten to 'placed'!
    });

    it('throws DomainError if updating order status fails', async () => {
      const adapter = createOrderPaymentAdapter(
        createMockSupabase({ updateError: { message: 'Update constraint violation' } }),
      );

      await assert.rejects(
        () => adapter.confirmOrderPayment('ord-uuid-1', 'pay-txn-123'),
        (err: any) => {
          assert.ok(err instanceof DomainError);
          assert.match(err.message, /Failed to confirm order payment/);
          return true;
        },
      );
    });
  });

  describe('failOrderPayment', () => {
    it('successfully marks order payment as failed and logs reason', async () => {
      let appliedUpdates: any = null;
      const adapter = createOrderPaymentAdapter(
        createMockSupabase({
          onUpdate: (u) => {
            appliedUpdates = u;
          },
        }),
      );
      await assert.doesNotReject(() =>
        adapter.failOrderPayment('ord-uuid-1', 'Payment declined by bank'),
      );
      assert.equal(appliedUpdates?.payment_status, 'failed');
    });

    it('protects against out-of-order race: does not mark order failed if already paid', async () => {
      let updateAttempted = false;
      const paidOrder = {
        ...defaultOrder,
        status: 'placed',
        payment_status: 'paid',
      };

      const adapter = createOrderPaymentAdapter(
        createMockSupabase({
          orderData: paidOrder,
          onUpdate: () => {
            updateAttempted = true;
          },
        }),
      );

      await adapter.failOrderPayment('ord-uuid-1', 'Delayed payment failed notification');
      assert.equal(updateAttempted, false); // Protected: does not fail already-paid order
    });
  });
});
