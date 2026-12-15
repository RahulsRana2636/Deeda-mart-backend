import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeStockHealth,
  validateAdjustmentInput,
  validateBulkAdjustmentInput,
} from '../domain/entities/InventoryMovement.js';
import { createAdjustProductStock } from '../application/use-cases/AdjustProductStock.js';
import { createBulkUpdateStock } from '../application/use-cases/BulkUpdateStock.js';
import { createRunInventoryReconciliation } from '../application/use-cases/RunInventoryReconciliation.js';
import { createReservationExpiryWorker } from '../application/services/ReservationExpiryWorker.js';
import { createInventoryAlertService } from '../application/services/InventoryAlertService.js';
import { createAddToCart } from '../../cart/application/use-cases/AddToCart.js';
import { createUpdateCartItemQuantity } from '../../cart/application/use-cases/UpdateCartItem.js';
import { createProcessOrderRefund } from '../../payments/application/use-cases/ProcessOrderRefund.js';
import {
  ForbiddenError,
  ValidationError,
  UnauthorizedError,
} from '../../../shared/errors/DomainErrors.js';
import type { InventoryRepository } from '../application/ports/InventoryRepository.js';

const createMockInventoryRepo = (overrides: Partial<InventoryRepository> = {}): InventoryRepository => ({
  getOverview: async () => ({
    kpis: {
      totalSkus: 0,
      totalOnHandUnits: 0,
      totalReservedUnits: 0,
      totalAvailableUnits: 0,
      lowStockCount: 0,
      outOfStockCount: 0,
      activeReservationsCount: 0,
    },
    items: [],
    pagination: { total: 0, page: 1, limit: 20, totalPages: 1 },
  }),
  getMovements: async () => ({ items: [], pagination: { total: 0, page: 1, limit: 25, totalPages: 1 } }),
  getReservations: async () => ({ items: [], pagination: { total: 0, page: 1, limit: 25, totalPages: 1 } }),
  adjustStockAtomically: async (input) => ({
    isIdempotentReplay: false,
    movementId: 'mov-1',
    productId: input.productId,
    productName: 'Sample Product',
    ownerId: 'seller-1',
    shopId: 'shop-1',
    quantity: input.mode === 'set' ? input.value : 10 + input.value,
    reservedQuantity: 2,
    availableQuantity: (input.mode === 'set' ? input.value : 10 + input.value) - 2,
    lowStockThreshold: input.lowStockThreshold ?? 5,
    availability: 'In Stock',
    crossedLowStock: false,
    crossedOutOfStock: false,
  }),
  bulkAdjustStockAtomically: async (input) => ({
    success: true,
    updatedCount: input.items.length,
    replayedCount: 0,
    isIdempotentReplay: false,
    items: [],
  }),
  expireReservationsAtomically: async () => ({
    success: true,
    expiredReservations: 0,
    expiredOrderIds: [],
  }),
  restockForRefundAtomically: async (input) => ({
    success: true,
    isIdempotentReplay: false,
    orderId: input.orderId,
    paymentStatus: 'refunded',
    orderStatus: 'placed',
    refundedUnits: 2,
    restockedUnits: input.restock ? 2 : 0,
    transactionId: 'tx-refund-1',
    items: [],
  }),
  reconcileInventoryAtomically: async (input) => ({
    success: true,
    checkedProducts: 12,
    driftCount: 0,
    repairedCount: 0,
    autoRepair: Boolean(input.autoRepair),
    discrepancies: [],
  }),
  recordInitialStockMovement: async () => {},
  getProductStockSnapshotsByIds: async () => [],
  getOrderProductIds: async () => [],
  markLowStockAlertSent: async () => {},
  ...overrides,
});

describe('Phase 6: Inventory Domain Validation & Stock Health', () => {
  it('computes stock health accurately across thresholds', () => {
    assert.equal(computeStockHealth(0, 5, true), 'out_of_stock');
    assert.equal(computeStockHealth(3, 5, true), 'low_stock');
    assert.equal(computeStockHealth(5, 5, true), 'low_stock');
    assert.equal(computeStockHealth(6, 5, true), 'in_stock');
    assert.equal(computeStockHealth(0, 5, false), 'in_stock');
  });

  it('rejects invalid adjustment inputs', () => {
    assert.throws(
      () => validateAdjustmentInput({ productId: 'p1', mode: 'set', value: -1, reason: 'restock' }),
      ValidationError,
    );
    assert.throws(
      () => validateAdjustmentInput({ productId: 'p1', mode: 'delta', value: 1.5, reason: 'restock' }),
      ValidationError,
    );
    assert.throws(
      () => validateAdjustmentInput({ productId: 'p1', mode: 'invalid', value: 1, reason: 'restock' }),
      ValidationError,
    );
    assert.throws(
      () => validateAdjustmentInput({ productId: 'p1', mode: 'delta', value: 2, reason: '' }),
      ValidationError,
    );
  });

  it('rejects duplicate productIds and >200 items in bulk update', () => {
    assert.throws(
      () =>
        validateBulkAdjustmentInput([
          { productId: 'p1', mode: 'set', value: 5 },
          { productId: 'p1', mode: 'set', value: 6 },
        ]),
      /Duplicate productId/,
    );

    const tooMany = Array.from({ length: 201 }, (_, i) => ({
      productId: `p-${i}`,
      mode: 'set',
      value: 10,
    }));
    assert.throws(() => validateBulkAdjustmentInput(tooMany), /Maximum 200 items/);
  });
});

describe('Phase 6: Inventory Use Cases & Alerting', () => {
  it('enforces authorization and emits LOW_STOCK event when crossing threshold', async () => {
    const publishedEvents: any[] = [];
    const markedAlertIds: string[] = [];

    const repo = createMockInventoryRepo({
      adjustStockAtomically: async () => ({
        isIdempotentReplay: false,
        movementId: 'mov-low',
        productId: 'prod-1',
        productName: 'Organic Honey',
        ownerId: 'shop-owner-1',
        shopId: 'shop-1',
        quantity: 4,
        reservedQuantity: 1,
        availableQuantity: 3,
        lowStockThreshold: 5,
        availability: 'In Stock',
        crossedLowStock: true,
        crossedOutOfStock: false,
      }),
      getProductStockSnapshotsByIds: async () => [
        {
          id: 'prod-1',
          name: 'Organic Honey',
          quantity: 4,
          reservedQuantity: 1,
          availableQuantity: 3,
          lowStockThreshold: 5,
          trackInventory: true,
          ownerId: 'shop-owner-1',
          shopId: 'shop-1',
          lastLowStockAlertAt: null,
        },
      ],
      markLowStockAlertSent: async (ids) => {
        markedAlertIds.push(...ids);
      },
    });

    const eventBus = {
      publish: async () => {},
      publishAsync: (ev: any) => publishedEvents.push(ev),
      subscribe: () => () => {},
    };

    const alertService = createInventoryAlertService({ inventoryRepository: repo, eventBus });
    const adjustStock = createAdjustProductStock({
      inventoryRepository: repo,
      inventoryAlertService: alertService,
      eventBus,
    });

    await assert.rejects(
      () =>
        adjustStock({
          productId: 'prod-1',
          mode: 'delta',
          value: -5,
          reason: 'damage',
          actorId: 'cust-1',
          actorRole: 'user',
        }),
      ForbiddenError,
    );

    const res = await adjustStock({
      productId: 'prod-1',
      mode: 'set',
      value: 4,
      reason: 'cycle_count',
      actorId: 'shop-owner-1',
      actorRole: 'shopkeeper',
    });

    assert.equal(res.availableQuantity, 3);
    assert.equal(publishedEvents.length, 1);
    assert.equal(publishedEvents[0].eventName, 'product.low_stock');
    assert.equal(publishedEvents[0].payload.quantity, 3);
    assert.deepEqual(markedAlertIds, ['prod-1']);
  });

  it('requires Idempotency-Key and processes bulk stock updates', async () => {
    const repo = createMockInventoryRepo();
    const bulkUpdate = createBulkUpdateStock({ inventoryRepository: repo });

    await assert.rejects(
      () =>
        bulkUpdate({
          items: [{ productId: 'p1', mode: 'set', value: 10 }],
          idempotencyKey: 'short',
          actorId: 'admin-1',
          actorRole: 'admin',
        }),
      ValidationError,
    );

    const res = await bulkUpdate({
      items: [
        { productId: 'p1', mode: 'set', value: 10 },
        { productId: 'p2', mode: 'delta', value: 5 },
      ],
      idempotencyKey: 'bulk-key-123456',
      actorId: 'admin-1',
      actorRole: 'admin',
    });

    assert.equal(res.updatedCount, 2);
    assert.equal(res.success, true);
  });

  it('restricts reconciliation to admin role only', async () => {
    const repo = createMockInventoryRepo();
    const reconcile = createRunInventoryReconciliation({ inventoryRepository: repo });

    await assert.rejects(
      () => reconcile({ actorId: 'shop-1', actorRole: 'shopkeeper', autoRepair: false }),
      ForbiddenError,
    );

    const report = await reconcile({ actorId: 'admin-1', actorRole: 'admin', autoRepair: true });
    assert.equal(report.checkedProducts, 12);
    assert.equal(report.autoRepair, true);
  });

  it('ReservationExpiryWorker enforces single-flight guard and releases expired holds', async () => {
    let calls = 0;
    const repo = createMockInventoryRepo({
      expireReservationsAtomically: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return {
          success: true,
          expiredReservations: 3,
          expiredOrderIds: ['ord-1', 'ord-2'],
        };
      },
    });

    const worker = createReservationExpiryWorker({ inventoryRepository: repo, pollIntervalMs: 10000 });
    const [r1, r2] = await Promise.all([worker.runOnce(), worker.runOnce()]);

    assert.equal(calls, 1);
    assert.equal(r1 + r2, 3);
    worker.stop();
  });
});

describe('Phase 6: Cart Available-Stock Guard & Refund Restock', () => {
  it('blocks AddToCart and UpdateCartItem when quantity exceeds availableQuantity', async () => {
    const cartRepo: any = {
      findByUserId: async () => ({ id: 'cart-1', user_id: 'u1' }),
      getCartWithItems: async () => ({
        id: 'cart-1',
        user_id: 'u1',
        items: [{ product_id: 'prod-1', quantity: 2 }],
      }),
      addItem: async (_c: string, p: string, q: number) => ({ id: 'ci-1', product_id: p, quantity: q }),
      updateItemQuantity: async (_c: string, p: string, q: number) => ({
        id: 'ci-1',
        product_id: p,
        quantity: q,
      }),
    };

    const stockPort = {
      getAvailableProductStock: async () => ({
        id: 'prod-1',
        name: 'Wireless Mouse',
        availability: 'In Stock',
        availableQuantity: 3,
        trackInventory: true,
      }),
    };

    const addToCart = createAddToCart(cartRepo, stockPort);
    const updateQty = createUpdateCartItemQuantity(cartRepo, stockPort);

    // Existing 2 + 2 = 4 > available 3 -> rejected
    await assert.rejects(() => addToCart('u1', 'prod-1', 2), /Only 3 unit\(s\)/);

    // Existing 2 + 1 = 3 <= available 3 -> allowed
    const added = await addToCart('u1', 'prod-1', 1);
    assert.equal(added.quantity, 1);

    // Update to 4 > 3 -> rejected
    await assert.rejects(() => updateQty('u1', 'prod-1', 4), /Only 3 unit\(s\)/);
  });

  it('ProcessOrderRefund calls gateway refund and restockForRefundAtomically', async () => {
    let gatewayRefundCalled = false;
    let restockCalledWith: any = null;
    const events: any[] = [];

    const repo = createMockInventoryRepo({
      restockForRefundAtomically: async (input) => {
        restockCalledWith = input;
        return {
          success: true,
          isIdempotentReplay: false,
          orderId: input.orderId,
          paymentStatus: 'refunded',
          orderStatus: 'placed',
          refundedUnits: 1,
          restockedUnits: input.restock ? 1 : 0,
          transactionId: 'tx-1',
          items: [],
        };
      },
    });

    const processRefund = createProcessOrderRefund({
      orderRepository: {
        findById: async () => ({
          orderId: 'ord-1',
          grandTotal: 500,
          currency: 'INR',
          sellerOrders: [{ id: 'so-1', sellerId: 'seller-1' }],
        }),
      } as any,
      paymentRepository: {
        findPaymentByOrderId: async () => ({
          id: 'pay-1',
          status: 'paid',
          gatewayPaymentId: 'pay_rzp_123',
        }),
      } as any,
      paymentGateway: {
        refundPayment: async () => {
          gatewayRefundCalled = true;
          return {
            gatewayRefundId: 'rfnd_123',
            gatewayPaymentId: 'pay_rzp_123',
            amount: 500,
            currency: 'INR',
            status: 'processed',
          };
        },
      } as any,
      inventoryRepository: repo,
      eventBus: {
        publish: async () => {},
        publishAsync: (ev: any) => events.push(ev),
        subscribe: () => () => {},
      },
    });

    await assert.rejects(
      () =>
        processRefund({
          orderId: 'ord-1',
          restock: true,
          reason: 'Customer requested refund',
          actorId: '',
          actorRole: 'admin',
        }),
      UnauthorizedError,
    );

    const res = await processRefund({
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      restock: true,
      reason: 'Customer returned unopened item',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
    });

    assert.equal(gatewayRefundCalled, true);
    assert.equal(res.gatewayRefundId, 'rfnd_123');
    assert.equal(res.restockedUnits, 1);
    assert.equal(restockCalledWith.restock, true);
    assert.equal(events[0].eventName, 'payment.refund_completed');
  });
});
