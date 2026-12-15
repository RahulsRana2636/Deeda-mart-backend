import type { OrderAddressSnapshot } from '../../domain/entities/Order.js';
import type {
  OrderCouponSnapshot,
  SellerOrderCouponSnapshot,
} from '../../../coupons/domain/entities/Coupon.js';

export interface OrderItemDTO {
  id: string;
  productId: string | null;
  productName: string;
  productSku?: string | null;
  productImageUrl?: string | null;
  selectedVariant: Record<string, unknown>;
  unitPrice: number;
  quantity: number;
  productDiscountAmount?: number;
  promotionDiscountAmount?: number;
  couponDiscountAmount?: number;
  loyaltyDiscountAmount?: number;
  discountAmount: number;
  promotionBreakdownSnapshot?: Record<string, unknown> | null;
  taxAmount?: number;
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  hsnCode?: string | null;
  gstRate?: number;
  lineTotal: number;
  refundedQuantity?: number;
  restockedQuantity?: number;
  returnedQuantity?: number;
  replacedQuantity?: number;
  productWeightKg?: number | null;
  productLengthCm?: number | null;
  productWidthCm?: number | null;
  productHeightCm?: number | null;
  currency: string;
}

export interface ShopPublicSummaryDTO {
  id: string;
  name: string;
  location?: string | null;
  category?: string | null;
  bannerUrl?: string | null;
}

export interface OrderPaymentDetailsDTO {
  gateway?: string;
  gatewayOrderId?: string | null;
  gatewayPaymentId?: string | null;
  refundId?: string | null;
  paidAt?: string | null;
  failureReason?: string | null;
}

export interface SellerOrderShipmentSummaryDTO {
  id: string;
  shipmentNumber: string;
  courierCode: string;
  courierName: string;
  serviceType: string;
  trackingNumber: string;
  trackingUrl: string;
  labelUrl?: string | null;
  status: string;
  estimatedDeliveryAt: string;
  pickupScheduledAt?: string | null;
  pickupSlot?: string | null;
  pickupToken?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  deliveryAttempts: number;
  maxDeliveryAttempts: number;
  lastFailureReason?: string | null;
  nextRetryAt?: string | null;
  podImageUrl?: string | null;
  podReceiverName?: string | null;
  currentLocation?: string | null;
  items?: Array<{
    id: string;
    orderItemId: string;
    productName: string;
    quantity: number;
  }>;
}

export interface SellerOrderDTO {
  id: string;
  orderId?: string;
  sellerOrderNumber: string;
  parentOrderNumber?: string;
  shopId: string;
  sellerId?: string;
  shopNameSnapshot: string;
  shopDetails?: ShopPublicSummaryDTO | null;
  status: string;
  rejectionReason?: string | null;
  parentOrderStatus?: string;
  paymentStatus?: string;
  paymentMethod?: string | null;
  currency: string;
  subtotal: number;
  productDiscountTotal?: number;
  promotionDiscountTotal?: number;
  couponDiscountTotal?: number;
  loyaltyDiscountTotal?: number;
  discountTotal: number;
  platformCouponSubsidy?: number;
  sellerCouponDiscount?: number;
  platformPromoSubsidy?: number;
  sellerPromoDiscount?: number;
  platformLoyaltySubsidy?: number;
  couponSnapshot?: SellerOrderCouponSnapshot | null;
  promotionSnapshot?: Record<string, unknown> | null;
  loyaltySnapshot?: Record<string, unknown> | null;
  shippingTotal: number;
  taxTotal: number;
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  sellerGstinSnapshot?: string | null;
  sellerRegistrationTypeSnapshot?: string | null;
  totalAmount: number;
  customerName?: string;
  customerPhone?: string | null;
  shippingAddressSnapshot?: OrderAddressSnapshot;
  orderNotes?: string | null;
  acceptedAt?: string | null;
  packedAt?: string | null;
  readyForPickupAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  expectedDeliveryAt?: string | null;
  returnedAt?: string | null;
  rejectedAt?: string | null;
  shipments?: SellerOrderShipmentSummaryDTO[];
  items?: OrderItemDTO[];
  createdAt: string;
  updatedAt?: string;
}

export interface OrderDTO {
  orderId: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  paymentDetails?: OrderPaymentDetailsDTO | null;
  currency: string;
  subtotal: number;
  productDiscountTotal?: number;
  promotionDiscountTotal?: number;
  couponDiscountTotal?: number;
  loyaltyDiscountTotal?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyPointsEarned?: number;
  discountTotal: number;
  couponCodeSnapshot?: string | null;
  couponSnapshot?: OrderCouponSnapshot | null;
  promotionSnapshot?: Array<Record<string, unknown>> | null;
  loyaltySnapshot?: Record<string, unknown> | null;
  shippingTotal: number;
  taxTotal: number;
  grandTotal: number;
  buyerGstin?: string | null;
  buyerBusinessName?: string | null;
  placeOfSupplyState?: string | null;
  placeOfSupplyCode?: string | null;
  customerName?: string;
  customerPhone?: string | null;
  notes?: string | null;
  shippingAddressSnapshot?: OrderAddressSnapshot;
  sellerOrders?: SellerOrderDTO[];
  createdAt: string;
  isIdempotentReplay?: boolean;
}

export interface PaginatedOrdersDTO {
  orders: OrderDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedSellerOrdersDTO {
  sellerOrders: SellerOrderDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  pendingCount?: number;
}

export interface OrderStatusHistoryDTO {
  id: string;
  orderId: string | null;
  sellerOrderId: string | null;
  previousStatus: string | null;
  newStatus: string;
  changedBy: string | null;
  reason: string | null;
  createdAt: string;
}

export interface OrderStatusSummaryDTO {
  orderId: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  createdAt: string;
  sellerOrderStatuses: Array<{
    sellerOrderId: string;
    sellerOrderNumber: string;
    shopId: string;
    shopName: string;
    status: string;
  }>;
  statusHistory: OrderStatusHistoryDTO[];
}
