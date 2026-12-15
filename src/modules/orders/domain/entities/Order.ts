export type OrderStatus =
  | 'pending_payment'
  | 'payment_failed'
  | 'placed'
  | 'processing'
  | 'partially_shipped'
  | 'shipped'
  | 'partially_delivered'
  | 'delivered'
  | 'cancelled'
  | 'partially_cancelled'
  | 'returned'
  | 'partially_returned';

export type PaymentStatus =
  | 'unpaid'
  | 'authorized'
  | 'paid'
  | 'failed'
  | 'refunded'
  | 'partially_refunded';

export type OrderPaymentMethod = 'cod' | 'upi' | 'card' | 'netbanking' | 'wallet' | 'emi';

export interface OrderAddressSnapshot {
  id: string;
  recipientName: string;
  phone: string;
  houseBuilding: string;
  street: string | null;
  landmark: string | null;
  locality: string | null;
  village: string | null;
  city: string;
  district: string | null;
  state: string;
  postalCode: string;
  country: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod?: OrderPaymentMethod | string | null;
  currency: string;
  subtotal: number;       // In minor units (paise)
  discountTotal: number;  // In minor units (paise)
  shippingTotal: number;  // In minor units (paise)
  taxTotal: number;       // In minor units (paise)
  grandTotal: number;     // In minor units (paise)
  shippingAddressId: string | null;
  shippingAddressSnapshot: OrderAddressSnapshot;
  customerName: string;
  customerPhone?: string | null;
  notes?: string | null;
  idempotencyKey: string;
  idempotencyHash: string;
  createdAt: Date;
  updatedAt: Date;
}
