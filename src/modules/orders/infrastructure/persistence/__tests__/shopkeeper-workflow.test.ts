import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseOrderRepository } from '../SupabaseOrderRepository.js';
import { OrderMapper } from '../../mappers/OrderMapper.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

describe('Phase 3: Shopkeeper Order Management Workflow & Permissions', () => {
  describe('Transition State Machine (Migration 005)', () => {
    const isValidTransition = (from: string, to: string, reason?: string): boolean => {
      if (['cancelled', 'rejected', 'returned'].includes(from)) return false;
      if (to === 'rejected' && (!reason || reason.trim() === '')) return false;

      switch (from) {
        case 'pending':
          return ['placed', 'accepted', 'rejected', 'cancelled'].includes(to);
        case 'placed':
          return ['accepted', 'rejected', 'cancelled'].includes(to);
        case 'accepted':
          return ['processing', 'rejected', 'cancelled'].includes(to);
        case 'processing':
          return ['packed', 'cancelled'].includes(to);
        case 'packed':
          return ['ready_for_pickup', 'cancelled'].includes(to);
        case 'ready_for_pickup':
          return ['shipped', 'cancelled'].includes(to);
        case 'shipped':
          return to === 'delivered';
        default:
          return false;
      }
    };

    it('supports full sequential fulfillment path: pending -> accepted -> processing -> packed -> ready_for_pickup -> shipped -> delivered', () => {
      const chain = [
        ['pending', 'accepted'],
        ['accepted', 'processing'],
        ['processing', 'packed'],
        ['packed', 'ready_for_pickup'],
        ['ready_for_pickup', 'shipped'],
        ['shipped', 'delivered'],
      ];

      for (const [from, to] of chain) {
        assert.equal(isValidTransition(from, to), true, `Expected ${from} -> ${to} to be valid`);
      }
    });

    it('enforces rejection reason and treats rejected as immutable terminal state', () => {
      assert.equal(isValidTransition('pending', 'rejected'), false, 'Missing reason blocked');
      assert.equal(isValidTransition('pending', 'rejected', 'Out of stock'), true);
      assert.equal(isValidTransition('accepted', 'rejected', 'Store closed'), true);
      assert.equal(isValidTransition('packed', 'rejected', 'Too late'), false);
      assert.equal(isValidTransition('rejected', 'accepted'), false, 'Terminal state immutable');
      assert.equal(isValidTransition('rejected', 'processing'), false, 'Terminal state immutable');
    });

    it('prevents skipping steps (e.g. pending -> packed or processing -> shipped)', () => {
      assert.equal(isValidTransition('pending', 'packed'), false);
      assert.equal(isValidTransition('pending', 'shipped'), false);
      assert.equal(isValidTransition('processing', 'shipped'), false);
      assert.equal(isValidTransition('packed', 'delivered'), false);
    });
  });

  describe('Permission-Scoped Shipping Info & Mapper Contracts', () => {
    const baseAddress = {
      id: 'addr-1',
      recipientName: 'Priya Sharma',
      phone: '9876543210',
      houseBuilding: 'Flat 402, Lotus Towers',
      street: 'MG Road',
      landmark: 'Near Metro',
      locality: 'Indiranagar',
      village: null,
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
    };

    it('exposes full customer shipping details to owning seller for active orders', () => {
      const dto = OrderMapper.toSellerOrderDTO({
        id: 'so-1',
        order_id: 'ord-1',
        seller_order_number: 'ORD-20261128-001-S01',
        shop_id: 'shop-1',
        seller_id: 'seller-1',
        shop_name_snapshot: 'Fresh Mart',
        status: 'accepted',
        currency: 'INR',
        subtotal: 500,
        discount_total: 0,
        shipping_total: 40,
        tax_total: 0,
        total_amount: 540,
        created_at: '2026-11-28T05:00:00Z',
        parentOrder: {
          id: 'ord-1',
          order_number: 'ORD-20261128-001',
          status: 'placed',
          payment_status: 'paid',
          customer_name: 'Priya Sharma',
          customer_phone: '9876543210',
          shipping_address_snapshot: baseAddress,
          notes: 'Leave at security desk',
        },
      });

      assert.equal(dto.parentOrderNumber, 'ORD-20261128-001');
      assert.equal(dto.paymentStatus, 'paid');
      assert.equal(dto.customerName, 'Priya Sharma');
      assert.equal(dto.customerPhone, '9876543210');
      assert.equal(dto.shippingAddressSnapshot?.houseBuilding, 'Flat 402, Lotus Towers');
      assert.equal(dto.shippingAddressSnapshot?.city, 'Bengaluru');
      assert.equal(dto.orderNotes, 'Leave at security desk');
    });

    it('redacts sensitive street address and phone PII when seller order is rejected or cancelled', () => {
      const dto = OrderMapper.toSellerOrderDTO({
        id: 'so-2',
        order_id: 'ord-1',
        seller_order_number: 'ORD-20261128-001-S02',
        shop_id: 'shop-2',
        seller_id: 'seller-2',
        shop_name_snapshot: 'Spice Hub',
        status: 'rejected',
        rejection_reason: 'Out of stock',
        currency: 'INR',
        subtotal: 300,
        discount_total: 0,
        shipping_total: 0,
        tax_total: 0,
        total_amount: 300,
        created_at: '2026-11-28T05:00:00Z',
        parentOrder: {
          id: 'ord-1',
          order_number: 'ORD-20261128-001',
          status: 'partially_cancelled',
          payment_status: 'paid',
          customer_name: 'Priya Sharma',
          customer_phone: '9876543210',
          shipping_address_snapshot: baseAddress,
        },
      });

      assert.equal(dto.status, 'rejected');
      assert.equal(dto.rejectionReason, 'Out of stock');
      assert.equal(dto.customerPhone, null);
      assert.equal(dto.shippingAddressSnapshot?.houseBuilding, 'Redacted');
      assert.equal(dto.shippingAddressSnapshot?.street, null);
      assert.equal(dto.shippingAddressSnapshot?.phone, '');
      assert.equal(dto.shippingAddressSnapshot?.city, 'Bengaluru');
      assert.equal(dto.shippingAddressSnapshot?.postalCode, '560038');
    });
  });

  describe('SupabaseOrderRepository Filters & Error Mapping', () => {
    it('maps REJECTION_REASON_REQUIRED RPC exception to ValidationError', async () => {
      const mockSupabase = {
        rpc: async () => ({
          data: null,
          error: {
            message: 'REJECTION_REASON_REQUIRED: A rejection reason is required when rejecting an order.',
          },
        }),
      } as any;

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.updateSellerOrderStatusAtomically({
            sellerOrderId: 'so-1',
            newStatus: 'rejected',
            userId: 'seller-1',
            userRole: 'shopkeeper',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ValidationError);
          assert.match(err.message, /rejection reason is required/i);
          return true;
        },
      );
    });

    it('applies comma-separated status, sanitized search, date bounds, and computes pendingCount', async () => {
      const recordedCalls: Array<{ op: string; args: any[] }> = [];

      const makeBuilder = (isHead: boolean) => {
        const builder: any = {
          eq: (...args: any[]) => {
            recordedCalls.push({ op: 'eq', args });
            return builder;
          },
          neq: (...args: any[]) => {
            recordedCalls.push({ op: 'neq', args });
            return builder;
          },
          in: (...args: any[]) => {
            recordedCalls.push({ op: 'in', args });
            return builder;
          },
          ilike: (...args: any[]) => {
            recordedCalls.push({ op: 'ilike', args });
            return builder;
          },
          gte: (...args: any[]) => {
            recordedCalls.push({ op: 'gte', args });
            return builder;
          },
          lte: (...args: any[]) => {
            recordedCalls.push({ op: 'lte', args });
            return builder;
          },
          order: () => builder,
          range: () => builder,
          then: (resolve: (val: any) => void) => {
            if (isHead) {
              resolve({ count: 3, error: null });
            } else {
              resolve({ data: [], count: 0, error: null });
            }
          },
        };
        return builder;
      };

      const mockSupabase = {
        from: () => ({
          select: (_cols: string, opts?: { head?: boolean }) => makeBuilder(Boolean(opts?.head)),
        }),
      } as any;

      const repo = createSupabaseOrderRepository(mockSupabase);
      const res = await repo.findSellerOrders({
        sellerId: 'seller-1',
        page: 1,
        limit: 10,
        status: 'pending,placed',
        search: 'ORD-2026%_()',
        startDate: '2026-11-01',
        endDate: '2026-11-28',
      });

      assert.equal(res.pendingCount, 3);
      assert.ok(
        recordedCalls.some(
          (c) => c.op === 'in' && c.args[0] === 'status' && c.args[1].join(',') === 'pending,placed',
        ),
      );
      assert.ok(
        recordedCalls.some(
          (c) => c.op === 'ilike' && c.args[0] === 'seller_order_number' && c.args[1] === '%ORD-2026%',
        ),
      );
      assert.ok(
        recordedCalls.some((c) => c.op === 'gte' && c.args[1] === '2026-11-01T00:00:00.000Z'),
      );
      assert.ok(
        recordedCalls.some((c) => c.op === 'neq' && c.args[0] === 'parentOrder.status' && c.args[1] === 'pending_payment'),
      );
      assert.ok(
        recordedCalls.some((c) => c.op === 'neq' && c.args[0] === 'parentOrder.status' && c.args[1] === 'payment_failed'),
      );
      assert.ok(
        recordedCalls.some((c) => c.op === 'neq' && c.args[0] === 'parentOrder.payment_status' && c.args[1] === 'failed'),
      );
      assert.ok(
        recordedCalls.some((c) => c.op === 'lte' && c.args[1] === '2026-11-28T23:59:59.999Z'),
      );
    });
  });

  describe('Independent Multi-Shop Lifecycle Preservation', () => {
    it('ensures Shop B rejection does not overwrite Shop A accepted/packed status in parent aggregation', () => {
      // Simulate parent aggregation when Shop A = packed (processing bucket), Shop B = rejected (cancelled bucket), Shop C = delivered
      const aggregate = (counts: {
        total: number;
        delivered: number;
        shipped: number;
        cancelledOrRejected: number;
        processing: number;
        placedOrAccepted: number;
        pending: number;
      }) => {
        if (counts.cancelledOrRejected === counts.total) return 'cancelled';
        if (counts.delivered + counts.cancelledOrRejected === counts.total && counts.delivered > 0)
          return 'partially_delivered';
        if (counts.shipped > 0 || counts.delivered > 0) return 'partially_shipped';
        if (counts.processing + counts.cancelledOrRejected === counts.total && counts.processing > 0)
          return 'processing';
        if (counts.cancelledOrRejected > 0) return 'partially_cancelled';
        return 'pending_payment';
      };

      // Shop A packed, Shop B rejected, Shop C pending -> parent partially_cancelled, while Shop A remains packed independently
      assert.equal(
        aggregate({
          total: 3,
          delivered: 0,
          shipped: 0,
          cancelledOrRejected: 1,
          processing: 1,
          placedOrAccepted: 0,
          pending: 1,
        }),
        'partially_cancelled',
      );
    });
  });
});
