import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createReorderOrder } from '../ReorderOrder.js';
import type { OrderRepository, ReorderProductSnapshot } from '../../ports/OrderRepository.js';
import type { OrderDTO } from '../../dto/OrderDTO.js';
import type { CartRepository } from '../../../../cart/application/ports/CartRepository.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('ReorderOrder Use Case', () => {
  const baseOrder: OrderDTO = {
    orderId: 'order-reorder-1',
    orderNumber: 'ORD-20261128-REORDER1',
    status: 'delivered',
    paymentStatus: 'paid',
    paymentMethod: 'upi',
    currency: 'INR',
    subtotal: 550,
    discountTotal: 0,
    shippingTotal: 50,
    taxTotal: 0,
    grandTotal: 600,
    createdAt: '2026-11-28T10:00:00Z',
    sellerOrders: [
      {
        id: 'so-1',
        sellerOrderNumber: 'ORD-20261128-REORDER1-S01',
        shopId: 'shop-1',
        shopNameSnapshot: 'Rana Store',
        status: 'delivered',
        currency: 'INR',
        subtotal: 550,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        totalAmount: 600,
        createdAt: '2026-11-28T10:00:00Z',
        items: [
          {
            id: 'oi-1',
            productId: 'prod-1',
            productName: 'Tea Pati',
            selectedVariant: {},
            unitPrice: 150,
            quantity: 3,
            discountAmount: 0,
            lineTotal: 450,
            currency: 'INR',
          },
          {
            id: 'oi-2',
            productId: 'prod-oos',
            productName: 'Out of Stock Honey',
            selectedVariant: {},
            unitPrice: 100,
            quantity: 1,
            discountAmount: 0,
            lineTotal: 100,
            currency: 'INR',
          },
          {
            id: 'oi-3',
            productId: null,
            productName: 'Removed Legacy Snack',
            selectedVariant: {},
            unitPrice: 50,
            quantity: 1,
            discountAmount: 0,
            lineTotal: 50,
            currency: 'INR',
          },
        ],
      },
    ],
  };
  (baseOrder as any).userId = 'cust-123';

  const createMockOrderRepo = (
    orderToReturn: OrderDTO | null = baseOrder,
    products: ReorderProductSnapshot[] = [],
  ): OrderRepository => ({
    createOrderAtomically: async () => baseOrder,
    findById: async () => orderToReturn,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    findReorderProductsByIds: async () => products,
    cancelOrderAtomically: async () => baseOrder,
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  const createMockCartRepo = (
    existingItems: Array<{ product_id: string; quantity: number }> = [],
    addedCalls: Array<{ cartId: string; productId: string; quantity: number }> = [],
  ): CartRepository => ({
    findByUserId: async () => ({ id: 'cart-1', user_id: 'cust-123', created_at: '', updated_at: '' }),
    getCartWithItems: async () => ({
      id: 'cart-1',
      user_id: 'cust-123',
      created_at: '',
      updated_at: '',
      items: existingItems.map((it, idx) => ({
        id: `ci-${idx}`,
        cart_id: 'cart-1',
        product_id: it.product_id,
        quantity: it.quantity,
        created_at: '',
        updated_at: '',
        product: {} as any,
      })),
    }),
    create: async () => ({ id: 'cart-1', user_id: 'cust-123', created_at: '', updated_at: '' }),
    addItem: async (cartId, productId, quantity) => {
      addedCalls.push({ cartId, productId, quantity });
      return { id: 'ci-new', cart_id: cartId, product_id: productId, quantity, created_at: '', updated_at: '' };
    },
    updateItemQuantity: async () => null,
    removeItem: async () => true,
    clearItems: async () => {},
  });

  it('rejects unauthenticated requests', async () => {
    const reorderOrder = createReorderOrder({
      orderRepository: createMockOrderRepo(),
      cartRepository: createMockCartRepo(),
    });

    await assert.rejects(
      () => reorderOrder({ orderId: baseOrder.orderId, userId: '' }),
      UnauthorizedError,
    );
  });

  it('rejects missing order and unauthorized customer', async () => {
    const missingReorder = createReorderOrder({
      orderRepository: createMockOrderRepo(null),
      cartRepository: createMockCartRepo(),
    });
    await assert.rejects(
      () => missingReorder({ orderId: baseOrder.orderId, userId: 'cust-123' }),
      NotFoundError,
    );

    const foreignReorder = createReorderOrder({
      orderRepository: createMockOrderRepo(baseOrder),
      cartRepository: createMockCartRepo(),
    });
    await assert.rejects(
      () => foreignReorder({ orderId: baseOrder.orderId, userId: 'other-user' }),
      ForbiddenError,
    );
  });

  it('adds available stock up to limit and reports adjusted & skipped items cleanly', async () => {
    const addedCalls: Array<{ cartId: string; productId: string; quantity: number }> = [];
    const reorderOrder = createReorderOrder({
      orderRepository: createMockOrderRepo(baseOrder, [
        {
          id: 'prod-1',
          name: 'Tea Pati',
          availability: 'In Stock',
          quantity: 2, // Only 2 left for 3 requested
          price: 150,
          discountPrice: null,
        },
        {
          id: 'prod-oos',
          name: 'Out of Stock Honey',
          availability: 'Out of Stock',
          quantity: 0,
          price: 100,
          discountPrice: null,
        },
      ]),
      cartRepository: createMockCartRepo([], addedCalls),
    });

    const result = await reorderOrder({
      orderId: baseOrder.orderId,
      userId: 'cust-123',
      userRole: 'user',
    });

    assert.equal(addedCalls.length, 1);
    assert.deepEqual(addedCalls[0], { cartId: 'cart-1', productId: 'prod-1', quantity: 2 });
    assert.equal(result.totalAddedQuantity, 2);
    assert.equal(result.addedItems.length, 1);
    assert.equal(result.adjustedItems.length, 1);
    assert.equal(result.adjustedItems[0].addedQuantity, 2);
    assert.equal(result.skippedItems.length, 2);
    assert.deepEqual(
      result.skippedItems.map((s) => s.reason).sort(),
      ['PRODUCT_REMOVED', 'UNAVAILABLE'],
    );
  });
});
