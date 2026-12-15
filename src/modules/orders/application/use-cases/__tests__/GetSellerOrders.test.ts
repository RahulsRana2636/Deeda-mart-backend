import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetSellerOrders } from '../GetSellerOrders.js';
import type { OrderRepository, FindSellerOrdersParams } from '../../ports/OrderRepository.js';
import type { PaginatedSellerOrdersDTO } from '../../dto/OrderDTO.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

describe('GetSellerOrders Use Case', () => {
  let capturedParams: FindSellerOrdersParams | null = null;

  const mockSellerOrders: PaginatedSellerOrdersDTO = {
    sellerOrders: [
      {
        id: 'so-1',
        sellerOrderNumber: 'ORD-001-SH1',
        shopId: 'shop-1',
        sellerId: 'seller-1',
        shopNameSnapshot: 'Bakery',
        status: 'pending',
        currency: 'INR',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        totalAmount: 550,
        createdAt: new Date().toISOString(),
      },
    ],
    total: 1,
    page: 1,
    limit: 10,
    totalPages: 1,
  };

  const createMockRepo = (): OrderRepository => ({
    createOrderAtomically: async () => ({} as any),
    findById: async () => null,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async (params: FindSellerOrdersParams) => {
      capturedParams = params;
      return mockSellerOrders;
    },
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => ({} as any),
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  it('rejects unauthenticated request with UnauthorizedError', async () => {
    const getSellerOrders = createGetSellerOrders({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await getSellerOrders({ sellerId: '' });
      },
      (err: unknown) => {
        assert.ok(err instanceof UnauthorizedError);
        return true;
      },
    );
  });

  it('retrieves seller orders scoped strictly to sellerId with pagination', async () => {
    capturedParams = null;
    const getSellerOrders = createGetSellerOrders({ orderRepository: createMockRepo() });
    const result = await getSellerOrders({
      sellerId: 'seller-1',
      page: 2,
      limit: 15,
      status: 'pending',
      shopId: 'shop-1',
    });

    assert.equal(result.total, 1);
    assert.ok(capturedParams !== null);
    const params: FindSellerOrdersParams = capturedParams!;
    assert.equal(params.sellerId, 'seller-1');
    assert.equal(params.page, 2);
    assert.equal(params.limit, 15);
    assert.equal(params.status, 'pending');
    assert.equal(params.shopId, 'shop-1');
  });

  it('forwards search, startDate, and endDate filters to repository', async () => {
    capturedParams = null;
    const getSellerOrders = createGetSellerOrders({ orderRepository: createMockRepo() });
    await getSellerOrders({
      sellerId: 'seller-1',
      status: 'pending,placed',
      search: ' ORD-2026 ',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });

    assert.ok(capturedParams !== null);
    const params: FindSellerOrdersParams = capturedParams!;
    assert.equal(params.status, 'pending,placed');
    assert.equal(params.search, 'ORD-2026');
    assert.equal(params.startDate, '2026-11-01');
    assert.equal(params.endDate, '2026-11-30');
  });
});
