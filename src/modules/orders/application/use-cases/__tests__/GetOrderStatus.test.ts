import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetOrderStatus } from '../GetOrderStatus.js';
import type { OrderRepository } from '../../ports/OrderRepository.js';
import type { OrderDTO, OrderStatusHistoryDTO } from '../../dto/OrderDTO.js';
import { ValidationError, UnauthorizedError, NotFoundError, ForbiddenError } from '../../../../../shared/errors/DomainErrors.js';

describe('GetOrderStatus Use Case', () => {
  const mockOrder: OrderDTO = {
    orderId: 'ord-uuid-1',
    orderNumber: 'ORD-001',
    status: 'processing',
    paymentStatus: 'paid',
    currency: 'INR',
    subtotal: 1000,
    discountTotal: 0,
    shippingTotal: 50,
    taxTotal: 0,
    grandTotal: 1050,
    createdAt: new Date().toISOString(),
    sellerOrders: [
      {
        id: 'so-1',
        sellerOrderNumber: 'ORD-001-SH1',
        shopId: 'shop-1',
        sellerId: 'seller-1',
        shopNameSnapshot: 'Bakery',
        status: 'shipped',
        currency: 'INR',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        totalAmount: 550,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'so-2',
        sellerOrderNumber: 'ORD-001-SH2',
        shopId: 'shop-2',
        sellerId: 'seller-2',
        shopNameSnapshot: 'Grocery',
        status: 'pending',
        currency: 'INR',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 0,
        taxTotal: 0,
        totalAmount: 500,
        createdAt: new Date().toISOString(),
      },
    ],
  };
  (mockOrder as any).userId = 'cust-123';

  const mockHistory: OrderStatusHistoryDTO[] = [
    {
      id: 'h-1',
      orderId: 'ord-uuid-1',
      sellerOrderId: null,
      previousStatus: null,
      newStatus: 'pending_payment',
      changedBy: 'cust-123',
      reason: 'Order placed',
      createdAt: '2026-11-21T10:00:00Z',
    },
    {
      id: 'h-2',
      orderId: null,
      sellerOrderId: 'so-1',
      previousStatus: 'pending',
      newStatus: 'shipped',
      changedBy: 'seller-1',
      reason: 'Dispatched via Courier',
      createdAt: '2026-11-21T11:00:00Z',
    },
    {
      id: 'h-3',
      orderId: null,
      sellerOrderId: 'so-2',
      previousStatus: null,
      newStatus: 'pending',
      changedBy: 'cust-123',
      reason: 'Created',
      createdAt: '2026-11-21T10:00:00Z',
    },
    {
      id: 'h-4',
      orderId: 'ord-uuid-1',
      sellerOrderId: null,
      previousStatus: 'placed',
      newStatus: 'processing',
      changedBy: 'seller-1',
      reason: 'Status automatically reconciled from seller sub-order update',
      createdAt: '2026-11-21T11:05:00Z',
    },
  ];

  const createMockRepo = (orderToReturn: OrderDTO | null = mockOrder): OrderRepository => ({
    createOrderAtomically: async () => mockOrder,
    findById: async () => orderToReturn,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => mockHistory,
    cancelOrderAtomically: async () => mockOrder,
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  it('rejects missing orderId with ValidationError', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderStatus({
          orderId: '',
          requestingUser: { id: 'cust-123', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        return true;
      },
    );
  });

  it('rejects unauthenticated request with UnauthorizedError', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderStatus({
          orderId: 'ord-uuid-1',
          requestingUser: { id: '', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof UnauthorizedError);
        return true;
      },
    );
  });

  it('throws NotFoundError for non-existent order', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo(null) });
    await assert.rejects(
      async () => {
        await getOrderStatus({
          orderId: 'missing-order',
          requestingUser: { id: 'cust-123', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof NotFoundError);
        return true;
      },
    );
  });

  it('returns complete lightweight status summary for customer', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    const summary = await getOrderStatus({
      orderId: 'ord-uuid-1',
      requestingUser: { id: 'cust-123', role: 'user' },
    });

    assert.equal(summary.orderId, 'ord-uuid-1');
    assert.equal(summary.status, 'processing');
    assert.equal(summary.sellerOrderStatuses.length, 2);
    assert.equal(summary.statusHistory.length, 4);
  });

  it('scopes history to a single package when sellerOrderId is passed (excludes sibling and parent reconciliation noise)', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    const summary = await getOrderStatus({
      orderId: 'ord-uuid-1',
      sellerOrderId: 'so-2',
      requestingUser: { id: 'cust-123', role: 'user' },
    });

    assert.equal(summary.sellerOrderStatuses.length, 1);
    assert.equal(summary.sellerOrderStatuses[0].sellerOrderId, 'so-2');
    // Only h-1 (parent checkout) and h-3 (so-2 event) remain; h-2 (so-1) and h-4 (reconciliation) are excluded
    assert.equal(summary.statusHistory.length, 2);
    assert.deepEqual(
      summary.statusHistory.map((h) => h.id),
      ['h-1', 'h-3'],
    );
  });

  it('scopes history to only seller own events and excludes cross-shop reconciliation when accessed by seller', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    const summary = await getOrderStatus({
      orderId: 'ord-uuid-1',
      sellerOrderId: 'so-2',
      requestingUser: { id: 'seller-2', role: 'shopkeeper' },
    });

    assert.equal(summary.sellerOrderStatuses.length, 1);
    assert.equal(summary.sellerOrderStatuses[0].sellerOrderId, 'so-2');
    assert.deepEqual(
      summary.statusHistory.map((h) => h.id),
      ['h-1', 'h-3'],
    );
  });

  it('forbids seller from querying another sellerOrderId on the same order', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderStatus({
          orderId: 'ord-uuid-1',
          sellerOrderId: 'so-1',
          requestingUser: { id: 'seller-2', role: 'shopkeeper' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        return true;
      },
    );
  });

  it('forbids unrelated seller from accessing order status', async () => {
    const getOrderStatus = createGetOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderStatus({
          orderId: 'ord-uuid-1',
          requestingUser: { id: 'unrelated-seller', role: 'shopkeeper' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        return true;
      },
    );
  });
});
