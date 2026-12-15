export interface CancelOrderInputDTO {
  orderId: string;
  userId: string;
  userRole: string;
  reason?: string;
}

export interface UpdateOrderStatusInputDTO {
  sellerOrderId: string;
  newStatus: string;
  userId: string;
  userRole: string;
  reason?: string;
}
