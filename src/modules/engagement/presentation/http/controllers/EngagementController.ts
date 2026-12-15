import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type {
  AddToWishlistDTO,
  GetRecommendationsQueryDTO,
  MergeGuestViewsDTO,
  ProductAlertStatusSummary,
  ProductAlertSubscription,
  RecentlyViewedItem,
  RecommendedProduct,
  RecordProductViewDTO,
  RelatedProduct,
  SubscribeProductAlertDTO,
  ToggleWishlistDTO,
  ToggleWishlistResultDTO,
  UnsubscribeProductAlertDTO,
  UpdateWishlistPreferencesDTO,
  WishlistItem,
} from '../../../application/dto/EngagementDTO.js';
import type {
  EngagementProductSnapshot,
  FrequentlyBoughtTogetherProduct,
  ProductAlertType,
} from '../../../domain/entities/EngagementTypes.js';
import { sanitizeUuidList } from '../../../domain/entities/EngagementTypes.js';

export interface EngagementControllerDependencies {
  getWishlist: (userId: string) => Promise<WishlistItem[]>;
  getWishlistIds: (userId: string) => Promise<string[]>;
  addToWishlist: (input: AddToWishlistDTO) => Promise<WishlistItem>;
  toggleWishlist: (input: ToggleWishlistDTO) => Promise<ToggleWishlistResultDTO>;
  updateWishlistPreferences: (input: UpdateWishlistPreferencesDTO) => Promise<WishlistItem>;
  removeFromWishlist: (userId: string, productId: string) => Promise<{ removed: boolean }>;
  recordProductView: (input: RecordProductViewDTO) => Promise<{ recorded: boolean }>;
  getRecentlyViewed: (userId: string, limit?: number) => Promise<RecentlyViewedItem[]>;
  mergeGuestRecentlyViewed: (input: MergeGuestViewsDTO) => Promise<RecentlyViewedItem[]>;
  removeRecentlyViewedItem: (userId: string, productId: string) => Promise<{ removed: boolean }>;
  clearRecentlyViewed: (userId: string) => Promise<{ cleared: boolean }>;
  hydrateGuestRecentlyViewed: (productIds: unknown) => Promise<EngagementProductSnapshot[]>;
  subscribeProductAlert: (input: SubscribeProductAlertDTO) => Promise<ProductAlertSubscription>;
  unsubscribeProductAlert: (input: UnsubscribeProductAlertDTO) => Promise<{ cancelled: boolean }>;
  getMyProductAlerts: (userId: string) => Promise<ProductAlertSubscription[]>;
  getProductAlertStatus: (userId: string, productId: string) => Promise<ProductAlertStatusSummary>;
  getRelatedProducts: (productId: string, limit?: number) => Promise<RelatedProduct[]>;
  getFrequentlyBoughtTogether: (
    productId: string,
    limit?: number,
  ) => Promise<FrequentlyBoughtTogetherProduct[]>;
  getProductRecommendations: (query: GetRecommendationsQueryDTO) => Promise<RecommendedProduct[]>;
}

export interface EngagementController {
  getWishlist: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getWishlistIds: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  addToWishlist: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  toggleWishlist: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateWishlistPreferences: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  removeFromWishlist: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  recordProductView: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getRecentlyViewed: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  mergeGuestRecentlyViewed: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  removeRecentlyViewedItem: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  clearRecentlyViewed: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  hydrateGuestRecentlyViewed: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  subscribeProductAlert: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  unsubscribeProductAlert: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getMyProductAlerts: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getProductAlertStatus: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getRelatedProducts: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getFrequentlyBoughtTogether: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getProductRecommendations: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

const parseCsvUuids = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return sanitizeUuidList(value, 20);
  }
  if (typeof value === 'string' && value.trim()) {
    return sanitizeUuidList(
      value.split(',').map((item) => item.trim()),
      20,
    );
  }
  return [];
};

export const createEngagementController = (
  deps: EngagementControllerDependencies,
): EngagementController => ({
  getWishlist: async (req, res, next) => {
    try {
      const items = await deps.getWishlist(req.user?.id || '');
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  getWishlistIds: async (req, res, next) => {
    try {
      const ids = await deps.getWishlistIds(req.user?.id || '');
      res.status(200).json({ success: true, data: ids });
    } catch (err) {
      next(err);
    }
  },

  addToWishlist: async (req, res, next) => {
    try {
      const item = await deps.addToWishlist({
        userId: req.user?.id || '',
        productId: String(req.body?.productId || ''),
        notifyPriceDrop: req.body?.notifyPriceDrop,
        notifyBackInStock: req.body?.notifyBackInStock,
      });
      res.status(201).json({ success: true, message: 'Added to wishlist', data: item });
    } catch (err) {
      next(err);
    }
  },

  toggleWishlist: async (req, res, next) => {
    try {
      const result = await deps.toggleWishlist({
        userId: req.user?.id || '',
        productId: String(req.body?.productId || ''),
      });
      res.status(200).json({
        success: true,
        message: result.wishlisted ? 'Saved to wishlist' : 'Removed from wishlist',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },

  updateWishlistPreferences: async (req, res, next) => {
    try {
      const item = await deps.updateWishlistPreferences({
        userId: req.user?.id || '',
        productId: String(req.params.productId),
        notifyPriceDrop: req.body?.notifyPriceDrop,
        notifyBackInStock: req.body?.notifyBackInStock,
      });
      res.status(200).json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  },

  removeFromWishlist: async (req, res, next) => {
    try {
      const data = await deps.removeFromWishlist(
        req.user?.id || '',
        String(req.params.productId),
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  recordProductView: async (req, res, next) => {
    try {
      const data = await deps.recordProductView({
        userId: req.user?.id || '',
        productId: String(req.body?.productId || ''),
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getRecentlyViewed: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 16;
      const items = await deps.getRecentlyViewed(req.user?.id || '', limit);
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  mergeGuestRecentlyViewed: async (req, res, next) => {
    try {
      const items = await deps.mergeGuestRecentlyViewed({
        userId: req.user?.id || '',
        items: Array.isArray(req.body?.items) ? req.body.items : [],
      });
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  removeRecentlyViewedItem: async (req, res, next) => {
    try {
      const data = await deps.removeRecentlyViewedItem(
        req.user?.id || '',
        String(req.params.productId),
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  clearRecentlyViewed: async (req, res, next) => {
    try {
      const data = await deps.clearRecentlyViewed(req.user?.id || '');
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  hydrateGuestRecentlyViewed: async (req, res, next) => {
    try {
      const items = await deps.hydrateGuestRecentlyViewed(req.body?.productIds);
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  subscribeProductAlert: async (req, res, next) => {
    try {
      const subscription = await deps.subscribeProductAlert({
        userId: req.user?.id || '',
        productId: String(req.body?.productId || ''),
        alertType: req.body?.alertType as ProductAlertType,
        targetPrice: req.body?.targetPrice,
      });
      res.status(201).json({
        success: true,
        message:
          subscription.alertType === 'back_in_stock'
            ? "You'll be notified when this item is back in stock."
            : 'Price drop alert activated.',
        data: subscription,
      });
    } catch (err) {
      next(err);
    }
  },

  unsubscribeProductAlert: async (req, res, next) => {
    try {
      const data = await deps.unsubscribeProductAlert({
        userId: req.user?.id || '',
        productId: String(req.params.productId),
        alertType: String(req.params.alertType) as ProductAlertType,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  getMyProductAlerts: async (req, res, next) => {
    try {
      const items = await deps.getMyProductAlerts(req.user?.id || '');
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  getProductAlertStatus: async (req, res, next) => {
    try {
      const summary = await deps.getProductAlertStatus(
        req.user?.id || '',
        String(req.params.productId),
      );
      res.status(200).json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  },

  getRelatedProducts: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 8;
      const items = await deps.getRelatedProducts(
        String(req.params.productId),
        limit,
      );
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  getFrequentlyBoughtTogether: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 4;
      const items = await deps.getFrequentlyBoughtTogether(
        String(req.params.productId),
        limit,
      );
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  getProductRecommendations: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 12;
      const recentProductIds = parseCsvUuids(req.query.recentIds);
      const excludeProductIds = parseCsvUuids(req.query.excludeIds);
      const items = await deps.getProductRecommendations({
        userId: req.user?.id || null,
        recentProductIds,
        excludeProductIds,
        limit,
      });
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },
});
