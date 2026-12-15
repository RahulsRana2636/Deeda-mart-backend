export interface OrderStatusHistory {
  id: string;
  orderId: string | null;
  sellerOrderId: string | null;
  previousStatus: string | null;
  newStatus: string;
  changedBy: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}
