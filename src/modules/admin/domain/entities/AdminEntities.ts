import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface PlatformSettings {
  platformName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  currency: string;
  timezone: string;
  requireShopVerification: boolean;
  requireProductApproval: boolean;
  autoApproveVerifiedShopProducts: boolean;
  codEnabled: boolean;
  minOrderAmount: number;
  defaultShippingFee: number;
  freeShippingThreshold: number;
  defaultReturnWindowDays: number;
  orderAutoCancelMinutes: number;
  gstEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  allowNewRegistrations: boolean;
  allowSellerOnboarding: boolean;
  couponsEnabled: boolean;
  loyaltyEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export type PlatformSettingsUpdateInput = Partial<
  Omit<PlatformSettings, 'updatedBy' | 'updatedAt'>
> & {
  reason?: string;
};

export interface PlatformSettingsAuditLog {
  id: string;
  changedBy: string | null;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  reason: string | null;
  createdAt: string;
}

export interface AdminAuditLogEntry {
  id: string;
  actorId: string | null;
  module: string;
  action: string;
  entityType: string;
  entityId: string | null;
  previousState: Record<string, unknown> | null;
  newState: Record<string, unknown> | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ShopkeeperSummary {
  id: string;
  email: string;
  name: string | null;
  phoneNumber: string | null;
  status: 'active' | 'suspended' | 'banned';
  createdAt: string;
  lastLoginAt: string | null;
  shopsCount: number;
  verifiedShopsCount: number;
  pendingShopsCount: number;
  productsCount: number;
  ordersCount: number;
  totalGmv: number;
  availableBalance: number;
  pendingBalance: number;
  shops: Array<{
    id: string;
    name: string;
    category: string | null;
    location: string | null;
    verificationStatus: string;
    isActive: boolean;
    commissionRateBps: number;
  }>;
}

export interface AdminMarketplaceAnalytics {
  summary: {
    totalOrders: number;
    paidOrders: number;
    deliveredOrders: number;
    cancelledOrders: number;
    grossMerchandiseValue: number;
    paidGmv: number;
    netRevenue: number;
    netPlatformRevenue: number;
    platformCommission: number;
    totalCustomers: number;
    newCustomers: number;
    activeSellers: number;
    totalUsers: number;
    totalProducts: number;
    totalShops: number;
    totalWholesalers: number;
    failedPayments: {
      count: number;
      attemptsCount: number;
      totalAmount: number;
      failureRatePercent: number;
    };
    refundMetrics: {
      refundedCount: number;
      refundedOrdersCount: number;
      totalRefundedAmount: number;
      refundRatePercent: number;
    };
    cancellationMetrics: {
      cancelledOrdersCount: number;
      cancelledAmount: number;
      cancellationRatePercent: number;
    };
  };
  topProducts: Array<{
    productId: string | null;
    productName: string;
    imageUrl: string | null;
    category: string | null;
    brand: string | null;
    shopId: string | null;
    shopName: string | null;
    unitsSold: number;
    ordersCount: number;
    revenue: number;
  }>;
  topShops: Array<{
    shopId: string;
    shopName: string;
    category: string | null;
    location: string | null;
    verificationStatus: string;
    averageRating: number;
    ordersCount: number;
    gmv: number;
    commissionEarned: number;
    netSellerEarnings: number;
  }>;
  dailySeries: Array<{
    date: string;
    orders: number;
    gmv: number;
    cancellations: number;
    refunds: number;
  }>;
  operationalQueues: {
    pendingShopVerifications: number;
    pendingProductModerations: number;
    pendingSettlements: number;
    openDisputes: number;
    refundExceptions: number;
    failedWebhooks: number;
    deadLetterEmails: number;
    deadLetterOutbox: number;
  };
}

export const validatePlatformSettingsInput = (input: PlatformSettingsUpdateInput): void => {
  if (input.platformName !== undefined && !input.platformName.trim()) {
    throw new ValidationError('Platform name cannot be empty');
  }
  if (input.supportEmail !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.supportEmail.trim())) {
    throw new ValidationError('Invalid support email format');
  }
  if (input.minOrderAmount !== undefined && Number(input.minOrderAmount) < 0) {
    throw new ValidationError('Minimum order amount cannot be negative');
  }
  if (input.defaultShippingFee !== undefined && Number(input.defaultShippingFee) < 0) {
    throw new ValidationError('Default shipping fee cannot be negative');
  }
  if (input.freeShippingThreshold !== undefined && Number(input.freeShippingThreshold) < 0) {
    throw new ValidationError('Free shipping threshold cannot be negative');
  }
  if (
    input.defaultReturnWindowDays !== undefined &&
    (!Number.isInteger(Number(input.defaultReturnWindowDays)) || Number(input.defaultReturnWindowDays) < 0)
  ) {
    throw new ValidationError('Default return window days must be a non-negative integer');
  }
  if (
    input.orderAutoCancelMinutes !== undefined &&
    (!Number.isInteger(Number(input.orderAutoCancelMinutes)) || Number(input.orderAutoCancelMinutes) < 5)
  ) {
    throw new ValidationError('Order auto-cancel timeout must be at least 5 minutes');
  }
};
