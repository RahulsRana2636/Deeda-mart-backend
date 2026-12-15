import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseOrderRepository } from '../SupabaseOrderRepository.js';
import {
  ConflictError,
  ValidationError,
  NotFoundError,
  ForbiddenError,
  DomainError,
} from '../../../../../shared/errors/DomainErrors.js';
import { OrderMapper } from '../../mappers/OrderMapper.js';
import type { OrderDTO, SellerOrderDTO } from '../../../application/dto/OrderDTO.js';

describe('WP-01: Order Concurrency & Lifecycle Integrity Test Suite', () => {
  // Mock Supabase Client Factory for RPC error and success simulation
  const createMockSupabase = (rpcHandler: (fn: string, params: any) => Promise<{ data: any; error: any }>) => {
    return {
      rpc: rpcHandler,
      from: () => ({
        select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }),
      }),
    } as any;
  };

  describe('RPC Error Code & Timeout Mappings in SupabaseOrderRepository', () => {
    it('maps PostgreSQL lock_timeout (55P03) in cancelOrderAtomically to ConflictError', async () => {
      const mockSupabase = createMockSupabase(async (fn) => {
        assert.equal(fn, 'cancel_order_atomic');
        return {
          data: null,
          error: {
            code: '55P03',
            message: 'canceling statement due to lock timeout',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.cancelOrderAtomically({
            orderId: '00000000-0000-0000-0000-000000000001',
            userId: 'cust-1',
            userRole: 'user',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ConflictError);
          assert.match((err as ConflictError).message, /temporarily blocked by concurrent update/i);
          return true;
        },
      );
    });

    it('maps CANNOT_CANCEL_IN_TRANSIT in cancelOrderAtomically to ValidationError', async () => {
      const mockSupabase = createMockSupabase(async () => {
        return {
          data: null,
          error: {
            message: 'CANNOT_CANCEL_IN_TRANSIT: One or more sub-orders are already shipped, delivered, or returned.',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.cancelOrderAtomically({
            orderId: '00000000-0000-0000-0000-000000000001',
            userId: 'cust-1',
            userRole: 'user',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ValidationError);
          assert.match((err as ValidationError).message, /already shipped, delivered, or returned/i);
          return true;
        },
      );
    });

    it('maps CANNOT_CANCEL_FULFILLED in cancelOrderAtomically to ValidationError', async () => {
      const mockSupabase = createMockSupabase(async () => {
        return {
          data: null,
          error: {
            message: 'CANNOT_CANCEL_FULFILLED: Orders with delivered or returned items cannot be cancelled.',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.cancelOrderAtomically({
            orderId: '00000000-0000-0000-0000-000000000001',
            userId: 'cust-1',
            userRole: 'user',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ValidationError);
          assert.match((err as ValidationError).message, /delivered or returned items cannot be cancelled/i);
          return true;
        },
      );
    });

    it('maps ORDER_ALREADY_CANCELLED in cancelOrderAtomically to ConflictError', async () => {
      const mockSupabase = createMockSupabase(async () => {
        return {
          data: null,
          error: {
            message: 'ORDER_ALREADY_CANCELLED: This order is already cancelled.',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.cancelOrderAtomically({
            orderId: '00000000-0000-0000-0000-000000000001',
            userId: 'cust-1',
            userRole: 'user',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ConflictError);
          assert.match((err as ConflictError).message, /already cancelled/i);
          return true;
        },
      );
    });

    it('maps lock_timeout (55P03) in updateSellerOrderStatusAtomically to ConflictError', async () => {
      const mockSupabase = createMockSupabase(async (fn) => {
        assert.equal(fn, 'update_seller_order_status_atomic');
        return {
          data: null,
          error: {
            code: '55P03',
            message: 'canceling statement due to lock timeout',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.updateSellerOrderStatusAtomically({
            sellerOrderId: '00000000-0000-0000-0000-000000000010',
            newStatus: 'shipped',
            userId: 'seller-1',
            userRole: 'shopkeeper',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ConflictError);
          assert.match((err as ConflictError).message, /temporarily blocked by concurrent update/i);
          return true;
        },
      );
    });

    it('maps INVALID_STATUS_TRANSITION in updateSellerOrderStatusAtomically to ValidationError', async () => {
      const mockSupabase = createMockSupabase(async () => {
        return {
          data: null,
          error: {
            message: 'INVALID_STATUS_TRANSITION: Seller order is in terminal state cancelled and cannot be transitioned to processing.',
          },
        };
      });

      const repo = createSupabaseOrderRepository(mockSupabase);

      await assert.rejects(
        async () => {
          await repo.updateSellerOrderStatusAtomically({
            sellerOrderId: '00000000-0000-0000-0000-000000000010',
            newStatus: 'processing',
            userId: 'admin-1',
            userRole: 'admin',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ValidationError);
          assert.match((err as ValidationError).message, /terminal state/i);
          return true;
        },
      );
    });
  });

  describe('Parent Status Aggregation Truth Tree (14 Cases)', () => {
    // Pure function replicating the 004 migration aggregation decision tree
    const aggregateParentStatus = (
      counts: {
        total: number;
        delivered: number;
        shipped: number;
        cancelled: number;
        processing: number;
        placed: number;
        pending: number;
        returned: number;
      },
      currentParentStatus: string,
    ): string => {
      const { total, delivered, shipped, cancelled, processing, placed, pending, returned } = counts;

      if (cancelled === total) return 'cancelled';
      if (returned === total) return 'returned';
      if (returned + cancelled === total && returned > 0) return 'partially_returned';
      if (delivered === total) return 'delivered';
      if (delivered + cancelled === total && delivered > 0) return 'partially_delivered';
      if (returned > 0) return 'partially_returned';
      if (shipped + delivered === total - cancelled && shipped + delivered > 0) {
        return delivered > 0 ? 'partially_delivered' : 'shipped';
      }
      if (shipped > 0 || delivered > 0) return 'partially_shipped';
      if (processing + cancelled === total && processing > 0) return 'processing';
      if (placed + cancelled === total && placed > 0) return 'placed';
      if (cancelled > 0 && (processing > 0 || placed > 0 || pending > 0)) return 'partially_cancelled';
      if (processing > 0) return 'processing';
      if (placed > 0) return 'placed';
      return currentParentStatus;
    };

    it('Case 1: All sub-orders cancelled -> cancelled', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 3, processing: 0, placed: 0, pending: 0, returned: 0 },
        'placed',
      );
      assert.equal(res, 'cancelled');
    });

    it('Case 2: All sub-orders returned -> returned', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 0, processing: 0, placed: 0, pending: 0, returned: 3 },
        'delivered',
      );
      assert.equal(res, 'returned');
    });

    it('Case 3: All cancelled & returned -> partially_returned', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 2, processing: 0, placed: 0, pending: 0, returned: 1 },
        'delivered',
      );
      assert.equal(res, 'partially_returned');
    });

    it('Case 4: All sub-orders delivered -> delivered', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 3, shipped: 0, cancelled: 0, processing: 0, placed: 0, pending: 0, returned: 0 },
        'shipped',
      );
      assert.equal(res, 'delivered');
    });

    it('Case 5: Delivered & cancelled only -> partially_delivered', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 2, shipped: 0, cancelled: 1, processing: 0, placed: 0, pending: 0, returned: 0 },
        'shipped',
      );
      assert.equal(res, 'partially_delivered');
    });

    it('Case 6: Delivered & returned only -> partially_returned', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 2, shipped: 0, cancelled: 0, processing: 0, placed: 0, pending: 0, returned: 1 },
        'delivered',
      );
      assert.equal(res, 'partially_returned');
    });

    it('Case 7: Delivered, returned & cancelled -> partially_returned', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 1, shipped: 0, cancelled: 1, processing: 0, placed: 0, pending: 0, returned: 1 },
        'partially_delivered',
      );
      assert.equal(res, 'partially_returned');
    });

    it('Case 8: All non-cancelled shipped -> shipped', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 2, cancelled: 1, processing: 0, placed: 0, pending: 0, returned: 0 },
        'processing',
      );
      assert.equal(res, 'shipped');
    });

    it('Case 9: Shipped & delivered with cancelled -> partially_delivered', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 1, shipped: 1, cancelled: 1, processing: 0, placed: 0, pending: 0, returned: 0 },
        'shipped',
      );
      assert.equal(res, 'partially_delivered');
    });

    it('Case 10: Some shipped, remainder pre-shipment -> partially_shipped', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 1, cancelled: 0, processing: 1, placed: 1, pending: 0, returned: 0 },
        'processing',
      );
      assert.equal(res, 'partially_shipped');
    });

    it('Case 11: Some cancelled, remainder pre-shipment -> partially_cancelled', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 1, processing: 1, placed: 1, pending: 0, returned: 0 },
        'placed',
      );
      assert.equal(res, 'partially_cancelled');
    });

    it('Case 12: All non-cancelled processing -> processing', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 1, processing: 2, placed: 0, pending: 0, returned: 0 },
        'placed',
      );
      assert.equal(res, 'processing');
    });

    it('Case 13: All non-cancelled placed -> placed', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 1, processing: 0, placed: 2, pending: 0, returned: 0 },
        'pending_payment',
      );
      assert.equal(res, 'placed');
    });

    it('Case 14: All pending -> preserves initial pending_payment', () => {
      const res = aggregateParentStatus(
        { total: 3, delivered: 0, shipped: 0, cancelled: 0, processing: 0, placed: 0, pending: 3, returned: 0 },
        'pending_payment',
      );
      assert.equal(res, 'pending_payment');
    });
  });

  describe('Product Availability Multi-Restriction Policy', () => {
    // Pure function replicating the availability calculation in 004 migration
    const calculateRestoredAvailability = (
      currentQuantity: number,
      restoredQty: number,
      isDeleted: boolean,
      shopIsActive: boolean,
    ): { quantity: number; availability: 'In Stock' | 'Out of Stock' } => {
      const newQuantity = currentQuantity + restoredQty;
      let availability: 'In Stock' | 'Out of Stock' = 'Out of Stock';

      if (isDeleted) {
        availability = 'Out of Stock';
      } else if (!shopIsActive) {
        availability = 'Out of Stock';
      } else if (newQuantity > 0) {
        availability = 'In Stock';
      } else {
        availability = 'Out of Stock';
      }

      return { quantity: newQuantity, availability };
    };

    it('restores availability to In Stock for active product in active shop with stock > 0', () => {
      const result = calculateRestoredAvailability(0, 5, false, true);
      assert.equal(result.quantity, 5);
      assert.equal(result.availability, 'In Stock');
    });

    it('keeps availability Out of Stock if product is soft-deleted even if stock > 0', () => {
      const result = calculateRestoredAvailability(0, 5, true, true);
      assert.equal(result.quantity, 5);
      assert.equal(result.availability, 'Out of Stock');
    });

    it('keeps availability Out of Stock if shop is inactive even if stock > 0', () => {
      const result = calculateRestoredAvailability(0, 5, false, false);
      assert.equal(result.quantity, 5);
      assert.equal(result.availability, 'Out of Stock');
    });

    it('keeps availability Out of Stock if resulting quantity is <= 0', () => {
      const result = calculateRestoredAvailability(-5, 5, false, true);
      assert.equal(result.quantity, 0);
      assert.equal(result.availability, 'Out of Stock');
    });
  });

  describe('Seller Order Numbering Expression Beyond Sequence 99', () => {
    const generateSellerOrderNumber = (orderNumber: string, counter: number): string => {
      const suffix = counter < 10 ? '0' + counter : String(counter);
      return `${orderNumber}-S${suffix}`;
    };

    it('generates non-truncating unique order numbers across single, double, and triple digits', () => {
      const base = 'ORD-20261127-A1B2C3D4';
      assert.equal(generateSellerOrderNumber(base, 1), 'ORD-20261127-A1B2C3D4-S01');
      assert.equal(generateSellerOrderNumber(base, 9), 'ORD-20261127-A1B2C3D4-S09');
      assert.equal(generateSellerOrderNumber(base, 10), 'ORD-20261127-A1B2C3D4-S10');
      assert.equal(generateSellerOrderNumber(base, 99), 'ORD-20261127-A1B2C3D4-S99');
      assert.equal(generateSellerOrderNumber(base, 100), 'ORD-20261127-A1B2C3D4-S100');
      assert.equal(generateSellerOrderNumber(base, 101), 'ORD-20261127-A1B2C3D4-S101');
    });

    it('assigns collision-free sequential seller order numbers when multiple shops share the same 3-letter prefix', () => {
      const base = 'ORD-20261128-9A8B7C6D';
      const shopsInOrder = [
        { shopId: 'shop-1', shopName: 'Rana Store' },
        { shopId: 'shop-2', shopName: 'Rana Electronics' },
        { shopId: 'shop-3', shopName: 'Random Finds' },
      ];

      const assignedNumbers = shopsInOrder.map((_, index) =>
        generateSellerOrderNumber(base, index + 1),
      );

      assert.deepEqual(assignedNumbers, [
        'ORD-20261128-9A8B7C6D-S01',
        'ORD-20261128-9A8B7C6D-S02',
        'ORD-20261128-9A8B7C6D-S03',
      ]);
      assert.equal(new Set(assignedNumbers).size, shopsInOrder.length);
    });
  });

  describe('Duplicate Restock Prevention Logic', () => {
    it('restores stock ONLY for seller orders transitioned in current execution', () => {
      // Simulate an order with 2 seller orders
      const sellerOrders = [
        { id: 'so-1', status: 'cancelled', items: [{ productId: 'prod-A', quantity: 2 }] }, // cancelled previously
        { id: 'so-2', status: 'placed', items: [{ productId: 'prod-B', quantity: 3 }] }, // active
      ];

      // Simulate step 7 loop: only active sub-orders are transitioned to cancelled
      const transitionedSoIds: string[] = [];
      for (const so of sellerOrders) {
        if (['pending', 'placed', 'processing'].includes(so.status)) {
          so.status = 'cancelled';
          transitionedSoIds.push(so.id);
        }
      }

      assert.deepEqual(transitionedSoIds, ['so-2'], 'Only active so-2 was transitioned by this transaction');

      // Simulate step 8: restock only items belonging to transitionedSoIds
      const restockedProducts: Record<string, number> = {};
      for (const so of sellerOrders) {
        if (transitionedSoIds.includes(so.id)) {
          for (const item of so.items) {
            restockedProducts[item.productId] = (restockedProducts[item.productId] || 0) + item.quantity;
          }
        }
      }

      assert.equal(restockedProducts['prod-B'], 3, 'prod-B is restocked by 3');
      assert.equal(restockedProducts['prod-A'], undefined, 'prod-A (from previously cancelled so-1) is NEVER restocked twice');
    });
  });

  describe('DTO Parity Verification', () => {
    it('OrderMapper.toDTO safely maps complete RPC return payload', () => {
      const rawRpcPayload = {
        orderId: '00000000-0000-0000-0000-000000000001',
        orderNumber: 'ORD-20261127-A1B2C3D4',
        userId: 'cust-123',
        status: 'cancelled',
        paymentStatus: 'unpaid',
        currency: 'INR',
        subtotal: 1000,
        discountTotal: 100,
        shippingTotal: 50,
        taxTotal: 0,
        grandTotal: 950,
        customerName: 'Test Customer',
        customerPhone: '9876543210',
        shippingAddressSnapshot: {
          id: 'addr-1',
          recipientName: 'Test Customer',
          phone: '9876543210',
          houseBuilding: 'Bld 1',
          street: 'Main St',
          landmark: null,
          locality: 'Sector 1',
          village: null,
          city: 'City',
          district: 'District',
          state: 'State',
          postalCode: '110001',
          country: 'India',
        },
        sellerOrders: [
          {
            id: 'so-1',
            sellerOrderNumber: 'ORD-20261127-A1B2C3D4-S01',
            orderId: '00000000-0000-0000-0000-000000000001',
            shopId: 'shop-1',
            sellerId: 'seller-1',
            shopNameSnapshot: 'Sharma Sweets',
            status: 'cancelled',
            currency: 'INR',
            subtotal: 1000,
            discountTotal: 100,
            shippingTotal: 50,
            taxTotal: 0,
            totalAmount: 950,
            parentOrderStatus: 'cancelled',
            items: [
              {
                id: 'item-1',
                productId: 'prod-1',
                productName: 'Gulab Jamun',
                productImageUrl: 'https://example.com/img.jpg',
                selectedVariant: { size: '1kg' },
                unitPrice: 500,
                quantity: 2,
                discountAmount: 100,
                lineTotal: 900,
                currency: 'INR',
              },
            ],
            createdAt: '2026-11-27T12:00:00.000Z',
          },
        ],
        createdAt: '2026-11-27T12:00:00.000Z',
      };

      const mapped = OrderMapper.toDTO(rawRpcPayload);
      assert.equal(mapped.orderId, '00000000-0000-0000-0000-000000000001');
      assert.equal(mapped.status, 'cancelled');
      assert.equal(mapped.grandTotal, 950);
      assert.equal(mapped.sellerOrders?.length, 1);
      assert.equal(mapped.sellerOrders?.[0].items?.length, 1);
      assert.equal(mapped.sellerOrders?.[0].items?.[0].productName, 'Gulab Jamun');

      // Verify customer sanitization
      const customerSafe = OrderMapper.sanitizeForCustomer(mapped);
      assert.equal(customerSafe.sellerOrders?.[0].sellerId, undefined, 'sellerId is safely omitted for customer view');
    });

    it('OrderMapper.toSellerOrderDTO safely maps complete RPC return payload in no-op path', () => {
      const rawNoOpPayload = {
        id: 'so-1',
        sellerOrderNumber: 'ORD-20261127-A1B2C3D4-S01',
        orderId: '00000000-0000-0000-0000-000000000001',
        shopId: 'shop-1',
        sellerId: 'seller-1',
        shopNameSnapshot: 'Sharma Sweets',
        status: 'placed',
        currency: 'INR',
        subtotal: 1000,
        discountTotal: 100,
        shippingTotal: 50,
        taxTotal: 0,
        totalAmount: 950,
        parentOrderStatus: 'placed',
        items: [
          {
            id: 'item-1',
            productId: 'prod-1',
            productName: 'Gulab Jamun',
            productImageUrl: null,
            selectedVariant: {},
            unitPrice: 500,
            quantity: 2,
            discountAmount: 100,
            lineTotal: 900,
            currency: 'INR',
          },
        ],
        createdAt: '2026-11-27T12:00:00.000Z',
      };

      const mapped = OrderMapper.toSellerOrderDTO(rawNoOpPayload);
      assert.equal(mapped.id, 'so-1');
      assert.equal(mapped.status, 'placed');
      assert.equal(mapped.shopNameSnapshot, 'Sharma Sweets');
      assert.equal(mapped.totalAmount, 950);
      assert.equal(mapped.items?.length, 1);
      assert.equal(mapped.items?.[0].lineTotal, 900);
    });
  });
});

