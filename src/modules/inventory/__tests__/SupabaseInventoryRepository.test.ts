import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseInventoryRepository } from '../infrastructure/persistence/SupabaseInventoryRepository.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';

describe('Phase 6: SupabaseInventoryRepository Error Mapping & Overview KPIs', () => {
  it('maps PostgreSQL RPC error codes to domain errors', async () => {
    const errorsToTest = [
      { error: { code: '55P03', message: 'canceling statement due to lock timeout' }, expected: ConflictError },
      { error: { message: 'CONFLICT_RESERVED_STOCK: Cannot reduce below 3 reserved' }, expected: ConflictError },
      { error: { message: 'IDEMPOTENCY_CONFLICT: Key reused' }, expected: ConflictError },
      { error: { message: 'FORBIDDEN: Not owner' }, expected: ForbiddenError },
      { error: { message: 'PRODUCT_NOT_FOUND: Missing' }, expected: NotFoundError },
      { error: { message: 'INSUFFICIENT_STOCK: Negative quantity' }, expected: ValidationError },
    ];

    for (const testCase of errorsToTest) {
      const mockSupabase: any = {
        rpc: async () => ({ data: null, error: testCase.error }),
      };
      const repo = createSupabaseInventoryRepository(mockSupabase);

      await assert.rejects(
        () =>
          repo.adjustStockAtomically({
            productId: '00000000-0000-0000-0000-000000000001',
            mode: 'delta',
            value: -1,
            reason: 'correction',
            actorId: 'u1',
            actorRole: 'admin',
          }),
        testCase.expected,
      );
    }
  });

  it('computes overview KPIs and status filtering accurately', async () => {
    const rows = [
      {
        id: 'p1',
        name: 'Item Healthy',
        sku: 'SKU-1',
        quantity: 20,
        reserved_quantity: 2,
        available_quantity: 18,
        low_stock_threshold: 5,
        track_inventory: true,
        availability: 'In Stock',
        owner_id: 'o1',
        shop_id: 's1',
        shop: { id: 's1', name: 'Shop A' },
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'p2',
        name: 'Item Low',
        sku: 'SKU-2',
        quantity: 6,
        reserved_quantity: 3,
        available_quantity: 3,
        low_stock_threshold: 5,
        track_inventory: true,
        availability: 'In Stock',
        owner_id: 'o1',
        shop_id: 's1',
        shop: { id: 's1', name: 'Shop A' },
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'p3',
        name: 'Item OOS',
        sku: 'SKU-3',
        quantity: 1,
        reserved_quantity: 1,
        available_quantity: 0,
        low_stock_threshold: 5,
        track_inventory: true,
        availability: 'Out of Stock',
        owner_id: 'o1',
        shop_id: 's1',
        shop: { id: 's1', name: 'Shop A' },
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    const makeChain = (res: any) => {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        then: (resolve: any) => resolve(res),
      };
      return chain;
    };

    const mockSupabase: any = {
      from: (table: string) =>
        table === 'products'
          ? makeChain({ data: rows, error: null })
          : makeChain({ count: 4, error: null }),
    };

    const repo = createSupabaseInventoryRepository(mockSupabase);
    const overview = await repo.getOverview({
      actorId: 'admin-1',
      actorRole: 'admin',
      status: 'low_stock',
      page: 1,
      limit: 10,
    });

    assert.equal(overview.kpis.totalSkus, 3);
    assert.equal(overview.kpis.totalOnHandUnits, 27);
    assert.equal(overview.kpis.totalReservedUnits, 6);
    assert.equal(overview.kpis.totalAvailableUnits, 21);
    assert.equal(overview.kpis.lowStockCount, 1);
    assert.equal(overview.kpis.outOfStockCount, 1);
    assert.equal(overview.kpis.activeReservationsCount, 4);

    assert.equal(overview.items.length, 1);
    assert.equal(overview.items[0].productId, 'p2');
    assert.equal(overview.items[0].stockHealth, 'low_stock');
  });
});
