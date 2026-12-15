import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type MovementType =
  | 'initial_stock'
  | 'reserve'
  | 'release'
  | 'expire'
  | 'deduct'
  | 'manual_adjustment'
  | 'bulk_update'
  | 'cancel_restock'
  | 'refund_restock'
  | 'return_restock'
  | 'reconciliation_fix';

export type AdjustmentMode = 'delta' | 'set';

export type AdjustmentReason =
  | 'restock'
  | 'damage'
  | 'shrinkage'
  | 'cycle_count'
  | 'correction'
  | 'manual_edit'
  | 'bulk_update'
  | 'initial_stock'
  | string;

export type ReservationStatus = 'active' | 'committed' | 'released' | 'expired';

export type StockHealthStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface ProductInventoryItem {
  productId: string;
  name: string;
  sku: string | null;
  category: string | null;
  brand: string | null;
  imageUrl: string | null;
  price: number;
  discountPrice: number | null;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  availability: 'In Stock' | 'Out of Stock';
  stockHealth: StockHealthStatus;
  ownerId: string;
  shopId: string | null;
  shopName: string | null;
  lastLowStockAlertAt: string | null;
  updatedAt: string;
}

export interface InventoryMovement {
  id: string;
  productId: string;
  productName?: string | null;
  productSku?: string | null;
  shopId: string | null;
  shopName?: string | null;
  movementType: MovementType;
  reason: string | null;
  quantityDelta: number;
  reservedDelta: number;
  quantityBefore: number;
  quantityAfter: number;
  reservedBefore: number;
  reservedAfter: number;
  availableBefore: number;
  availableAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  actorId: string | null;
  actorRole: string | null;
  idempotencyKey: string | null;
  notes: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface InventoryReservation {
  id: string;
  orderId: string;
  orderNumber?: string | null;
  sellerOrderId: string | null;
  productId: string;
  productName?: string | null;
  shopId: string | null;
  quantity: number;
  status: ReservationStatus;
  expiresAt: string;
  committedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export const computeStockHealth = (
  availableQuantity: number,
  lowStockThreshold: number,
  trackInventory: boolean = true,
): StockHealthStatus => {
  if (!trackInventory) return 'in_stock';
  if (availableQuantity <= 0) return 'out_of_stock';
  if (availableQuantity <= lowStockThreshold) return 'low_stock';
  return 'in_stock';
};

export const validateAdjustmentInput = (input: {
  productId?: string;
  mode?: string;
  value?: number;
  reason?: string;
  lowStockThreshold?: number;
}): void => {
  if (!input.productId || input.productId.trim() === '') {
    throw new ValidationError('productId is required');
  }

  if (input.mode !== 'delta' && input.mode !== 'set') {
    throw new ValidationError("mode must be either 'delta' or 'set'");
  }

  if (input.value === undefined || input.value === null || !Number.isInteger(input.value)) {
    throw new ValidationError('value must be an integer');
  }

  if (input.mode === 'set' && input.value < 0) {
    throw new ValidationError('Stock quantity cannot be negative when mode is set');
  }

  if (!input.reason || input.reason.trim() === '') {
    throw new ValidationError('reason is required for stock adjustments');
  }

  if (input.lowStockThreshold !== undefined && input.lowStockThreshold !== null) {
    if (!Number.isInteger(input.lowStockThreshold) || input.lowStockThreshold < 0) {
      throw new ValidationError('lowStockThreshold must be a non-negative integer');
    }
  }
};

export const validateBulkAdjustmentInput = (items: unknown[]): void => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError('items must be a non-empty array');
  }

  if (items.length > 200) {
    throw new ValidationError('Maximum 200 items allowed per bulk stock update');
  }

  const seen = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') {
      throw new ValidationError(`Invalid item at index ${i}`);
    }
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    if (seen.has(productId)) {
      throw new ValidationError(`Duplicate productId ${productId} in bulk stock update`);
    }
    seen.add(productId);

    validateAdjustmentInput({
      productId,
      mode: typeof item.mode === 'string' ? item.mode : 'set',
      value: item.value as number,
      reason: typeof item.reason === 'string' && item.reason.trim() ? item.reason : 'bulk_update',
      lowStockThreshold: item.lowStockThreshold as number | undefined,
    });
  }
};
