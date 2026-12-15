import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createCreateOrder } from '../CreateOrder.js';
import type { OrderRepository, CreateOrderAtomicParams } from '../../ports/OrderRepository.js';
import type { OrderDTO } from '../../dto/OrderDTO.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('CreateOrder Use Case', () => {
  const mockOrderResponse: OrderDTO = {
    orderId: '550e8400-e29b-41d4-a716-446655440000',
    orderNumber: 'ORD-20261121-ABCD1234',
    status: 'pending_payment',
    paymentStatus: 'unpaid',
    currency: 'INR',
    subtotal: 100000,
    discountTotal: 10000,
    shippingTotal: 5000,
    taxTotal: 0,
    grandTotal: 95000,
    customerName: 'John Doe',
    customerPhone: '9876543210',
    shippingAddressSnapshot: {
      id: 'addr-123',
      recipientName: 'John Doe',
      phone: '9876543210',
      houseBuilding: 'SCO 30-A',
      street: 'Market St',
      landmark: null,
      locality: null,
      village: null,
      city: 'Chandigarh',
      district: null,
      state: 'Punjab',
      postalCode: '160018',
      country: 'India',
    },
    sellerOrders: [
      {
        id: 'seller-ord-1',
        sellerOrderNumber: 'ORD-20261121-ABCD1234-RAN',
        shopId: 'shop-1',
        sellerId: 'seller-1',
        shopNameSnapshot: 'Rana Store',
        status: 'pending',
        currency: 'INR',
        subtotal: 100000,
        discountTotal: 10000,
        shippingTotal: 5000,
        taxTotal: 0,
        totalAmount: 95000,
        items: [
          {
            id: 'item-1',
            productId: 'prod-1',
            productName: 'Noise Watch',
            productImageUrl: 'https://example.com/watch.jpg',
            selectedVariant: { color: 'Black' },
            unitPrice: 100000,
            quantity: 1,
            discountAmount: 10000,
            lineTotal: 90000,
            currency: 'INR',
          },
        ],
        createdAt: new Date().toISOString(),
      },
    ],
    createdAt: new Date().toISOString(),
    isIdempotentReplay: false,
  };

  const createMockRepository = (overrides: Partial<OrderRepository> = {}): OrderRepository => ({
    createOrderAtomically: async (_params: CreateOrderAtomicParams): Promise<OrderDTO> => {
      return mockOrderResponse;
    },
    findById: async (_id: string): Promise<OrderDTO | null> => null,
    findByUserId: async (_userId: string): Promise<OrderDTO[]> => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => mockOrderResponse,
    updateSellerOrderStatusAtomically: async () => ({} as any),
    ...overrides,
  });

  it('rejects unauthenticated request when userId is missing or empty', async () => {
    const repository = createMockRepository();
    const createOrder = createCreateOrder({ orderRepository: repository });

    await assert.rejects(
      async () => {
        await createOrder({
          userId: '',
          shippingAddressId: 'addr-123',
          idempotencyKey: 'test-idemp-key-123',
        });
      },
      (err: unknown) => {
        assert(err instanceof UnauthorizedError);
        assert.equal(err.statusCode, 401);
        return true;
      },
    );
  });

  it('rejects missing or empty shippingAddressId with ValidationError', async () => {
    const repository = createMockRepository();
    const createOrder = createCreateOrder({ orderRepository: repository });

    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: '   ',
          idempotencyKey: 'test-idemp-key-123',
        });
      },
      (err: unknown) => {
        assert(err instanceof ValidationError);
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /shipping address id is required/i);
        return true;
      },
    );
  });

  it('rejects missing or empty idempotencyKey with ValidationError', async () => {
    const repository = createMockRepository();
    const createOrder = createCreateOrder({ orderRepository: repository });

    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: 'addr-123',
          idempotencyKey: '',
        });
      },
      (err: unknown) => {
        assert(err instanceof ValidationError);
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /idempotency-key/i);
        return true;
      },
    );
  });

  it('rejects idempotencyKey shorter than 8 characters', async () => {
    const repository = createMockRepository();
    const createOrder = createCreateOrder({ orderRepository: repository });

    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: 'addr-123',
          idempotencyKey: 'short',
        });
      },
      (err: unknown) => {
        assert(err instanceof ValidationError);
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /at least 8 characters/i);
        return true;
      },
    );
  });

  it('delegates to repository with deterministically computed SHA-256 idempotency hash', async () => {
    let capturedParams: CreateOrderAtomicParams | null = null;
    const repository = createMockRepository({
      createOrderAtomically: async (params) => {
        capturedParams = params;
        return mockOrderResponse;
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    const result = await createOrder({
      userId: 'user-456',
      shippingAddressId: 'addr-789',
      idempotencyKey: 'unique-checkout-token-999',
      notes: 'Please leave at reception',
    });

    assert.equal(result.orderId, mockOrderResponse.orderId);
    assert.equal(result.orderNumber, mockOrderResponse.orderNumber);
    if (!capturedParams) {
      assert.fail('capturedParams should not be null');
    }
    const params: CreateOrderAtomicParams = capturedParams;
    assert.equal(params.userId, 'user-456');
    assert.equal(params.shippingAddressId, 'addr-789');
    assert.equal(params.idempotencyKey, 'unique-checkout-token-999');
    assert.equal(params.notes, 'Please leave at reception');

    // Verify hash calculation matches SHA-256 of normalized input (including default 'cod' paymentMethod)
    const expectedHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          userId: 'user-456',
          shippingAddressId: 'addr-789',
          paymentMethod: 'cod',
        }),
      )
      .digest('hex');
    assert.equal(params.idempotencyHash, expectedHash);
    assert.equal(params.paymentMethod, 'cod');
  });

  it('forwards explicit online paymentMethod (e.g. card) into repository and idempotency hash', async () => {
    let capturedParams: CreateOrderAtomicParams | null = null;
    const repository = createMockRepository({
      createOrderAtomically: async (params) => {
        capturedParams = params;
        return { ...mockOrderResponse, paymentMethod: params.paymentMethod };
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    const result = await createOrder({
      userId: 'user-456',
      shippingAddressId: 'addr-789',
      idempotencyKey: 'card-checkout-token-999',
      paymentMethod: 'card',
    });

    assert.equal(result.paymentMethod, 'card');
    if (!capturedParams) {
      assert.fail('capturedParams should not be null');
    }
    const params: CreateOrderAtomicParams = capturedParams;
    assert.equal(params.paymentMethod, 'card');
    const expectedHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          userId: 'user-456',
          shippingAddressId: 'addr-789',
          paymentMethod: 'card',
        }),
      )
      .digest('hex');
    assert.equal(params.idempotencyHash, expectedHash);
  });

  it('rejects unsupported paymentMethod with ValidationError', async () => {
    const repository = createMockRepository();
    const createOrder = createCreateOrder({ orderRepository: repository });

    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-456',
          shippingAddressId: 'addr-789',
          idempotencyKey: 'invalid-method-token-999',
          paymentMethod: 'crypto',
        });
      },
      ValidationError,
    );
  });

  it('returns order with isIdempotentReplay flag when key is repeated', async () => {
    const replayResponse: OrderDTO = {
      ...mockOrderResponse,
      isIdempotentReplay: true,
    };
    const repository = createMockRepository({
      createOrderAtomically: async () => replayResponse,
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    const result = await createOrder({
      userId: 'user-1',
      shippingAddressId: 'addr-123',
      idempotencyKey: 'replayed-key-12345',
    });

    assert.equal(result.isIdempotentReplay, true);
  });

  it('correctly propagates ConflictError on IDEMPOTENCY_CONFLICT', async () => {
    const repository = createMockRepository({
      createOrderAtomically: async () => {
        throw new ConflictError('Idempotency key was previously used with different order parameters');
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: 'addr-123',
          idempotencyKey: 'reused-key-different-payload',
        });
      },
      (err: unknown) => {
        assert(err instanceof ConflictError);
        assert.equal(err.statusCode, 400); // ConflictError maps to 400 domain conflict
        assert.match(err.message, /different order parameters/i);
        return true;
      },
    );
  });

  it('correctly propagates ValidationError on INSUFFICIENT_STOCK', async () => {
    const repository = createMockRepository({
      createOrderAtomically: async () => {
        throw new ValidationError('Product Noise Watch has insufficient stock');
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: 'addr-123',
          idempotencyKey: 'valid-idempotency-key-1',
        });
      },
      (err: unknown) => {
        assert(err instanceof ValidationError);
        assert.match(err.message, /insufficient stock/i);
        return true;
      },
    );
  });

  it('correctly propagates NotFoundError on INVALID_ADDRESS or CART_EMPTY', async () => {
    const repository = createMockRepository({
      createOrderAtomically: async () => {
        throw new NotFoundError('Shipping address does not exist');
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    await assert.rejects(
      async () => {
        await createOrder({
          userId: 'user-1',
          shippingAddressId: 'nonexistent-addr',
          idempotencyKey: 'valid-idempotency-key-2',
        });
      },
      (err: unknown) => {
        assert(err instanceof NotFoundError);
        assert.equal(err.statusCode, 404);
        return true;
      },
    );
  });

  it('normalizes couponCode, includes it in idempotencyHash, and forwards it to createOrderAtomically', async () => {
    let capturedParams: CreateOrderAtomicParams | null = null;
    const repository = createMockRepository({
      createOrderAtomically: async (params) => {
        capturedParams = params;
        return mockOrderResponse;
      },
    });

    const createOrder = createCreateOrder({ orderRepository: repository });
    await createOrder({
      userId: 'user-1',
      shippingAddressId: 'addr-123',
      idempotencyKey: 'coupon-idemp-key-1',
      paymentMethod: 'cod',
      couponCode: '  save20 ',
    });

    assert.ok(capturedParams);
    assert.equal((capturedParams as CreateOrderAtomicParams).couponCode, 'SAVE20');
    const expectedHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          userId: 'user-1',
          shippingAddressId: 'addr-123',
          paymentMethod: 'cod',
          couponCode: 'SAVE20',
        }),
      )
      .digest('hex');
    assert.equal((capturedParams as CreateOrderAtomicParams).idempotencyHash, expectedHash);
  });
});
