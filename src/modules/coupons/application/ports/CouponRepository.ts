import type {
  Coupon,
  CouponAllowedUserSummary,
  CouponCreatorRole,
  CouponDiscountType,
  CouponEvaluationCartItem,
  CouponFundedBy,
  CouponRedemption,
  CouponScope,
} from '../../domain/entities/Coupon.js';
import type {
  CustomerCouponHistoryItemDTO,
  PaginatedCouponsDTO,
} from '../dto/CouponDTO.js';

export interface CreateCouponRecord {
  code: string;
  title: string;
  description: string | null;
  scope: CouponScope;
  shopId: string | null;
  fundedBy: CouponFundedBy;
  discountType: CouponDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  startsAt: string;
  expiresAt: string | null;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  firstOrderOnly: boolean;
  isUserSpecific: boolean;
  isActive: boolean;
  isPublic: boolean;
  createdBy: string;
  createdByRole: CouponCreatorRole;
  allowedUserIds: string[];
}

export interface UpdateCouponRecord {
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
  isActive?: boolean;
  isPublic?: boolean;
  allowedUserIds?: string[];
}

export interface CouponListFilters {
  shopIds?: string[]; // Restricted list for shopkeeper
  scope?: CouponScope | 'all';
  shopId?: string;
  status?: 'active' | 'inactive' | 'expired' | 'scheduled' | 'all';
  search?: string;
  page: number;
  limit: number;
}

export interface CouponRepository {
  create(record: CreateCouponRecord): Promise<Coupon>;
  update(couponId: string, patch: UpdateCouponRecord): Promise<Coupon>;
  delete(couponId: string): Promise<void>;
  findById(couponId: string): Promise<Coupon | null>;
  findByCode(code: string): Promise<Coupon | null>;
  list(filters: CouponListFilters): Promise<PaginatedCouponsDTO>;
  listRedemptionsByCouponId(couponId: string, limit?: number): Promise<{
    redemptions: CouponRedemption[];
    totalDiscountGiven: number;
  }>;
  findCandidateCouponsForUser(userId: string, shopIds: string[]): Promise<Coupon[]>;
  findExpiredCouponsForUser(userId: string): Promise<Coupon[]>;
  listUserCouponRedemptions(userId: string): Promise<CustomerCouponHistoryItemDTO[]>;
  getUserEvaluationSignals(
    userId: string,
    couponIds: string[],
  ): Promise<{
    hasPriorActiveOrder: boolean;
    redemptionCountsByCoupon: Record<string, number>;
    allowedCouponIds: Set<string>;
  }>;
  getCartItemsForCouponEvaluation(userId: string): Promise<CouponEvaluationCartItem[]>;
  resolveUserIdsByIdentifiers(params: {
    userIds?: string[];
    emails?: string[];
  }): Promise<CouponAllowedUserSummary[]>;
  getOwnedShopIds(ownerId: string): Promise<string[]>;
  getShopById(shopId: string): Promise<{ id: string; name: string; ownerId: string; isActive: boolean } | null>;
}
