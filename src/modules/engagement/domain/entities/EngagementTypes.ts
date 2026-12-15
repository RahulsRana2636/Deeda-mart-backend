import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type ProductAlertType = 'back_in_stock' | 'price_drop';
export type ProductAlertStatusValue = 'active' | 'notified' | 'cancelled';

export type RelationReason =
  | 'frequently_bought_together'
  | 'same_category'
  | 'same_brand'
  | 'similar_price'
  | 'top_rated';

export type RecommendationReason =
  | 'based_on_activity'
  | 'trending'
  | 'top_rated';

export interface EngagementProductSnapshot {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  discount_price?: number | null;
  effectivePrice: number;
  image_url?: string | null;
  category?: string | null;
  brand?: string | null;
  quantity: number;
  reserved_quantity: number;
  available_quantity: number;
  low_stock_threshold: number;
  availability: 'In Stock' | 'Out of Stock';
  average_rating: number;
  review_count: number;
  shop_id?: string | null;
  shop?: {
    id: string;
    name?: string | null;
  } | null;
}

export interface WishlistItem {
  id: string;
  userId: string;
  productId: string;
  addedPrice: number;
  notifyPriceDrop: boolean;
  notifyBackInStock: boolean;
  createdAt: string;
  updatedAt: string;
  priceDropAmount: number;
  priceDropPercent: number;
  product: EngagementProductSnapshot;
}

export interface RecentlyViewedItem {
  id?: string;
  userId?: string;
  productId: string;
  viewCount: number;
  viewedAt: string;
  product: EngagementProductSnapshot;
}

export interface ProductAlertSubscription {
  id: string;
  userId: string;
  productId: string;
  alertType: ProductAlertType;
  targetPrice: number | null;
  baselinePrice: number | null;
  status: ProductAlertStatusValue;
  lastNotifiedAt: string | null;
  lastNotifiedPrice: number | null;
  createdAt: string;
  updatedAt: string;
  product?: EngagementProductSnapshot | null;
}

export interface ProductAlertStatusSummary {
  productId: string;
  backInStockSubscribed: boolean;
  backInStockSubscription: ProductAlertSubscription | null;
  priceDropSubscribed: boolean;
  priceDropSubscription: ProductAlertSubscription | null;
}

export interface RelatedProduct extends EngagementProductSnapshot {
  relationReason: RelationReason;
  score: number;
}

export interface RecommendedProduct extends EngagementProductSnapshot {
  recommendationReason: RecommendationReason;
  score: number;
}

export interface FrequentlyBoughtTogetherProduct extends EngagementProductSnapshot {
  coPurchaseCount: number;
  confidenceScore: number;
  isComplementaryFallback: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isValidUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_REGEX.test(value.trim());

export const assertValidUuid = (value: unknown, fieldName = 'id'): string => {
  if (!isValidUuid(value)) {
    throw new ValidationError(`Valid ${fieldName} UUID is required`);
  }
  return value.trim();
};

export const computeEffectivePrice = (
  price: number | null | undefined,
  discountPrice?: number | null | undefined,
): number => {
  const retail = Number(price ?? 0);
  const discount = Number(discountPrice ?? 0);
  if (Number.isFinite(discount) && discount > 0 && discount < retail) {
    return Math.round(discount * 100) / 100;
  }
  return Number.isFinite(retail) && retail > 0 ? Math.round(retail * 100) / 100 : 0;
};

export const computeDiscountPercent = (oldPrice: number, newPrice: number): number => {
  if (!Number.isFinite(oldPrice) || !Number.isFinite(newPrice) || oldPrice <= 0 || newPrice >= oldPrice) {
    return 0;
  }
  return Math.max(1, Math.round(((oldPrice - newPrice) / oldPrice) * 100));
};

export const validateAlertType = (alertType: unknown): ProductAlertType => {
  if (alertType !== 'back_in_stock' && alertType !== 'price_drop') {
    throw new ValidationError('alertType must be either "back_in_stock" or "price_drop"');
  }
  return alertType;
};

export const validateTargetPrice = (
  targetPrice: unknown,
  currentEffectivePrice: number,
): number | null => {
  if (targetPrice === undefined || targetPrice === null || targetPrice === '') {
    return null;
  }
  const parsed = Number(targetPrice);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ValidationError('targetPrice must be a positive number');
  }
  if (currentEffectivePrice > 0 && parsed >= currentEffectivePrice) {
    throw new ValidationError(
      `targetPrice (${parsed}) must be lower than the current selling price (${currentEffectivePrice})`,
    );
  }
  return Math.round(parsed * 100) / 100;
};

export const sanitizeUuidList = (ids: unknown, maxItems = 20): string[] => {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of ids) {
    if (isValidUuid(item)) {
      const normalized = item.trim();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
      if (result.length >= maxItems) break;
    }
  }
  return result;
};
