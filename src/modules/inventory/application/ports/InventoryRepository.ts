import type {
  AdjustStockInputDTO,
  AdjustStockResultDTO,
  BulkAdjustStockInputDTO,
  BulkAdjustStockResultDTO,
  ExpireReservationsResultDTO,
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
} from '../dto/InventoryDTO.js';

export interface ProductStockSnapshot {
  id: string;
  name: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  ownerId: string;
  shopId: string | null;
  lastLowStockAlertAt: string | null;
}

export interface InventoryRepository {
  getOverview(query: InventoryOverviewQueryDTO): Promise<InventoryOverviewResponseDTO>;
  getMovements(query: InventoryMovementsQueryDTO): Promise<PaginatedMovementsDTO>;
  getReservations(query: InventoryReservationsQueryDTO): Promise<PaginatedReservationsDTO>;
  adjustStockAtomically(input: AdjustStockInputDTO): Promise<AdjustStockResultDTO>;
  bulkAdjustStockAtomically(input: BulkAdjustStockInputDTO): Promise<BulkAdjustStockResultDTO>;
  expireReservationsAtomically(batchLimit?: number): Promise<ExpireReservationsResultDTO>;
  restockForRefundAtomically(input: RestockRefundInputDTO): Promise<RestockRefundResultDTO>;
  reconcileInventoryAtomically(input: ReconcileInventoryInputDTO): Promise<ReconcileInventoryResultDTO>;
  recordInitialStockMovement(params: {
    productId: string;
    shopId: string | null;
    quantity: number;
    actorId?: string | null;
  }): Promise<void>;
  getProductStockSnapshotsByIds(productIds: string[]): Promise<ProductStockSnapshot[]>;
  getOrderProductIds(orderId: string): Promise<string[]>;
  markLowStockAlertSent(productIds: string[]): Promise<void>;
}
