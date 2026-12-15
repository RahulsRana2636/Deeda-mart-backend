import type { SupabaseClient } from '@supabase/supabase-js';
import type { SearchEnginePort } from '../../application/ports/SearchEnginePort.js';
import type {
  ProductSearchQuery,
  ProductSearchResult,
  SearchFacets,
  SearchProductItem,
  SearchSuggestionsResult,
} from '../../domain/entities/SearchTypes.js';
import { AppError } from '../../../../shared/errors/AppError.js';

const EMPTY_FACETS: SearchFacets = {
  categories: [],
  brands: [],
  shops: [],
  priceRange: { min: 0, max: 0 },
  ratingBuckets: [
    { minRating: 4, count: 0 },
    { minRating: 3, count: 0 },
    { minRating: 2, count: 0 },
    { minRating: 1, count: 0 },
  ],
  availabilityCounts: {
    inStock: 0,
    lowStock: 0,
    onSale: 0,
    outOfStock: 0,
    total: 0,
  },
};

const mapSearchItem = (row: any): SearchProductItem => ({
  id: row.id,
  name: row.name,
  sku: row.sku ?? null,
  description: row.description ?? null,
  price: Number(row.price ?? 0),
  discount_price: row.discount_price != null ? Number(row.discount_price) : null,
  effectivePrice: Number(row.effectivePrice ?? row.price ?? 0),
  discountPercent: Number(row.discountPercent ?? 0),
  image_url: row.image_url ?? null,
  category: row.category ?? null,
  category_id: row.category_id ?? null,
  brand: row.brand ?? null,
  brand_id: row.brand_id ?? null,
  quantity: Number(row.quantity ?? 0),
  reserved_quantity: Number(row.reserved_quantity ?? 0),
  available_quantity: Number(row.available_quantity ?? 0),
  low_stock_threshold: Number(row.low_stock_threshold ?? 5),
  availability: row.availability === 'Out of Stock' ? 'Out of Stock' : 'In Stock',
  average_rating: Number(row.average_rating ?? 0),
  review_count: Number(row.review_count ?? 0),
  rating: Number(row.rating ?? row.average_rating ?? 0),
  numReviews: Number(row.numReviews ?? row.review_count ?? 0),
  popularity_score: Number(row.popularity_score ?? 0),
  relevance_score: Number(row.relevance_score ?? 0),
  shop_id: row.shop_id ?? null,
  shop: row.shop ?? null,
  created_at: row.created_at,
});

export const createPostgresSearchEngineAdapter = (
  supabase: SupabaseClient,
): SearchEnginePort => {
  const runSearchRpc = async (query: ProductSearchQuery): Promise<ProductSearchResult> => {
    const { data, error } = await supabase.rpc('search_products_advanced', {
      p_query: query.query || null,
      p_category_ids: query.categoryIds?.length ? query.categoryIds : null,
      p_categories: query.categories?.length ? query.categories : null,
      p_brand_ids: query.brandIds?.length ? query.brandIds : null,
      p_brands: query.brands?.length ? query.brands : null,
      p_shop_ids: query.shopIds?.length ? query.shopIds : null,
      p_min_price: query.minPrice ?? null,
      p_max_price: query.maxPrice ?? null,
      p_min_rating: query.minRating ?? null,
      p_availability: query.availability || 'in_stock',
      p_sort_by: query.sortBy || (query.query ? 'relevance' : 'popularity'),
      p_page: query.page ?? 1,
      p_limit: query.limit ?? 24,
    });

    if (error) {
      throw new AppError(`Failed to execute product search: ${error.message}`, 500);
    }

    const payload = data || {};
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const pagination = payload.pagination || {
      total: 0,
      page: query.page ?? 1,
      limit: query.limit ?? 24,
      totalPages: 1,
    };
    const facets: SearchFacets = payload.facets
      ? {
          categories: Array.isArray(payload.facets.categories) ? payload.facets.categories : [],
          brands: Array.isArray(payload.facets.brands) ? payload.facets.brands : [],
          shops: Array.isArray(payload.facets.shops) ? payload.facets.shops : [],
          priceRange: payload.facets.priceRange || { min: 0, max: 0 },
          ratingBuckets: Array.isArray(payload.facets.ratingBuckets)
            ? payload.facets.ratingBuckets
            : EMPTY_FACETS.ratingBuckets,
          availabilityCounts:
            payload.facets.availabilityCounts || EMPTY_FACETS.availabilityCounts,
        }
      : EMPTY_FACETS;

    return {
      items: rawItems.map(mapSearchItem),
      pagination: {
        total: Number(pagination.total ?? 0),
        page: Number(pagination.page ?? 1),
        limit: Number(pagination.limit ?? 24),
        totalPages: Math.max(1, Number(pagination.totalPages ?? 1)),
      },
      facets,
    };
  };

  return {
    searchProducts: runSearchRpc,

    async getSuggestions({ query, userId, limit = 10 }): Promise<SearchSuggestionsResult> {
      const { data, error } = await supabase.rpc('get_search_suggestions', {
        p_query: query || '',
        p_user_id: userId || null,
        p_limit: limit,
      });

      if (error) {
        throw new AppError(`Failed to load search suggestions: ${error.message}`, 500);
      }

      const payload = data || {};
      return {
        query: String(payload.query ?? query ?? ''),
        products: Array.isArray(payload.products) ? payload.products : [],
        categories: Array.isArray(payload.categories) ? payload.categories : [],
        brands: Array.isArray(payload.brands) ? payload.brands : [],
        shops: Array.isArray(payload.shops) ? payload.shops : [],
        recent: Array.isArray(payload.recent) ? payload.recent : [],
        trending: Array.isArray(payload.trending) ? payload.trending : [],
      };
    },

    async getCatalogFacets(query?: Partial<ProductSearchQuery>): Promise<SearchFacets> {
      const res = await runSearchRpc({
        ...(query || {}),
        page: 1,
        limit: 1,
      });
      return res.facets;
    },

    async getTrendingQueries(limit = 8): Promise<Array<{ query: string; searchCount: number }>> {
      const suggestions = await this.getSuggestions({ query: '', userId: null, limit });
      return suggestions.trending.slice(0, limit);
    },
  };
};
