import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type {
  ProductSearchQuery,
  ProductSearchResult,
  SearchAnalyticsSummary,
  SearchFacets,
  SearchHistoryEntry,
  SearchSuggestionsResult,
} from '../../../domain/entities/SearchTypes.js';

export interface SearchControllerDependencies {
  searchProducts: (query: ProductSearchQuery) => Promise<ProductSearchResult>;
  getSearchSuggestions: (params: {
    query?: string;
    userId?: string | null;
    limit?: number;
  }) => Promise<SearchSuggestionsResult>;
  getSearchFacets: (query?: Partial<ProductSearchQuery>) => Promise<SearchFacets>;
  getTrendingSearches: (limit?: number) => Promise<Array<{ query: string; searchCount: number }>>;
  getSearchHistory: (userId: string, limit?: number) => Promise<SearchHistoryEntry[]>;
  recordSearchQuery: (params: {
    userId?: string | null;
    sessionId?: string | null;
    query: string;
    filters?: Record<string, unknown>;
    sortBy?: string;
    resultsCount?: number;
  }) => Promise<{ eventId: string | null }>;
  mergeGuestSearchHistory: (params: {
    userId: string;
    items: Array<{ query: string; searchedAt?: string }>;
  }) => Promise<SearchHistoryEntry[]>;
  deleteSearchHistoryItem: (userId: string, historyId: string) => Promise<{ deleted: boolean }>;
  clearSearchHistory: (userId: string) => Promise<{ cleared: boolean }>;
  recordSearchClick: (params: {
    eventId?: string | null;
    userId?: string | null;
    query?: string;
    productId: string;
    position?: number;
  }) => Promise<{ recorded: boolean }>;
  getSearchAnalyticsSummary: (days?: number) => Promise<SearchAnalyticsSummary>;
}

export interface SearchController {
  searchProducts: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getSuggestions: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getFacets: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getTrending: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getHistory: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  recordHistory: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  mergeHistory: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteHistoryItem: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  clearHistory: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  recordClick: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getAdminAnalytics: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

const toCsvOrArray = (val: unknown): string[] | undefined => {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string' && val.trim()) {
    return val.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return undefined;
};

const extractSearchQueryFromReq = (req: RequestWithUser): ProductSearchQuery => ({
  query: typeof req.query.q === 'string' ? req.query.q : typeof req.query.query === 'string' ? req.query.query : undefined,
  categoryIds: toCsvOrArray(req.query.categoryIds ?? req.query.categoryId),
  categories: toCsvOrArray(req.query.categories ?? req.query.category),
  brandIds: toCsvOrArray(req.query.brandIds ?? req.query.brandId),
  brands: toCsvOrArray(req.query.brands ?? req.query.brand),
  shopIds: toCsvOrArray(req.query.shopIds ?? req.query.shopId),
  minPrice: req.query.minPrice !== undefined ? Number(req.query.minPrice) : null,
  maxPrice: req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : null,
  minRating: req.query.minRating !== undefined ? Number(req.query.minRating) : null,
  availability: typeof req.query.availability === 'string' ? (req.query.availability as any) : undefined,
  sortBy: typeof req.query.sortBy === 'string' ? (req.query.sortBy as any) : typeof req.query.sort === 'string' ? (req.query.sort as any) : undefined,
  page: req.query.page !== undefined ? Number(req.query.page) : 1,
  limit: req.query.limit !== undefined ? Number(req.query.limit) : 24,
  userId: req.user?.id || null,
  sessionId: typeof req.headers['x-search-session'] === 'string' ? req.headers['x-search-session'] : null,
  trackAnalytics: String(req.query.track ?? 'true').toLowerCase() !== 'false',
});

export const createSearchController = (
  deps: SearchControllerDependencies,
): SearchController => ({
  searchProducts: async (req, res, next) => {
    try {
      const result = await deps.searchProducts(extractSearchQueryFromReq(req));
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getSuggestions: async (req, res, next) => {
    try {
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = Number(req.query.limit) || 10;
      const result = await deps.getSearchSuggestions({
        query,
        userId: req.user?.id || null,
        limit,
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getFacets: async (req, res, next) => {
    try {
      const facets = await deps.getSearchFacets(extractSearchQueryFromReq(req));
      res.status(200).json({ success: true, data: facets });
    } catch (err) {
      next(err);
    }
  },

  getTrending: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 8;
      const trending = await deps.getTrendingSearches(limit);
      res.status(200).json({ success: true, data: trending });
    } catch (err) {
      next(err);
    }
  },

  getHistory: async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 15;
      const history = await deps.getSearchHistory(req.user?.id || '', limit);
      res.status(200).json({ success: true, data: history });
    } catch (err) {
      next(err);
    }
  },

  recordHistory: async (req, res, next) => {
    try {
      const result = await deps.recordSearchQuery({
        userId: req.user?.id || null,
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : null,
        query: String(req.body?.query || ''),
        filters: req.body?.filters,
        sortBy: req.body?.sortBy,
        resultsCount: req.body?.resultsCount,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  mergeHistory: async (req, res, next) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const merged = await deps.mergeGuestSearchHistory({
        userId: req.user?.id || '',
        items,
      });
      res.status(200).json({ success: true, data: merged });
    } catch (err) {
      next(err);
    }
  },

  deleteHistoryItem: async (req, res, next) => {
    try {
      const result = await deps.deleteSearchHistoryItem(
        req.user?.id || '',
        String(req.params.id),
      );
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  clearHistory: async (req, res, next) => {
    try {
      const result = await deps.clearSearchHistory(req.user?.id || '');
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  recordClick: async (req, res, next) => {
    try {
      const result = await deps.recordSearchClick({
        eventId: req.body?.eventId || null,
        userId: req.user?.id || null,
        query: req.body?.query,
        productId: String(req.body?.productId || ''),
        position: req.body?.position,
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  getAdminAnalytics: async (req, res, next) => {
    try {
      const days = Number(req.query.days) || 30;
      const summary = await deps.getSearchAnalyticsSummary(days);
      res.status(200).json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  },
});
