import type {
  EngagementProductSnapshot,
  ProductAlertStatusSummary,
  ProductAlertSubscription,
  ProductAlertType,
  RecentlyViewedItem,
  RecommendedProduct,
  RelatedProduct,
  WishlistItem,
} from '../../domain/entities/EngagementTypes.js';

export interface AddToWishlistDTO {
  userId: string;
  productId: string;
  notifyPriceDrop?: boolean;
  notifyBackInStock?: boolean;
}

export interface ToggleWishlistDTO {
  userId: string;
  productId: string;
}

export interface ToggleWishlistResultDTO {
  wishlisted: boolean;
  item: WishlistItem | null;
}

export interface UpdateWishlistPreferencesDTO {
  userId: string;
  productId: string;
  notifyPriceDrop?: boolean;
  notifyBackInStock?: boolean;
}

export interface RecordProductViewDTO {
  userId: string;
  productId: string;
}

export interface MergeGuestViewsDTO {
  userId: string;
  items: Array<{ productId: string; viewedAt?: string }>;
}

export interface SubscribeProductAlertDTO {
  userId: string;
  productId: string;
  alertType: ProductAlertType;
  targetPrice?: number | null;
}

export interface UnsubscribeProductAlertDTO {
  userId: string;
  productId: string;
  alertType: ProductAlertType;
}

export interface GetRecommendationsQueryDTO {
  userId?: string | null;
  recentProductIds?: string[];
  excludeProductIds?: string[];
  limit?: number;
}

export interface GuestHydrateResultDTO {
  items: EngagementProductSnapshot[];
}

export type {
  WishlistItem,
  RecentlyViewedItem,
  ProductAlertSubscription,
  ProductAlertStatusSummary,
  RelatedProduct,
  RecommendedProduct,
};
