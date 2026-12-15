import type { SearchEnginePort } from '../ports/SearchEnginePort.js';
import type { SearchHistoryRepository } from '../ports/SearchHistoryRepository.js';
import {
  sanitizeSearchQueryInput,
  sanitizeSearchText,
  type ProductSearchQuery,
  type ProductSearchResult,
  type SearchAnalyticsSummary,
  type SearchFacets,
  type SearchHistoryEntry,
  type SearchSuggestionsResult,
} from '../../domain/entities/SearchTypes.js';
import { assertValidUuid } from '../../../engagement/domain/entities/EngagementTypes.js';
import { UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type EnrichProductsWithOffersFn = <
  T extends {
    id: string;
    shop_id?: string;
    shopId?: string;
    category?: string | null;
    price: number;
    discount_price?: number | null;
  },
>(
  products: T[],
) => Promise<any[]>;

export interface SearchProductsDependencies {
  searchEngine: SearchEnginePort;
  historyRepository: SearchHistoryRepository;
  enrichProductsWithOffers?: EnrichProductsWithOffersFn;
}

export const createSearchProducts =
  ({
    searchEngine,
    historyRepository,
    enrichProductsWithOffers,
  }: SearchProductsDependencies) =>
  async (rawQuery: ProductSearchQuery): Promise<ProductSearchResult> => {
    const query = sanitizeSearchQueryInput(rawQuery);
    const result = await searchEngine.searchProducts(query);

    let items = result.items;
    if (enrichProductsWithOffers && items.length > 0) {
      try {
        items = await enrichProductsWithOffers(
          items.map((item) => ({
            ...item,
            shop_id: item.shop_id ?? undefined,
          })),
        );
      } catch {
        // Non-blocking: search results remain available even if offer enrichment fails
      }
    }

    let analyticsEventId: string | null = null;
    const hasActiveFilter =
      query.query.length > 0 ||
      query.categories.length > 0 ||
      query.categoryIds.length > 0 ||
      query.brands.length > 0 ||
      query.brandIds.length > 0 ||
      query.shopIds.length > 0;

    if (query.trackAnalytics && hasActiveFilter && query.page === 1) {
      try {
        const logged = await historyRepository.recordSearch({
          userId: query.userId,
          sessionId: query.sessionId,
          query: query.query,
          filters: {
            categories: query.categories,
            categoryIds: query.categoryIds,
            brands: query.brands,
            brandIds: query.brandIds,
            shopIds: query.shopIds,
            minPrice: query.minPrice,
            maxPrice: query.maxPrice,
            minRating: query.minRating,
            availability: query.availability,
          },
          sortBy: query.sortBy,
          resultsCount: result.pagination.total,
        });
        analyticsEventId = logged.eventId;
      } catch {
        // Never fail a customer search request because analytics logging failed
      }
    }

    return {
      ...result,
      items,
      analyticsEventId,
    };
  };

export const createGetSearchSuggestions =
  (searchEngine: SearchEnginePort) =>
  async (params: {
    query?: string;
    userId?: string | null;
    limit?: number;
  }): Promise<SearchSuggestionsResult> => {
    const cleanQuery = sanitizeSearchText(params.query ?? '', 80);
    const safeLimit = Math.max(1, Math.min(20, Number(params.limit) || 10));
    return searchEngine.getSuggestions({
      query: cleanQuery,
      userId: params.userId || null,
      limit: safeLimit,
    });
  };

export const createGetSearchFacets =
  (searchEngine: SearchEnginePort) =>
  async (rawQuery?: Partial<ProductSearchQuery>): Promise<SearchFacets> => {
    const clean = sanitizeSearchQueryInput({
      ...(rawQuery || {}),
      page: 1,
      limit: 1,
      trackAnalytics: false,
    });
    return searchEngine.getCatalogFacets(clean);
  };

export const createGetTrendingSearches =
  (searchEngine: SearchEnginePort) =>
  async (limit = 8): Promise<Array<{ query: string; searchCount: number }>> => {
    const safeLimit = Math.max(1, Math.min(20, Number(limit) || 8));
    return searchEngine.getTrendingQueries(safeLimit);
  };

export const createGetSearchHistory =
  (historyRepository: SearchHistoryRepository) =>
  async (userId: string, limit = 15): Promise<SearchHistoryEntry[]> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    return historyRepository.getUserHistory(assertValidUuid(userId, 'userId'), safeLimit);
  };

export const createRecordSearchQuery =
  (historyRepository: SearchHistoryRepository) =>
  async (params: {
    userId?: string | null;
    sessionId?: string | null;
    query: string;
    filters?: Record<string, unknown>;
    sortBy?: string;
    resultsCount?: number;
  }): Promise<{ eventId: string | null }> => {
    const cleanQuery = sanitizeSearchText(params.query, 120);
    if (!cleanQuery) {
      throw new ValidationError('Search query is required');
    }
    return historyRepository.recordSearch({
      userId: params.userId || null,
      sessionId: params.sessionId ? sanitizeSearchText(params.sessionId, 100) : null,
      query: cleanQuery,
      filters: params.filters || {},
      sortBy: params.sortBy || 'relevance',
      resultsCount: Math.max(0, Number(params.resultsCount) || 0),
    });
  };

export const createMergeGuestSearchHistory =
  (historyRepository: SearchHistoryRepository) =>
  async (params: {
    userId: string;
    items: Array<{ query: string; searchedAt?: string }>;
  }): Promise<SearchHistoryEntry[]> => {
    if (!params.userId) throw new UnauthorizedError('Authentication required');
    const validUserId = assertValidUuid(params.userId, 'userId');
    const sanitizedItems = (Array.isArray(params.items) ? params.items : [])
      .map((item) => ({
        query: sanitizeSearchText(item?.query, 120),
        searchedAt: typeof item?.searchedAt === 'string' ? item.searchedAt : undefined,
      }))
      .filter((item) => item.query.length > 0)
      .slice(0, 25);

    return historyRepository.mergeGuestHistory(validUserId, sanitizedItems);
  };

export const createDeleteSearchHistoryItem =
  (historyRepository: SearchHistoryRepository) =>
  async (userId: string, historyId: string): Promise<{ deleted: boolean }> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const deleted = await historyRepository.deleteHistoryItem(
      assertValidUuid(userId, 'userId'),
      assertValidUuid(historyId, 'historyId'),
    );
    return { deleted };
  };

export const createClearSearchHistory =
  (historyRepository: SearchHistoryRepository) =>
  async (userId: string): Promise<{ cleared: boolean }> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const cleared = await historyRepository.clearHistory(assertValidUuid(userId, 'userId'));
    return { cleared };
  };

export const createRecordSearchClick =
  (historyRepository: SearchHistoryRepository) =>
  async (params: {
    eventId?: string | null;
    userId?: string | null;
    query?: string;
    productId: string;
    position?: number;
  }): Promise<{ recorded: boolean }> => {
    const productId = assertValidUuid(params.productId, 'productId');
    const eventId = params.eventId ? assertValidUuid(params.eventId, 'eventId') : null;
    const position = Math.max(1, Math.floor(Number(params.position) || 1));
    const recorded = await historyRepository.recordClick({
      eventId,
      userId: params.userId || null,
      query: sanitizeSearchText(params.query ?? '', 120),
      productId,
      position,
    });
    return { recorded };
  };

export const createGetSearchAnalyticsSummary =
  (historyRepository: SearchHistoryRepository) =>
  async (days = 30): Promise<SearchAnalyticsSummary> => {
    const safeDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
    return historyRepository.getAnalyticsSummary(safeDays);
  };
