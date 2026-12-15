export type SellerOrderStatus =
  | 'pending'
  | 'payment_failed'
  | 'placed'
  | 'accepted'
  | 'processing'
  | 'packed'
  | 'ready_for_pickup'
  | 'shipped'
  | 'delivered'
  | 'rejected'
  | 'cancelled'
  | 'returned'
  | 'partially_returned';

export interface SellerOrder {
  id: string;
  sellerOrderNumber: string;
  orderId: string;
  shopId: string;
  sellerId: string;
  shopNameSnapshot: string;
  status: SellerOrderStatus;
  rejectionReason?: string | null;
  currency: string;
  subtotal: number;       // In standard INR
  discountTotal: number;  // In standard INR
  shippingTotal: number;  // In standard INR
  taxTotal: number;       // In standard INR
  totalAmount: number;    // In standard INR
  acceptedAt?: Date | null;
  packedAt?: Date | null;
  readyForPickupAt?: Date | null;
  rejectedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
