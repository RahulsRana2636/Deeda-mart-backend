import type {
  Promotion,
  PromotionCreatorRole,
  PromotionDiscountType,
  PromotionFundedBy,
  PromotionScope,
  PromotionTargetType,
  PromotionType,
} from '../../domain/entities/Promotion.js';
import type {
  CreatePromotionBulkTierInput,
  CreatePromotionProductTargetInput,
  FlashSaleProductCardDTO,
  PaginatedPromotionsDTO,
  PromotionStatusFilter,
} from '../dto/PromotionDTO.js';

export interface CreatePromotionRecord {
  title: string;
  slug: string | null;
  description: string | null;
  badgeText: string | null;
  promoType: PromotionType;
  scope: PromotionScope;
  shopId: string | null;
  fundedBy: PromotionFundedBy;
  targetType: PromotionTargetType;
  discountType: PromotionDiscountType;
  discountValue: number | null;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  buyQuantity: number | null;
  getQuantity: number | null;
  getDiscountPercent: number | null;
  maxQtyPerUser: number | null;
  isStackable: boolean;
  allowCouponStacking: boolean;
  priority: number;
  startsAt: string;
  expiresAt: string | null;
  isActive: boolean;
  bannerTitle: string | null;
  bannerSubtitle: string | null;
  bannerImageUrl: string | null;
  themeColor: string | null;
  createdBy: string;
  createdByRole: PromotionCreatorRole;
  productTargets: CreatePromotionProductTargetInput[];
  categoryNames: string[];
  shopIds: string[];
  bulkTiers: CreatePromotionBulkTierInput[];
}

export interface UpdatePromotionRecord {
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

export interface PromotionListFilters {
  promoType?: PromotionType | 'all';
  scope?: PromotionScope | 'all';
  shopId?: string;
  ownerId?: string;
  status?: PromotionStatusFilter;
  search?: string;
  page: number;
  limit: number;
}

export interface PromotionRepository {
  create(record: CreatePromotionRecord): Promise<Promotion>;
  update(promotionId: string, record: UpdatePromotionRecord): Promise<Promotion>;
  toggleStatus(promotionId: string, isActive: boolean): Promise<Promotion>;
  delete(promotionId: string): Promise<void>;
  findById(promotionId: string): Promise<Promotion | null>;
  list(filters: PromotionListFilters): Promise<PaginatedPromotionsDTO>;
  findCurrentlyActivePromotions(): Promise<Promotion[]>;
  findActiveFlashSaleProducts(): Promise<FlashSaleProductCardDTO[]>;
  getUserPromoAppliedQuantityMap(
    userId: string,
    promotionIds: string[],
  ): Promise<Record<string, number>>;
  hasOrderPromotionsForPromotion(promotionId: string): Promise<boolean>;
  isShopOwnedByUser(shopId: string, userId: string): Promise<boolean>;
  getShopIdsOwnedByUser(userId: string): Promise<string[]>;
  verifyProductsBelongToShop(productIds: string[], shopId: string): Promise<boolean>;
}
