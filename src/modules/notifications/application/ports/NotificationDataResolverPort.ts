export interface ResolvedUserContact {
  userId: string;
  email: string;
  name: string;
  role: string;
}

export interface ResolvedOrderItemSummary {
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ResolvedSellerOrderSummary {
  sellerOrderId: string;
  sellerOrderNumber: string;
  shopId: string;
  sellerId: string;
  sellerEmail: string | null;
  sellerName: string;
  shopName: string;
  status: string;
  rejectionReason: string | null;
  totalAmount: number;
  currency: string;
  items: ResolvedOrderItemSummary[];
}

export interface ResolvedOrderContext {
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerEmail: string | null;
  customerName: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string | null;
  subtotal: number;
  discountTotal: number;
  shippingTotal: number;
  taxTotal: number;
  grandTotal: number;
  currency: string;
  shippingAddressText: string;
  createdAt: string;
  sellerOrders: ResolvedSellerOrderSummary[];
}

export interface NotificationDataResolverPort {
  getUserContactById(userId: string): Promise<ResolvedUserContact | null>;
  getAdminAlertEmails(): Promise<string[]>;
  getAdminUsers(): Promise<ResolvedUserContact[]>;
  getUsersByRecipientRoles?(roles: string[]): Promise<ResolvedUserContact[]>;
  getOrderContext(orderId: string): Promise<ResolvedOrderContext | null>;
  getSellerOrderContext(sellerOrderId: string): Promise<{
    order: ResolvedOrderContext;
    sellerOrder: ResolvedSellerOrderSummary;
  } | null>;
  getShopOwnerContact(shopId: string): Promise<{
    shopId: string;
    shopName: string;
    ownerId: string;
    ownerEmail: string | null;
    ownerName: string;
  } | null>;
  getLowStockProductsByIds(
    productIds: string[],
    threshold: number,
  ): Promise<
    Array<{
      productId: string;
      productName: string;
      quantity: number;
      ownerId: string;
      shopId: string | null;
    }>
  >;
  getBackInStockRecipients?(productId: string): Promise<ResolvedUserContact[]>;
  getPriceDropRecipients?(
    productId: string,
    newPrice: number,
  ): Promise<
    Array<
      ResolvedUserContact & {
        targetPrice?: number | null;
        source: 'subscription' | 'wishlist' | 'both';
      }
    >
  >;
  markProductAlertsNotified?(params: {
    productId: string;
    alertType: 'back_in_stock' | 'price_drop';
    userIds: string[];
    notifiedPrice?: number | null;
  }): Promise<void>;
}
