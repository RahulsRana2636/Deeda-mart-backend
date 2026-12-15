import type {
  AdjustmentMode,
  InventoryMovement,
  InventoryReservation,
  MovementType,
  ProductInventoryItem,
  ReservationStatus,
  StockHealthStatus,
} from '../../domain/entities/InventoryMovement.js';

export interface InventoryKPIsDTO {
  totalSkus: number;
  totalOnHandUnits: number;
  totalReservedUnits: number;
  totalAvailableUnits: number;
  lowStockCount: number;
  outOfStockCount: number;
  activeReservationsCount: number;
}

export interface InventoryOverviewQueryDTO {
  actorId: string;
  actorRole: string;
  shopId?: string;
  status?: StockHealthStatus | 'all' | 'reserved';
  search?: string;
  page: number;
  limit: number;
}

export interface InventoryOverviewResponseDTO {
  kpis: InventoryKPIsDTO;
  items: ProductInventoryItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface AdjustStockInputDTO {
  productId: string;
  mode: AdjustmentMode;
  value: number;
  reason: string;
  notes?: string;
  lowStockThreshold?: number;
  idempotencyKey?: string;
  actorId: string;
  actorRole: string;
  movementType?: MovementType;
  referenceType?: string;
  referenceId?: string;
}

export interface AdjustStockResultDTO {
  isIdempotentReplay: boolean;
  movementId: string;
  productId: string;
  productName?: string;
  ownerId?: string;
  shopId?: string | null;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  availability: string;
  quantityDelta?: number;
  crossedLowStock: boolean;
  crossedOutOfStock: boolean;
}

export interface BulkAdjustItemInputDTO {
  productId: string;
  mode: AdjustmentMode;
  value: number;
  reason?: string;
  notes?: string;
  lowStockThreshold?: number;
}

export interface BulkAdjustStockInputDTO {
  items: BulkAdjustItemInputDTO[];
  reason?: string;
  notes?: string;
  idempotencyKey: string;
  actorId: string;
  actorRole: string;
}

export interface BulkAdjustStockResultDTO {
  success: boolean;
  updatedCount: number;
  replayedCount: number;
  isIdempotentReplay: boolean;
  items: AdjustStockResultDTO[];
}

export interface InventoryMovementsQueryDTO {
  actorId: string;
  actorRole: string;
  productId?: string;
  shopId?: string;
  movementType?: MovementType;
  onlyManualAdjustments?: boolean;
  referenceId?: string;
  page: number;
  limit: number;
}

export interface PaginatedMovementsDTO {
  items: InventoryMovement[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface InventoryReservationsQueryDTO {
  actorId: string;
  actorRole: string;
  productId?: string;
  shopId?: string;
  orderId?: string;
  status?: ReservationStatus | 'all';
  page: number;
  limit: number;
}

export interface PaginatedReservationsDTO {
  items: InventoryReservation[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface ExpireReservationsResultDTO {
  success: boolean;
  expiredReservations: number;
  expiredOrderIds: string[];
}

export interface RestockRefundInputDTO {
  orderId: string;
  sellerOrderId?: string;
  items?: Array<{ orderItemId: string; quantity: number }>;
  restock: boolean;
  refundReference?: string;
  refundAmount?: number;
  reason?: string;
  actorId?: string;
  actorRole?: string;
  idempotencyKey?: string;
  movementType?: 'refund_restock' | 'return_restock';
}

export interface RestockRefundResultDTO {
  success: boolean;
  isIdempotentReplay: boolean;
  orderId: string;
  paymentStatus: string;
  orderStatus: string;
  refundedUnits: number;
  restockedUnits: number;
  transactionId: string | null;
  items: Array<{ orderItemId: string; productId: string | null; refundedQuantity: number }>;
}

export interface ReconcileInventoryInputDTO {
  productId?: string;
  autoRepair?: boolean;
  actorId: string;
}

export interface ReconciliationDiscrepancyDTO {
  productId: string;
  productName: string;
  currentQuantity: number;
  ledgerQuantity: number;
  quantityDrift: number;
  currentReserved: number;
  expectedReserved: number;
  reservedDrift: number;
  repaired: boolean;
}

export interface ReconcileInventoryResultDTO {
  success: boolean;
  checkedProducts: number;
  driftCount: number;
  repairedCount: number;
  autoRepair: boolean;
  discrepancies: ReconciliationDiscrepancyDTO[];
}
