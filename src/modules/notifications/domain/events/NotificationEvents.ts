import type { IEvent } from '../../../../infrastructure/messaging/EventBus.js';

export const NOTIFICATION_EVENTS = {
  // 4.1 Auth
  USER_REGISTERED: 'auth.user_registered',
  VERIFICATION_REQUESTED: 'auth.verification_requested',
  PASSWORD_RESET_REQUESTED: 'auth.password_reset_requested',
  SECURITY_ALERT: 'auth.security_alert',

  // 4.1 & 4.2 Orders
  ORDER_PLACED: 'order.placed',
  SELLER_STATUS_UPDATED: 'order.seller_status_updated',
  ORDER_CANCELLED: 'order.cancelled',
  REVIEW_REMINDER: 'review.reminder',

  // 4.1, 4.2 & 4.3 Payments & Refunds
  PAYMENT_SUCCEEDED: 'payment.succeeded',
  PAYMENT_FAILED: 'payment.failed',
  REFUND_INITIATED: 'payment.refund_initiated',
  REFUND_COMPLETED: 'payment.refund_completed',
  WEBHOOK_FAILED: 'payment.webhook_failed',
  REFUND_EXCEPTION: 'payment.refund_exception',

  // 4.2 & 4.3 Shops & Inventory
  LOW_STOCK: 'product.low_stock',
  SHOP_CREATED: 'shop.created',
  SHOP_VERIFICATION_REQUESTED: 'shop.verification_requested',
  SHOP_VERIFICATION_UPDATED: 'shop.verification_updated',
  SETTLEMENT_REQUESTED: 'settlement.requested',
  SETTLEMENT_STATUS_UPDATED: 'settlement.status_updated',
  SETTLEMENT_COMPLETED: 'settlement.completed',

  // 4.1, 4.2 & 4.3 Returns, Disputes & Platform Alerts
  RETURN_REQUESTED: 'return.requested',
  RETURN_DECISION: 'return.decision',
  REPLACEMENT_DISPATCHED: 'return.replacement_dispatched',
  ORDER_DISPUTED: 'order.disputed',
  DISPUTE_RESOLVED: 'dispute.resolved',
  PLATFORM_ALERT: 'platform.alert',

  // Phase 7: Shipping, Courier & Delivery Management
  SHIPMENT_CREATED: 'shipment.created',
  SHIPMENT_PICKUP_SCHEDULED: 'shipment.pickup_scheduled',
  SHIPMENT_IN_TRANSIT: 'shipment.in_transit',
  SHIPMENT_OUT_FOR_DELIVERY: 'shipment.out_for_delivery',
  SHIPMENT_DELIVERY_FAILED: 'shipment.delivery_failed',
  SHIPMENT_DELIVERED: 'shipment.delivered',
  SHIPMENT_RTO_INITIATED: 'shipment.rto_initiated',

  // Phase 10: Reviews & Ratings
  REVIEW_SUBMITTED: 'review.submitted',
  REVIEW_REPORTED: 'review.reported',
  REVIEW_MODERATED: 'review.moderated',

  // Phase 11: Customer Engagement (Product Availability & Price Drop Alerts)
  PRODUCT_BACK_IN_STOCK: 'product.back_in_stock',
  PRODUCT_PRICE_DROP: 'product.price_drop',

  // Phase 11 Part 2: Promotions, Loyalty & Referral Rewards
  LOYALTY_POINTS_CREDITED: 'loyalty.points_credited',
  REFERRAL_REWARD_CREDITED: 'loyalty.referral_reward_credited',
  FLASH_SALE_STARTED: 'promotion.flash_sale_started',
} as const;

export interface UserRegisteredPayload {
  userId: string;
  email: string;
  name: string;
  role: string;
}

export interface VerificationRequestedPayload {
  userId: string;
  email: string;
  name: string;
  verificationUrl: string;
  expiresInMinutes?: number;
}

export interface PasswordResetRequestedPayload {
  userId: string;
  email: string;
  name: string;
  resetUrl: string;
  expiresInMinutes?: number;
}

export interface SecurityAlertPayload {
  userId: string;
  email: string;
  name: string;
  title: string;
  message: string;
  severity?: 'info' | 'warning' | 'critical';
}

export interface OrderPlacedPayload {
  orderId: string;
  source: 'cod' | 'online_payment';
}

export interface SellerOrderStatusUpdatedPayload {
  sellerOrderId: string;
  orderId: string;
  previousStatus?: string;
  newStatus: string;
  reason?: string;
}

export interface OrderCancelledPayload {
  orderId: string;
  cancelledByUserId: string;
  cancelledByRole: string;
  reason?: string;
}

export interface PaymentSucceededPayload {
  orderId: string;
  paymentId: string;
  gatewayPaymentId: string;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  paidAt?: string;
}

export interface PaymentFailedPayload {
  orderId: string;
  paymentId?: string;
  reason: string;
  failureCode?: string;
}

export interface RefundEventPayload {
  orderId: string;
  paymentId?: string;
  refundId?: string | null;
  refundRecordId?: string | null;
  refundNumber?: string | null;
  amount: number;
  currency: string;
  reason: string;
  refundStatus?: string;
}

export interface WebhookFailedPayload {
  eventId?: string;
  eventType?: string;
  gatewayOrderId?: string;
  orderId?: string;
  errorMessage: string;
}

export interface RefundExceptionPayload {
  orderId: string;
  paymentId?: string;
  gatewayPaymentId?: string;
  amount?: number;
  currency?: string;
  reason: string;
}

export interface LowStockPayload {
  productId: string;
  productName: string;
  quantity: number;
  threshold: number;
  ownerId: string;
  shopId?: string | null;
}

export interface ShopCreatedPayload {
  shopId: string;
  shopName: string;
  ownerId: string;
  category?: string;
  location?: string;
}

export interface ShopVerificationRequestedPayload {
  shopId: string;
  shopName: string;
  ownerId: string;
  submittedAt?: string;
}

export interface ShopVerificationUpdatedPayload {
  shopId: string;
  shopName: string;
  ownerId: string;
  status: 'approved' | 'rejected' | 'pending_review';
  notes?: string;
}

export interface SettlementRequestedPayload {
  settlementId: string;
  settlementNumber: string;
  shopId: string;
  shopName: string;
  sellerId: string;
  amount: number;
  currency: string;
}

export interface SettlementStatusUpdatedPayload {
  settlementId: string;
  settlementNumber: string;
  shopId: string;
  shopName: string;
  sellerId: string;
  status: 'approved' | 'rejected' | 'failed';
  amount: number;
  currency: string;
  reason?: string;
}

export interface SettlementCompletedPayload {
  settlementId: string;
  shopId: string;
  shopName: string;
  sellerId: string;
  amount: number;
  currency: string;
  referenceNumber?: string;
  settledAt: string;
}

export interface ReturnRequestedPayload {
  returnId: string;
  orderId: string;
  orderNumber: string;
  sellerOrderId: string;
  customerId: string;
  sellerId: string;
  shopName: string;
  reason: string;
  items: Array<{ productName: string; quantity: number; lineTotal: number }>;
}

export interface ReturnDecisionPayload {
  returnId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  decision: 'approved' | 'rejected';
  reason?: string;
  refundAmount?: number;
  currency?: string;
}

export interface OrderDisputedPayload {
  disputeId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  reason: string;
  amount?: number;
  currency?: string;
}

export interface DisputeResolvedPayload {
  disputeId: string;
  disputeNumber: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  sellerId?: string | null;
  outcome: string;
  resolutionNotes: string;
  resolvedAmount?: number | null;
  currency?: string;
}

export interface ReplacementDispatchedPayload {
  returnId: string;
  returnNumber: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  replacementNotes?: string;
  replacementShipmentId?: string | null;
}

export interface ReviewReminderPayload {
  orderId: string;
  orderNumber: string;
  customerId: string;
  items: Array<{ productId: string; productName: string }>;
}

export interface ReviewSubmittedPayload {
  reviewType: 'product' | 'shop';
  reviewId: string;
  productId?: string;
  productName?: string;
  shopId?: string | null;
  shopName?: string;
  rating: number;
  authorId: string;
  authorName: string;
}

export interface ReviewReportedPayload {
  reportId: string;
  reviewType: 'product' | 'shop';
  reviewId: string;
  reporterId: string;
  reporterRole: string;
  reason: string;
  reportCount: number;
  autoFlagged: boolean;
}

export interface ReviewModeratedPayload {
  reviewType: 'product' | 'shop';
  reviewId: string;
  authorId: string;
  action: string;
  newStatus: string;
  reason?: string | null;
}

export interface PlatformAlertPayload {
  alertId: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  targetRoles?: Array<'admin' | 'shopkeeper' | 'customer' | 'wholesaler'>;
  sendInApp?: boolean;
  sendEmail?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ShipmentNotificationPayload {
  shipmentId: string;
  shipmentNumber: string;
  orderId: string;
  sellerOrderId: string;
  trackingNumber: string;
  trackingUrl: string;
  courierName: string;
  estimatedDeliveryAt?: string;
  pickupScheduledAt?: string | null;
  pickupSlot?: string | null;
  location?: string | null;
  reason?: string;
  attempts?: number;
  maxAttempts?: number;
  nextRetryAt?: string | null;
  receiverName?: string;
  podImageUrl?: string | null;
  deliveredAt?: string | null;
  status?: string;
}

export interface ProductBackInStockPayload {
  productId: string;
  productName: string;
  availableQuantity: number;
  price: number;
  retailPrice?: number;
  discountPrice?: number | null;
  imageUrl?: string | null;
  shopId?: string | null;
}

export interface ProductPriceDropPayload {
  productId: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
  dropAmount: number;
  discountPercent: number;
  imageUrl?: string | null;
  shopId?: string | null;
}

export const createDomainEvent = <TPayload>(
  eventName: string,
  payload: TPayload,
): IEvent<TPayload> => ({
  eventName,
  occurredOn: new Date(),
  payload,
});
