import type {
  Coupon,
  CouponCreatorRole,
  CouponDiscountType,
  CouponFailureCode,
  CouponFundedBy,
  CouponItemAllocation,
  CouponRedemption,
  CouponRedemptionStatus,
  CouponScope,
} from '../../domain/entities/Coupon.js';

export interface CreateCouponInputDTO {
  code: string;
  title: string;
  description?: string | null;
  scope: CouponScope;
  shopId?: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue?: number;
  maxDiscountAmount?: number | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  usageLimitTotal?: number | null;
  usageLimitPerUser?: number | null;
  firstOrderOnly?: boolean;
  isUserSpecific?: boolean;
  allowedUserIds?: string[];
  allowedUserEmails?: string[];
  isActive?: boolean;
  isPublic?: boolean;
  actorId: string;
  actorRole: CouponCreatorRole;
}

export interface UpdateCouponInputDTO {
  couponId: string;
  title?: string;
  description?: string | null;
  discountType?: CouponDiscountType;
  discountValue?: number;
  minOrderValue?: number;
  maxDiscountAmount?: number | null;
  startsAt?: string;
  expiresAt?: string | null;
  usageLimitTotal?: number | null;
  usageLimitPerUser?: number | null;
  firstOrderOnly?: boolean;
  isUserSpecific?: boolean;
  allowedUserIds?: string[];
  allowedUserEmails?: string[];
  isActive?: boolean;
  isPublic?: boolean;
  actorId: string;
  actorRole: CouponCreatorRole;
}

export interface ListCouponsQueryDTO {
  actorId: string;
  actorRole: CouponCreatorRole;
  scope?: CouponScope | 'all';
  shopId?: string;
  status?: 'active' | 'inactive' | 'expired' | 'scheduled' | 'all';
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedCouponsDTO {
  coupons: Coupon[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    totalCoupons: number;
    activeCoupons: number;
    totalRedemptions: number;
    expiredCoupons: number;
  };
}

export interface CouponDetailsDTO {
  coupon: Coupon;
  recentRedemptions: CouponRedemption[];
  totalDiscountGiven: number;
}

export interface ValidateCouponInputDTO {
  userId: string;
  code: string;
}

export interface AppliedCouponPreviewDTO {
  couponId: string;
  code: string;
  title: string;
  description: string | null;
  scope: CouponScope;
  fundedBy: CouponFundedBy;
  shopId: string | null;
  shopName: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  eligibleSubtotal: number;
  discountAmount: number;
  allocations: CouponItemAllocation[];
}

export interface EligibleCouponDTO {
  couponId: string;
  code: string;
  title: string;
  description: string | null;
  scope: CouponScope;
  fundedBy: CouponFundedBy;
  shopId: string | null;
  shopName: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  startsAt: string;
  expiresAt: string | null;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  usageLimitPerUser: number | null;
  isEligible: boolean;
  estimatedDiscount: number;
  shortfallAmount?: number;
  ineligibilityReason?: string;
  failureCode?: CouponFailureCode;
}

export interface CustomerCouponHistoryItemDTO {
  redemptionId: string;
  couponId: string;
  orderId: string;
  orderNumber: string | null;
  code: string;
  title: string | null;
  scope: CouponScope;
  fundedBy: CouponFundedBy;
  shopId: string | null;
  shopName: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  eligibleSubtotalAmount: number;
  discountAmount: number;
  status: CouponRedemptionStatus;
  reservedAt: string;
  redeemedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
}

export interface CustomerExpiredCouponDTO {
  couponId: string;
  code: string;
  title: string;
  description: string | null;
  scope: CouponScope;
  shopId: string | null;
  shopName: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  startsAt: string;
  expiresAt: string;
  userRedemptionCount: number;
}

export interface MyCouponsOverviewDTO {
  available: EligibleCouponDTO[];
  used: CustomerCouponHistoryItemDTO[];
  expired: CustomerExpiredCouponDTO[];
  summary: {
    availableCount: number;
    usedCount: number;
    expiredCount: number;
    totalSaved: number;
  };
}
