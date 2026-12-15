import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateOrderStatus } from '../UpdateOrderStatus.js';
import type { OrderRepository } from '../../ports/OrderRepository.js';
import type { SellerOrderDTO } from '../../dto/OrderDTO.js';
import type { UpdateOrderStatusInputDTO } from '../../dto/OrderActionDTO.js';
import { ValidationError, UnauthorizedError, ForbiddenError } from '../../../../../shared/errors/DomainErrors.js';

describe('UpdateOrderStatus Use Case', () => {
  let capturedParams: UpdateOrderStatusInputDTO | null = null;

  const mockUpdatedSellerOrder: SellerOrderDTO = {
    id: 'so-123',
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
  };

  const createMockRepo = (): OrderRepository => ({
    createOrderAtomically: async () => ({} as any),
    findById: async () => null,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => ({} as any),
    updateSellerOrderStatusAtomically: async (params: UpdateOrderStatusInputDTO) => {
      capturedParams = params;
      return { ...mockUpdatedSellerOrder, status: params.newStatus };
    },
  });

  it('rejects missing sellerOrderId with ValidationError', async () => {
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await updateOrderStatus({
          sellerOrderId: '',
          newStatus: 'placed',
          userId: 'seller-1',
          userRole: 'shopkeeper',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Seller order ID is required/i);
        return true;
      },
    );
  });

  it('rejects invalid status enum with ValidationError', async () => {
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await updateOrderStatus({
          sellerOrderId: 'so-123',
          newStatus: 'invalid_status_name',
          userId: 'seller-1',
          userRole: 'shopkeeper',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /Invalid seller order status/i);
        return true;
      },
    );
  });

  it('forbids customers from modifying seller order status', async () => {
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });
    await assert.rejects(
      async () => {
        await updateOrderStatus({
          sellerOrderId: 'so-123',
          newStatus: 'placed',
          userId: 'customer-123',
          userRole: 'user',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ForbiddenError);
        assert.match(err.message, /Only sellers or admins/i);
        return true;
      },
    );
  });

  it('allows authorized seller to transition status', async () => {
    capturedParams = null;
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });
    const result = await updateOrderStatus({
      sellerOrderId: 'so-123',
      newStatus: 'shipped',
      userId: 'seller-1',
      userRole: 'shopkeeper',
      reason: 'Dispatched package with Courier',
    });

    assert.equal(result.status, 'shipped');
    assert.ok(capturedParams !== null);
    const params: UpdateOrderStatusInputDTO = capturedParams!;
    assert.equal(params.sellerOrderId, 'so-123');
    assert.equal(params.newStatus, 'shipped');
    assert.equal(params.reason, 'Dispatched package with Courier');
  });

  it('allows admin to transition status', async () => {
    capturedParams = null;
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });
    const result = await updateOrderStatus({
      sellerOrderId: 'so-123',
      newStatus: 'delivered',
      userId: 'admin-999',
      userRole: 'admin',
    });

    assert.equal(result.status, 'delivered');
    assert.ok(capturedParams !== null);
    const adminParams: UpdateOrderStatusInputDTO = capturedParams!;
    assert.equal(adminParams.userRole, 'admin');
  });

  it('allows new Phase 3 shopkeeper fulfillment statuses (accepted, packed, ready_for_pickup)', async () => {
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });

    for (const status of ['accepted', 'packed', 'ready_for_pickup']) {
      capturedParams = null;
      const result = await updateOrderStatus({
        sellerOrderId: 'so-123',
        newStatus: status,
        userId: 'seller-1',
        userRole: 'shopkeeper',
      });
      assert.equal(result.status, status);
      assert.ok(capturedParams !== null);
      const params: UpdateOrderStatusInputDTO = capturedParams!;
      assert.equal(params.newStatus, status);
    }
  });

  it('requires a non-empty rejection reason when rejecting a seller order', async () => {
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });

    await assert.rejects(
      async () => {
        await updateOrderStatus({
          sellerOrderId: 'so-123',
          newStatus: 'rejected',
          userId: 'seller-1',
          userRole: 'shopkeeper',
          reason: '   ',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        assert.match(err.message, /rejection reason is required/i);
        return true;
      },
    );
  });

  it('forwards valid rejection with trimmed reason to repository', async () => {
    capturedParams = null;
    const updateOrderStatus = createUpdateOrderStatus({ orderRepository: createMockRepo() });

    const result = await updateOrderStatus({
      sellerOrderId: 'so-123',
      newStatus: 'rejected',
      userId: 'seller-1',
      userRole: 'shopkeeper',
      reason: '  Item out of stock  ',
    });

    assert.equal(result.status, 'rejected');
    assert.ok(capturedParams !== null);
    const params: UpdateOrderStatusInputDTO = capturedParams!;
    assert.equal(params.reason, 'Item out of stock');
  });
});
