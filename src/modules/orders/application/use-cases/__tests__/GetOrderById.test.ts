import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetOrderById } from '../GetOrderById.js';
import type { OrderRepository } from '../../ports/OrderRepository.js';
import type { OrderDTO } from '../../dto/OrderDTO.js';
import { ValidationError, UnauthorizedError, NotFoundError, ForbiddenError } from '../../../../../shared/errors/DomainErrors.js';

describe('GetOrderById Use Case', () => {
  const mockOrder: OrderDTO = {
    orderId: 'c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f',
    orderNumber: 'ORD-20261121-0001',
    status: 'pending_payment',
    paymentStatus: 'unpaid',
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
        sellerId: 'seller-user-1',
        shopNameSnapshot: 'Bakery Shop',
        status: 'pending',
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
        sellerId: 'seller-user-2',
        shopNameSnapshot: 'Grocery Shop',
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

  // Add userId to order for customer check
  (mockOrder as any).userId = 'customer-123';

  const createMockRepo = (orderToReturn: OrderDTO | null = mockOrder): OrderRepository => ({
    createOrderAtomically: async () => mockOrder,
    findById: async (id: string) => (id === mockOrder.orderId ? orderToReturn : null),
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => mockOrder,
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  it('rejects missing or empty orderId with ValidationError', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderById({
          orderId: '',
          requestingUser: { id: 'customer-123', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Order ID is required/i);
        return true;
      },
    );
  });

  it('rejects unauthenticated request with UnauthorizedError', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderById({
          orderId: mockOrder.orderId,
          requestingUser: { id: '', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof UnauthorizedError);
        return true;
      },
    );
  });

  it('throws NotFoundError when order does not exist', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo(null) });
    await assert.rejects(
      async () => {
        await getOrderById({
          orderId: 'non-existent-order',
          requestingUser: { id: 'customer-123', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof NotFoundError);
        return true;
      },
    );
  });

  it('allows customer to access their own order and sanitizes sellerId', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    const order = await getOrderById({
      orderId: mockOrder.orderId,
      requestingUser: { id: 'customer-123', role: 'user' },
    });
    assert.equal(order.orderId, mockOrder.orderId);
    assert.ok(order.sellerOrders && order.sellerOrders.length > 0);
    assert.equal(order.sellerOrders[0].sellerId, undefined);
    assert.equal(order.sellerOrders[1].sellerId, undefined);
  });

  it('forbids customer from accessing another customer order', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderById({
          orderId: mockOrder.orderId,
          requestingUser: { id: 'different-customer-456', role: 'user' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        assert.match(err.message, /only view your own orders/i);
        return true;
      },
    );
  });

  it('allows admin to view any order', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    const order = await getOrderById({
      orderId: mockOrder.orderId,
      requestingUser: { id: 'admin-999', role: 'admin' },
    });
    assert.equal(order.orderId, mockOrder.orderId);
    assert.equal(order.sellerOrders?.length, 2);
  });

  it('allows seller to view order but filters out other sellers sub-orders', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    const order = await getOrderById({
      orderId: mockOrder.orderId,
      requestingUser: { id: 'seller-user-1', role: 'shopkeeper' },
    });
    assert.equal(order.orderId, mockOrder.orderId);
    assert.equal(order.sellerOrders?.length, 1);
    assert.equal(order.sellerOrders![0].sellerId, 'seller-user-1');
  });

  it('forbids seller from viewing order if none of their shops are in it', async () => {
    const getOrderById = createGetOrderById({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrderById({
          orderId: mockOrder.orderId,
          requestingUser: { id: 'unrelated-seller-777', role: 'shopkeeper' },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        assert.match(err.message, /do not have seller orders/i);
        return true;
      },
    );
  });
});
