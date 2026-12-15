import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCancelOrder } from '../CancelOrder.js';
import type { OrderRepository } from '../../ports/OrderRepository.js';
import type { OrderDTO } from '../../dto/OrderDTO.js';
import type { CancelOrderInputDTO } from '../../dto/OrderActionDTO.js';
import { ValidationError, UnauthorizedError, ConflictError } from '../../../../../shared/errors/DomainErrors.js';

describe('CancelOrder Use Case', () => {
  let capturedParams: CancelOrderInputDTO | null = null;

  const mockCancelledOrder: OrderDTO = {
    orderId: 'order-123',
    orderNumber: 'ORD-001',
    status: 'cancelled',
    paymentStatus: 'unpaid',
    currency: 'INR',
    subtotal: 1000,
    discountTotal: 0,
    shippingTotal: 50,
    taxTotal: 0,
    grandTotal: 1050,
    createdAt: new Date().toISOString(),
  };

  const createMockRepo = (overrides: Partial<OrderRepository> = {}): OrderRepository => ({
    createOrderAtomically: async () => ({} as OrderDTO),
    findById: async () => null,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async (params: CancelOrderInputDTO) => {
      capturedParams = params;
      return mockCancelledOrder;
    },
    updateSellerOrderStatusAtomically: async () => ({} as any),
    ...overrides,
  });

  it('rejects missing or empty orderId with ValidationError', async () => {
    const cancelOrder = createCancelOrder({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await cancelOrder({
          orderId: '',
          userId: 'cust-123',
          userRole: 'user',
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
    const cancelOrder = createCancelOrder({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await cancelOrder({
          orderId: 'order-123',
          userId: '',
          userRole: 'user',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof UnauthorizedError);
        return true;
      },
    );
  });

  it('delegates valid cancellation to repository engine', async () => {
    capturedParams = null;
    const cancelOrder = createCancelOrder({ orderRepository: createMockRepo() });
    const result = await cancelOrder({
      orderId: 'order-123',
      userId: 'cust-123',
      userRole: 'user',
      reason: 'Changed my mind',
    });

    assert.equal(result.status, 'cancelled');
    assert.ok(capturedParams !== null);
    const params: CancelOrderInputDTO = capturedParams!;
    assert.equal(params.orderId, 'order-123');
    assert.equal(params.userId, 'cust-123');
    assert.equal(params.reason, 'Changed my mind');
  });

  it('propagates ConflictError when order was already cancelled', async () => {
    const repo = createMockRepo({
      cancelOrderAtomically: async () => {
        throw new ConflictError('This order is already cancelled.');
      },
    });
    const cancelOrder = createCancelOrder({ orderRepository: repo });

    await assert.rejects(
      async () => {
        await cancelOrder({
          orderId: 'order-123',
          userId: 'cust-123',
          userRole: 'user',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        assert.match(err.message, /already cancelled/i);
        return true;
      },
    );
  });
});
