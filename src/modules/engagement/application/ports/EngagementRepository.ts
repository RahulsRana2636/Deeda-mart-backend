import type {
  EngagementProductSnapshot,
  FrequentlyBoughtTogetherProduct,
  ProductAlertStatusSummary,
  ProductAlertSubscription,
  ProductAlertType,
  RecentlyViewedItem,
  RecommendedProduct,
  RelatedProduct,
  WishlistItem,
} from '../../domain/entities/EngagementTypes.js';

export interface EngagementRepository {
  findActiveProductSnapshot(productId: string): Promise<EngagementProductSnapshot | null>;
  findActiveProductSnapshotsByIds(productIds: string[]): Promise<EngagementProductSnapshot[]>;

  // Wishlist
  getWishlistByUser(userId: string): Promise<WishlistItem[]>;
  getWishlistProductIds(userId: string): Promise<string[]>;
  findWishlistItem(userId: string, productId: string): Promise<WishlistItem | null>;
  upsertWishlistItem(params: {
    userId: string;
    productId: string;
    addedPrice: number;
    notifyPriceDrop: boolean;
    notifyBackInStock: boolean;
  }): Promise<WishlistItem>;
  updateWishlistPreferences(params: {
    userId: string;
    productId: string;
    notifyPriceDrop?: boolean;
    notifyBackInStock?: boolean;
  }): Promise<WishlistItem | null>;
  removeWishlistItem(userId: string, productId: string): Promise<boolean>;

  // Recently Viewed
  recordProductView(userId: string, productId: string, maxItems?: number): Promise<void>;
  mergeGuestProductViews(
    userId: string,
    entries: Array<{ productId: string; viewedAt?: string }>,
    maxItems?: number,
  ): Promise<void>;
  getRecentlyViewed(userId: string, limit?: number): Promise<RecentlyViewedItem[]>;
  removeRecentlyViewedItem(userId: string, productId: string): Promise<boolean>;
  clearRecentlyViewed(userId: string): Promise<void>;

  // Product Alerts (Availability & Price Drop)
  upsertProductAlertSubscription(params: {
    userId: string;
    productId: string;
    alertType: ProductAlertType;
    targetPrice: number | null;
    baselinePrice: number | null;
  }): Promise<ProductAlertSubscription>;
  cancelProductAlertSubscription(
    userId: string,
    productId: string,
    alertType: ProductAlertType,
  ): Promise<boolean>;
  getUserAlertSubscriptions(userId: string): Promise<ProductAlertSubscription[]>;
  getProductAlertStatus(userId: string, productId: string): Promise<ProductAlertStatusSummary>;

  // Related Products, Frequently Bought Together & Personalized Recommendations
  getRelatedProducts(productId: string, limit?: number): Promise<RelatedProduct[]>;
  getFrequentlyBoughtTogether(
    productId: string,
    limit?: number,
  ): Promise<FrequentlyBoughtTogetherProduct[]>;
  getRecommendedProducts(params: {
    userId?: string | null;
    recentProductIds?: string[];
    excludeProductIds?: string[];
    limit?: number;
  }): Promise<RecommendedProduct[]>;
}
