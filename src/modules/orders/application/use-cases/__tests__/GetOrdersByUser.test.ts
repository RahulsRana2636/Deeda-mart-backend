import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetOrdersByUser } from '../GetOrdersByUser.js';
import type { OrderRepository, FindOrdersByCustomerParams } from '../../ports/OrderRepository.js';
import type { OrderDTO, PaginatedOrdersDTO } from '../../dto/OrderDTO.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

describe('GetOrdersByUser (GetMyOrders) Use Case', () => {
  let capturedParams: FindOrdersByCustomerParams | null = null;

  const mockPaginatedOrders: PaginatedOrdersDTO = {
    orders: [
      {
        orderId: 'order-1',
        orderNumber: 'ORD-001',
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        currency: 'INR',
        subtotal: 1000,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        grandTotal: 1050,
        createdAt: new Date().toISOString(),
      },
    ],
    total: 1,
    page: 1,
    limit: 10,
    totalPages: 1,
  };

  const createMockRepo = (): OrderRepository => ({
    createOrderAtomically: async () => ({} as OrderDTO),
    findById: async () => null,
    findByUserId: async () => [],
    findOrdersByCustomer: async (params: FindOrdersByCustomerParams) => {
      capturedParams = params;
      return mockPaginatedOrders;
    },
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => ({} as OrderDTO),
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  it('rejects unauthenticated request when userId is missing or empty', async () => {
    const getOrdersByUser = createGetOrdersByUser({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getOrdersByUser({ userId: '' });
      },
      (err: unknown) => {
        assert.ok(err instanceof UnauthorizedError);
        return true;
      },
    );
  });

  it('retrieves paginated orders for authenticated user with defaults', async () => {
    capturedParams = null;
    const getOrdersByUser = createGetOrdersByUser({ orderRepository: createMockRepo() });
    const result = await getOrdersByUser({ userId: 'cust-123' });

    assert.equal(result.total, 1);
    assert.equal(result.orders.length, 1);
    assert.ok(capturedParams !== null);
    const params: FindOrdersByCustomerParams = capturedParams!;
    assert.equal(params.userId, 'cust-123');
    assert.equal(params.page, 1);
    assert.equal(params.limit, 10);
    assert.equal(params.sort, 'desc');
  });

  it('sanitizes page and limit boundaries (min 1, max limit 50)', async () => {
    capturedParams = null;
    const getOrdersByUser = createGetOrdersByUser({ orderRepository: createMockRepo() });
    await getOrdersByUser({
      userId: 'cust-123',
      page: -5,
      limit: 100,
      status: 'placed',
      sort: 'asc',
    });

    assert.ok(capturedParams !== null);
    const params: FindOrdersByCustomerParams = capturedParams!;
    assert.equal(params.page, 1);
    assert.equal(params.limit, 50);
    assert.equal(params.status, 'placed');
    assert.equal(params.sort, 'asc');
  });

  it('forwards search, paymentStatus, and date-range filters with default 10-item limit', async () => {
    capturedParams = null;
    const getOrdersByUser = createGetOrdersByUser({ orderRepository: createMockRepo() });
    await getOrdersByUser({
      userId: 'cust-123',
      search: '  Tea pati  ',
      paymentStatus: 'paid',
      startDate: '2026-11-01',
      endDate: '2026-11-28',
    });

    assert.ok(capturedParams !== null);
    const params: FindOrdersByCustomerParams = capturedParams!;
    assert.equal(params.limit, 10);
    assert.equal(params.search, 'Tea pati');
    assert.equal(params.paymentStatus, 'paid');
    assert.equal(params.startDate, '2026-11-01');
    assert.equal(params.endDate, '2026-11-28');
  });
});
