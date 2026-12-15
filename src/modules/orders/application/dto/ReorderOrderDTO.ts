export interface ReorderOrderInputDTO {
  orderId: string;
  userId: string;
  userRole?: string;
}

export interface ReorderAddedItemDTO {
  productId: string;
  productName: string;
  requestedQuantity: number;
  addedQuantity: number;
}

export interface ReorderAdjustedItemDTO {
  productId: string;
  productName: string;
  requestedQuantity: number;
  addedQuantity: number;
  availableStock: number;
}

export interface ReorderSkippedItemDTO {
  productId: string | null;
  productName: string;
  requestedQuantity: number;
  reason: 'PRODUCT_REMOVED' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'MAX_STOCK_ALREADY_IN_CART';
}

export interface ReorderOrderOutputDTO {
  orderId: string;
  orderNumber: string;
  addedItems: ReorderAddedItemDTO[];
  adjustedItems: ReorderAdjustedItemDTO[];
  skippedItems: ReorderSkippedItemDTO[];
  totalAddedQuantity: number;
  message: string;
}
