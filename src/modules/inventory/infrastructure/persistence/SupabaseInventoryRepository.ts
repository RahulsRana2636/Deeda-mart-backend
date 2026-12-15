import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  InventoryRepository,
  ProductStockSnapshot,
} from '../../application/ports/InventoryRepository.js';
import type {
  AdjustStockInputDTO,
  AdjustStockResultDTO,
  BulkAdjustStockInputDTO,
  BulkAdjustStockResultDTO,
  ExpireReservationsResultDTO,
  InventoryKPIsDTO,
  InventoryMovementsQueryDTO,
  InventoryOverviewQueryDTO,
  InventoryOverviewResponseDTO,
  InventoryReservationsQueryDTO,
  PaginatedMovementsDTO,
  PaginatedReservationsDTO,
  ReconcileInventoryInputDTO,
  ReconcileInventoryResultDTO,
  RestockRefundInputDTO,
  RestockRefundResultDTO,
} from '../../application/dto/InventoryDTO.js';
import {
  computeStockHealth,
  type InventoryMovement,
  type InventoryReservation,
  type ProductInventoryItem,
} from '../../domain/entities/InventoryMovement.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

const mapRpcError = (error: { code?: string; message?: string }, context: string): never => {
  const msg = error?.message || 'Unknown database error';
  if (error?.code === '55P03' || msg.toLowerCase().includes('lock timeout')) {
    throw new ConflictError('Operation temporarily blocked by concurrent inventory update. Please retry.');
  }
  if (msg.includes('CONFLICT_RESERVED_STOCK')) {
    throw new ConflictError(msg.replace(/^.*CONFLICT_RESERVED_STOCK:\s*/, ''));
  }
  if (msg.includes('IDEMPOTENCY_CONFLICT')) {
    throw new ConflictError(msg.replace(/^.*IDEMPOTENCY_CONFLICT:\s*/, ''));
  }
  if (msg.includes('FORBIDDEN')) {
    throw new ForbiddenError(msg.replace(/^.*FORBIDDEN:\s*/, ''));
  }
  if (msg.includes('PRODUCT_NOT_FOUND') || msg.includes('ORDER_NOT_FOUND') || msg.includes('ORDER_ITEM_NOT_FOUND')) {
    throw new NotFoundError(msg.replace(/^.*(PRODUCT_NOT_FOUND|ORDER_NOT_FOUND|ORDER_ITEM_NOT_FOUND):\s*/, ''));
  }
  if (
    msg.includes('INSUFFICIENT_STOCK') ||
    msg.includes('INVALID_') ||
    msg.includes('BULK_LIMIT_EXCEEDED') ||
    msg.includes('IDEMPOTENCY_KEY_REQUIRED')
  ) {
    throw new ValidationError(msg.replace(/^.*?(INSUFFICIENT_STOCK|INVALID_[A-Z_]+|BULK_LIMIT_EXCEEDED|IDEMPOTENCY_KEY_REQUIRED):\s*/, ''));
  }

  throw new DomainError(`${context}: ${msg}`);
};

const toProductInventoryItem = (row: any): ProductInventoryItem => {
  const quantity = Number(row.quantity ?? 0);
  const reservedQuantity = Number(row.reserved_quantity ?? 0);
  const availableQuantity =
    row.available_quantity !== undefined && row.available_quantity !== null
      ? Number(row.available_quantity)
      : Math.max(0, quantity - reservedQuantity);
  const lowStockThreshold = Number(row.low_stock_threshold ?? 5);
  const trackInventory = row.track_inventory !== false;

  return {
    productId: row.id,
    name: row.name,
    sku: row.sku ?? null,
    category: row.category ?? null,
    brand: row.brand ?? null,
    imageUrl: row.image_url ?? null,
    price: Number(row.price ?? 0),
    discountPrice: row.discount_price != null ? Number(row.discount_price) : null,
    quantity,
    reservedQuantity,
    availableQuantity,
    lowStockThreshold,
    trackInventory,
    availability: row.availability === 'Out of Stock' ? 'Out of Stock' : 'In Stock',
    stockHealth: computeStockHealth(availableQuantity, lowStockThreshold, trackInventory),
    ownerId: row.owner_id,
    shopId: row.shop_id ?? null,
    shopName: row.shop?.name ?? null,
    lastLowStockAlertAt: row.last_low_stock_alert_at ?? null,
    updatedAt: row.updated_at,
  };
};

const toMovementDTO = (row: any): InventoryMovement => ({
  id: row.id,
  productId: row.product_id,
  productName: row.product?.name ?? null,
  productSku: row.product?.sku ?? null,
  shopId: row.shop_id ?? null,
  shopName: row.shop?.name ?? null,
  movementType: row.movement_type,
  reason: row.reason ?? null,
  quantityDelta: Number(row.quantity_delta ?? 0),
  reservedDelta: Number(row.reserved_delta ?? 0),
  quantityBefore: Number(row.quantity_before ?? 0),
  quantityAfter: Number(row.quantity_after ?? 0),
  reservedBefore: Number(row.reserved_before ?? 0),
  reservedAfter: Number(row.reserved_after ?? 0),
  availableBefore: Number(row.available_before ?? 0),
  availableAfter: Number(row.available_after ?? 0),
  referenceType: row.reference_type ?? null,
  referenceId: row.reference_id ?? null,
  actorId: row.actor_id ?? null,
  actorRole: row.actor_role ?? null,
  idempotencyKey: row.idempotency_key ?? null,
  notes: row.notes ?? null,
  metadata: (row.metadata as Record<string, unknown>) || {},
  createdAt: row.created_at,
});

const toReservationDTO = (row: any): InventoryReservation => ({
  id: row.id,
  orderId: row.order_id,
  orderNumber: row.order?.order_number ?? null,
  sellerOrderId: row.seller_order_id ?? null,
  productId: row.product_id,
  productName: row.product?.name ?? null,
  shopId: row.shop_id ?? null,
  quantity: Number(row.quantity ?? 0),
  status: row.status,
  expiresAt: row.expires_at,
  committedAt: row.committed_at ?? null,
  releasedAt: row.released_at ?? null,
  releaseReason: row.release_reason ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createSupabaseInventoryRepository = (
  supabase: SupabaseClient,
): InventoryRepository => ({
  async getOverview(query: InventoryOverviewQueryDTO): Promise<InventoryOverviewResponseDTO> {
    let prodQuery = supabase
      .from('products')
      .select(
        'id, name, sku, category, brand, image_url, price, discount_price, quantity, reserved_quantity, available_quantity, low_stock_threshold, track_inventory, availability, owner_id, shop_id, last_low_stock_alert_at, updated_at, shop:shops(id, name)',
      )
      .eq('is_deleted', false)
      .order('updated_at', { ascending: false });

    if (query.actorRole !== 'admin') {
      prodQuery = prodQuery.eq('owner_id', query.actorId);
    }

    if (query.shopId) {
      prodQuery = prodQuery.eq('shop_id', query.shopId);
    }

    let activeResQuery = supabase
      .from('inventory_reservations')
      .select('id, product:products!inner(owner_id)', { count: 'exact', head: true })
      .eq('status', 'active');

    if (query.actorRole !== 'admin') {
      activeResQuery = activeResQuery.eq('product.owner_id', query.actorId);
    }
    if (query.shopId) {
      activeResQuery = activeResQuery.eq('shop_id', query.shopId);
    }

    const [{ data, error }, { count: activeReservationsCount }] = await Promise.all([
      prodQuery,
      activeResQuery,
    ]);

    if (error) {
      throw new DomainError(`Failed to fetch inventory overview: ${error.message}`);
    }

    const allItems = (data || []).map(toProductInventoryItem);

    const kpis: InventoryKPIsDTO = {
      totalSkus: allItems.length,
      totalOnHandUnits: allItems.reduce((sum, it) => sum + it.quantity, 0),
      totalReservedUnits: allItems.reduce((sum, it) => sum + it.reservedQuantity, 0),
      totalAvailableUnits: allItems.reduce((sum, it) => sum + it.availableQuantity, 0),
      lowStockCount: allItems.filter((it) => it.stockHealth === 'low_stock').length,
      outOfStockCount: allItems.filter((it) => it.stockHealth === 'out_of_stock').length,
      activeReservationsCount: activeReservationsCount || 0,
    };

    let filtered = allItems;
    if (query.status && query.status !== 'all') {
      if (query.status === 'reserved') {
        filtered = filtered.filter((it) => it.reservedQuantity > 0);
      } else {
        filtered = filtered.filter((it) => it.stockHealth === query.status);
      }
    }

    if (query.search && query.search.trim()) {
      const q = query.search.trim().toLowerCase();
      filtered = filtered.filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          (it.sku && it.sku.toLowerCase().includes(q)) ||
          (it.category && it.category.toLowerCase().includes(q)) ||
          (it.brand && it.brand.toLowerCase().includes(q)) ||
          (it.shopName && it.shopName.toLowerCase().includes(q)),
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / query.limit));
    const offset = (query.page - 1) * query.limit;
    const pagedItems = filtered.slice(offset, offset + query.limit);

    return {
      kpis,
      items: pagedItems,
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages,
      },
    };
  },

  async getMovements(query: InventoryMovementsQueryDTO): Promise<PaginatedMovementsDTO> {
    const offset = (query.page - 1) * query.limit;
    const to = offset + query.limit - 1;

    let dbQuery = supabase
      .from('inventory_movements')
      .select(
        '*, product:products!inner(id, name, sku, owner_id), shop:shops(id, name)',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .range(offset, to);

    if (query.actorRole !== 'admin') {
      dbQuery = dbQuery.eq('product.owner_id', query.actorId);
    }
    if (query.productId) {
      dbQuery = dbQuery.eq('product_id', query.productId);
    }
    if (query.shopId) {
      dbQuery = dbQuery.eq('shop_id', query.shopId);
    }
    if (query.movementType) {
      dbQuery = dbQuery.eq('movement_type', query.movementType);
    } else if (query.onlyManualAdjustments) {
      dbQuery = dbQuery.in('movement_type', [
        'manual_adjustment',
        'bulk_update',
        'initial_stock',
        'reconciliation_fix',
      ]);
    }
    if (query.referenceId) {
      dbQuery = dbQuery.eq('reference_id', query.referenceId);
    }

    const { data, error, count } = await dbQuery;
    if (error) {
      throw new DomainError(`Failed to fetch inventory movements: ${error.message}`);
    }

    const total = count || 0;
    return {
      items: (data || []).map(toMovementDTO),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  },

  async getReservations(query: InventoryReservationsQueryDTO): Promise<PaginatedReservationsDTO> {
    const offset = (query.page - 1) * query.limit;
    const to = offset + query.limit - 1;

    let dbQuery = supabase
      .from('inventory_reservations')
      .select(
        '*, product:products!inner(id, name, owner_id), order:orders(id, order_number)',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .range(offset, to);

    if (query.actorRole !== 'admin') {
      dbQuery = dbQuery.eq('product.owner_id', query.actorId);
    }
    if (query.productId) {
      dbQuery = dbQuery.eq('product_id', query.productId);
    }
    if (query.shopId) {
      dbQuery = dbQuery.eq('shop_id', query.shopId);
    }
    if (query.orderId) {
      dbQuery = dbQuery.eq('order_id', query.orderId);
    }
    if (query.status && query.status !== 'all') {
      dbQuery = dbQuery.eq('status', query.status);
    }

    const { data, error, count } = await dbQuery;
    if (error) {
      throw new DomainError(`Failed to fetch inventory reservations: ${error.message}`);
    }

    const total = count || 0;
    return {
      items: (data || []).map(toReservationDTO),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  },

  async adjustStockAtomically(input: AdjustStockInputDTO): Promise<AdjustStockResultDTO> {
    const { data, error } = await supabase.rpc('adjust_inventory_atomic', {
      p_product_id: input.productId,
      p_mode: input.mode,
      p_value: input.value,
      p_reason: input.reason,
      p_actor_id: input.actorId,
      p_actor_role: input.actorRole,
      p_idempotency_key: input.idempotencyKey || null,
      p_notes: input.notes || null,
      p_low_stock_threshold: input.lowStockThreshold ?? null,
      p_movement_type: input.movementType || 'manual_adjustment',
      p_reference_type: input.referenceType || 'adjustment',
      p_reference_id: input.referenceId || null,
    });

    if (error) {
      mapRpcError(error, 'Failed to adjust inventory');
    }

    return data as AdjustStockResultDTO;
  },

  async bulkAdjustStockAtomically(input: BulkAdjustStockInputDTO): Promise<BulkAdjustStockResultDTO> {
    const { data, error } = await supabase.rpc('bulk_adjust_inventory_atomic', {
      p_items: input.items,
      p_actor_id: input.actorId,
      p_actor_role: input.actorRole,
      p_idempotency_key: input.idempotencyKey,
      p_reason: input.reason || 'bulk_update',
      p_notes: input.notes || null,
    });

    if (error) {
      mapRpcError(error, 'Failed to perform bulk inventory adjustment');
    }

    return data as BulkAdjustStockResultDTO;
  },

  async expireReservationsAtomically(batchLimit = 100): Promise<ExpireReservationsResultDTO> {
    const { data, error } = await supabase.rpc('expire_inventory_reservations_atomic', {
      p_batch_limit: batchLimit,
    });

    if (error) {
      mapRpcError(error, 'Failed to expire inventory reservations');
    }

    return data as ExpireReservationsResultDTO;
  },

  async restockForRefundAtomically(input: RestockRefundInputDTO): Promise<RestockRefundResultDTO> {
    const { data, error } = await supabase.rpc('restock_order_refund_atomic', {
      p_order_id: input.orderId,
      p_seller_order_id: input.sellerOrderId || null,
      p_items: input.items && input.items.length > 0 ? input.items : null,
      p_restock: input.restock,
      p_refund_reference: input.refundReference || null,
      p_refund_amount: input.refundAmount ?? null,
      p_reason: input.reason || null,
      p_actor_id: input.actorId || null,
      p_actor_role: input.actorRole || 'admin',
      p_idempotency_key: input.idempotencyKey || null,
      p_movement_type: input.movementType || 'refund_restock',
    });

    if (error) {
      mapRpcError(error, 'Failed to process refund inventory restock');
    }

    return data as RestockRefundResultDTO;
  },

  async reconcileInventoryAtomically(
    input: ReconcileInventoryInputDTO,
  ): Promise<ReconcileInventoryResultDTO> {
    const { data, error } = await supabase.rpc('reconcile_inventory_atomic', {
      p_product_id: input.productId || null,
      p_auto_repair: Boolean(input.autoRepair),
      p_actor_id: input.actorId,
    });

    if (error) {
      mapRpcError(error, 'Failed to run inventory reconciliation');
    }

    return data as ReconcileInventoryResultDTO;
  },

  async recordInitialStockMovement(params: {
    productId: string;
    shopId: string | null;
    quantity: number;
    actorId?: string | null;
  }): Promise<void> {
    const qty = Math.max(0, Number(params.quantity || 0));
    const { error } = await supabase.rpc('_append_inventory_movement', {
      p_product_id: params.productId,
      p_shop_id: params.shopId,
      p_movement_type: 'initial_stock',
      p_reason: 'product_created',
      p_quantity_delta: qty,
      p_reserved_delta: 0,
      p_quantity_before: 0,
      p_quantity_after: qty,
      p_reserved_before: 0,
      p_reserved_after: 0,
      p_reference_type: 'product',
      p_reference_id: params.productId,
      p_actor_id: params.actorId || null,
      p_actor_role: 'shopkeeper',
      p_idempotency_key: `initial:${params.productId}`,
      p_notes: 'Initial stock recorded at product creation',
      p_metadata: {},
    });

    if (error) {
      throw new DomainError(`Failed to record initial stock movement: ${error.message}`);
    }
  },

  async getProductStockSnapshotsByIds(productIds: string[]): Promise<ProductStockSnapshot[]> {
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];

    const { data, error } = await supabase
      .from('products')
      .select(
        'id, name, quantity, reserved_quantity, available_quantity, low_stock_threshold, track_inventory, owner_id, shop_id, last_low_stock_alert_at',
      )
      .in('id', uniqueIds)
      .eq('is_deleted', false);

    if (error) {
      throw new DomainError(`Failed to fetch product stock snapshots: ${error.message}`);
    }

    return (data || []).map((row: any) => {
      const quantity = Number(row.quantity ?? 0);
      const reservedQuantity = Number(row.reserved_quantity ?? 0);
      const availableQuantity =
        row.available_quantity !== undefined && row.available_quantity !== null
          ? Number(row.available_quantity)
          : Math.max(0, quantity - reservedQuantity);

      return {
        id: row.id,
        name: row.name,
        quantity,
        reservedQuantity,
        availableQuantity,
        lowStockThreshold: Number(row.low_stock_threshold ?? 5),
        trackInventory: row.track_inventory !== false,
        ownerId: row.owner_id,
        shopId: row.shop_id ?? null,
        lastLowStockAlertAt: row.last_low_stock_alert_at ?? null,
      };
    });
  },

  async getOrderProductIds(orderId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('order_items')
      .select('product_id, seller_order:seller_orders!inner(order_id)')
      .eq('seller_order.order_id', orderId)
      .not('product_id', 'is', null);

    if (error) return [];

    return Array.from(
      new Set((data || []).map((row: any) => row.product_id).filter(Boolean)),
    );
  },

  async markLowStockAlertSent(productIds: string[]): Promise<void> {
    if (productIds.length === 0) return;
    await supabase
      .from('products')
      .update({ last_low_stock_alert_at: new Date().toISOString() })
      .in('id', productIds);
  },
});
