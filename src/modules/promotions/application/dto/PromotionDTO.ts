import type {
  AppliedPromotionBreakdown,
  BulkTierDiscountType,
  ItemPromotionAllocation,
  ProductActiveOfferSummary,
  Promotion,
  PromotionCreatorRole,
  PromotionDiscountType,
  PromotionScope,
  PromotionTargetType,
  PromotionType,
} from '../../domain/entities/Promotion.js';

export interface CreatePromotionProductTargetInput {
  productId: string;
  overrideDiscountType?: 'percentage' | 'fixed' | null;
  overrideDiscountValue?: number | null;
  flashStockLimit?: number | null;
}

export interface CreatePromotionBulkTierInput {
  minQuantity: number;
  discountType: BulkTierDiscountType;
  discountValue: number;
}

export interface CreatePromotionInputDTO {
  actorId: string;
  actorRole: PromotionCreatorRole;
  title: string;
  slug?: string | null;
  description?: string | null;
  badgeText?: string | null;
  promoType: PromotionType;
  scope: PromotionScope;
  shopId?: string | null;
  targetType: PromotionTargetType;
  discountType: PromotionDiscountType;
  discountValue?: number | null;
  minOrderValue?: number;
  maxDiscountAmount?: number | null;
  buyQuantity?: number | null;
  getQuantity?: number | null;
  getDiscountPercent?: number | null;
  maxQtyPerUser?: number | null;
  isStackable?: boolean;
  allowCouponStacking?: boolean;
  priority?: number;
  startsAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
  bannerTitle?: string | null;
  bannerSubtitle?: string | null;
  bannerImageUrl?: string | null;
  themeColor?: string | null;
  productTargets?: CreatePromotionProductTargetInput[];
  categoryNames?: string[];
  shopIds?: string[];
  bulkTiers?: CreatePromotionBulkTierInput[];
}

export interface UpdatePromotionInputDTO {
  actorId: string;
  actorRole: PromotionCreatorRole;
  promotionId: string;
  title?: string;
  description?: string | null;
  badgeText?: string | null;
  targetType?: PromotionTargetType;
  discountType?: PromotionDiscountType;
  discountValue?: number | null;
  minOrderValue?: number;
  maxDiscountAmount?: number | null;
  buyQuantity?: number | null;
  getQuantity?: number | null;
  getDiscountPercent?: number | null;
  maxQtyPerUser?: number | null;
  isStackable?: boolean;
  allowCouponStacking?: boolean;
  priority?: number;
  startsAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
  bannerTitle?: string | null;
  bannerSubtitle?: string | null;
  bannerImageUrl?: string | null;
  themeColor?: string | null;
  productTargets?: CreatePromotionProductTargetInput[];
  categoryNames?: string[];
  shopIds?: string[];
  bulkTiers?: CreatePromotionBulkTierInput[];
}

export type PromotionStatusFilter = 'all' | 'active' | 'scheduled' | 'expired' | 'inactive';

export interface ListPromotionsQueryDTO {
  actorId: string;
  actorRole: PromotionCreatorRole;
  promoType?: PromotionType | 'all';
  scope?: PromotionScope | 'all';
  shopId?: string;
  status?: PromotionStatusFilter;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PromotionListSummaryDTO {
  total: number;
  active: number;
  scheduled: number;
  expired: number;
  inactive: number;
}

export interface PaginatedPromotionsDTO {
  promotions: Promotion[];
  summary: PromotionListSummaryDTO;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AppliedPromotionsPreviewDTO {
  totalPromotionDiscount: number;
  platformSubsidyTotal: number;
  sellerAbsorbedTotal: number;
  appliedPromotions: AppliedPromotionBreakdown[];
  itemAllocations: ItemPromotionAllocation[];
}

export interface FlashSaleProductCardDTO {
  promotionId: string;
  promotionTitle: string;
  badgeText: string | null;
  expiresAt: string | null;
  flashStockLimit: number | null;
  flashSoldCount: number;
  remainingStock: number | null;
  productId: string;
  productName: string;
  productImageUrl: string | null;
  shopId: string;
  shopName: string | null;
  originalPrice: number;
  sellingPrice: number;
  offerPrice: number;
  discountPercent: number;
}

export interface ActiveDealsOverviewDTO {
  flashSales: Array<{
    promotion: Promotion;
    items: FlashSaleProductCardDTO[];
  }>;
  festivalCampaigns: Promotion[];
  shopPromotions: Promotion[];
  productOffers: Promotion[];
  bulkDiscounts: Promotion[];
}

export interface ProductOffersResponseDTO {
  productId: string;
  summary: ProductActiveOfferSummary;
  promotions: Promotion[];
}
