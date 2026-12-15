import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import { isValidUuid } from '../../../engagement/domain/entities/EngagementTypes.js';

export type SearchSortOption =
  | 'relevance'
  | 'popularity'
  | 'price_asc'
  | 'price_desc'
  | 'rating_desc'
  | 'newest'
  | 'discount_desc';

export type AvailabilityFilter =
  | 'all'
  | 'in_stock'
  | 'low_stock'
  | 'on_sale'
  | 'out_of_stock';

export const VALID_SORT_OPTIONS: readonly SearchSortOption[] = [
  'relevance',
  'popularity',
  'price_asc',
  'price_desc',
  'rating_desc',
  'newest',
  'discount_desc',
] as const;

export const VALID_AVAILABILITY_FILTERS: readonly AvailabilityFilter[] = [
  'all',
  'in_stock',
  'low_stock',
  'on_sale',
  'out_of_stock',
] as const;

export interface ProductSearchQuery {
  query?: string;
  categoryIds?: string[];
  categories?: string[];
  brandIds?: string[];
  brands?: string[];
  shopIds?: string[];
  minPrice?: number | null;
  maxPrice?: number | null;
  minRating?: number | null;
  availability?: AvailabilityFilter;
  sortBy?: SearchSortOption;
  page?: number;
  limit?: number;
  userId?: string | null;
  sessionId?: string | null;
  trackAnalytics?: boolean;
}

export interface SearchProductItem {
  id: string;
  name: string;
  sku?: string | null;
  description?: string | null;
  price: number;
  discount_price?: number | null;
  effectivePrice: number;
  discountPercent: number;
  image_url?: string | null;
  category?: string | null;
  category_id?: string | null;
  brand?: string | null;
  brand_id?: string | null;
  quantity: number;
  reserved_quantity: number;
  available_quantity: number;
  low_stock_threshold: number;
  availability: 'In Stock' | 'Out of Stock';
  average_rating: number;
  review_count: number;
  rating: number;
  numReviews: number;
  popularity_score: number;
  relevance_score: number;
  shop_id?: string | null;
  shop?: {
    id: string;
    name?: string | null;
    location?: string | null;
    average_rating?: number;
    review_count?: number;
  } | null;
  active_offers?: unknown;
  created_at?: string;
}

export interface CategoryFacet {
  id: string | null;
  name: string;
  slug: string;
  count: number;
}

export interface BrandFacet {
  id: string | null;
  name: string;
  slug: string;
  isVerified: boolean;
  count: number;
}

export interface ShopFacet {
  id: string;
  name: string;
  averageRating: number;
  count: number;
}

export interface RatingBucketFacet {
  minRating: number;
  count: number;
}

export interface SearchFacets {
  categories: CategoryFacet[];
  brands: BrandFacet[];
  shops: ShopFacet[];
  priceRange: {
    min: number;
    max: number;
  };
  ratingBuckets: RatingBucketFacet[];
  availabilityCounts: {
    inStock: number;
    lowStock: number;
    onSale: number;
    outOfStock: number;
    total: number;
  };
}

export interface ProductSearchResult {
  items: SearchProductItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
  facets: SearchFacets;
  analyticsEventId?: string | null;
}

export interface SearchProductSuggestion {
  id: string;
  name: string;
  category?: string | null;
  brand?: string | null;
  image_url?: string | null;
  price: number;
  discount_price?: number | null;
  effectivePrice: number;
  average_rating: number;
}

export interface SearchSuggestionsResult {
  query: string;
  products: SearchProductSuggestion[];
  categories: Array<{ id: string; name: string; slug: string }>;
  brands: Array<{ id: string; name: string; slug: string; isVerified: boolean }>;
  shops: Array<{ id: string; name: string; category?: string | null; averageRating: number }>;
  recent: Array<{ id: string; query: string; lastSearchedAt: string }>;
  trending: Array<{ query: string; searchCount: number }>;
}

export interface SearchHistoryEntry {
  id: string;
  userId: string;
  query: string;
  normalizedQuery: string;
  filtersSnapshot: Record<string, unknown>;
  resultsCount: number;
  searchCount: number;
  lastSearchedAt: string;
  createdAt: string;
}

export interface SearchAnalyticsSummary {
  periodDays: number;
  totalSearches: number;
  uniqueQueries: number;
  zeroResultSearches: number;
  zeroResultRate: number;
  clickThroughCount: number;
  clickThroughRate: number;
  topQueries: Array<{
    query: string;
    searchCount: number;
    avgResults: number;
    clickCount: number;
  }>;
  zeroResultQueries: Array<{
    query: string;
    missCount: number;
    lastSearchedAt: string;
  }>;
  dailyVolume: Array<{
    date: string;
    searches: number;
    zeroResults: number;
    clicks: number;
  }>;
}

export const sanitizeSearchText = (value: unknown, maxLength = 120): string => {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
};

export const normalizeSearchQuery = (value: unknown): string =>
  sanitizeSearchText(value).toLowerCase();

export const validateSortOption = (
  value: unknown,
  hasQuery: boolean,
): SearchSortOption => {
  if (value === undefined || value === null || value === '') {
    return hasQuery ? 'relevance' : 'popularity';
  }
  const normalized = String(value).trim().toLowerCase() as SearchSortOption;
  if (!VALID_SORT_OPTIONS.includes(normalized)) {
    throw new ValidationError(
      `Invalid sortBy "${value}". Allowed values: ${VALID_SORT_OPTIONS.join(', ')}`,
    );
  }
  return normalized;
};

export const validateAvailabilityFilter = (value: unknown): AvailabilityFilter => {
  if (value === undefined || value === null || value === '') {
    return 'in_stock';
  }
  const normalized = String(value).trim().toLowerCase() as AvailabilityFilter;
  if (!VALID_AVAILABILITY_FILTERS.includes(normalized)) {
    throw new ValidationError(
      `Invalid availability "${value}". Allowed values: ${VALID_AVAILABILITY_FILTERS.join(', ')}`,
    );
  }
  return normalized;
};

export const parseStringList = (value: unknown, maxItems = 25): string[] => {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const cleaned = sanitizeSearchText(String(item ?? ''), 80);
    if (!cleaned || cleaned.toLowerCase() === 'all') continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
};

export const parseUuidList = (value: unknown, maxItems = 25): string[] => {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const trimmed = String(item ?? '').trim();
    if (!isValidUuid(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= maxItems) break;
  }
  return result;
};

export const parseOptionalNumber = (
  value: unknown,
  fieldName: string,
  { min = 0, max = Number.MAX_SAFE_INTEGER }: { min?: number; max?: number } = {},
): number | null => {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new ValidationError(`${fieldName} must be a finite number between ${min} and ${max}`);
  }
  return num;
};

export const sanitizeSearchQueryInput = (raw: ProductSearchQuery): Required<
  Pick<
    ProductSearchQuery,
    | 'query'
    | 'categoryIds'
    | 'categories'
    | 'brandIds'
    | 'brands'
    | 'shopIds'
    | 'availability'
    | 'sortBy'
    | 'page'
    | 'limit'
  >
> & {
  minPrice: number | null;
  maxPrice: number | null;
  minRating: number | null;
  userId: string | null;
  sessionId: string | null;
  trackAnalytics: boolean;
} => {
  const query = sanitizeSearchText(raw.query ?? '');
  const minPrice = parseOptionalNumber(raw.minPrice, 'minPrice', { min: 0 });
  const maxPrice = parseOptionalNumber(raw.maxPrice, 'maxPrice', { min: 0 });

  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new ValidationError('minPrice cannot be greater than maxPrice');
  }

  const minRating = parseOptionalNumber(raw.minRating, 'minRating', { min: 0, max: 5 });
  const page = Math.max(1, Math.floor(Number(raw.page) || 1));
  const limit = Math.max(1, Math.min(48, Math.floor(Number(raw.limit) || 24)));

  return {
    query,
    categoryIds: parseUuidList(raw.categoryIds),
    categories: parseStringList(raw.categories),
    brandIds: parseUuidList(raw.brandIds),
    brands: parseStringList(raw.brands),
    shopIds: parseUuidList(raw.shopIds),
    minPrice,
    maxPrice,
    minRating,
    availability: validateAvailabilityFilter(raw.availability),
    sortBy: validateSortOption(raw.sortBy, query.length > 0),
    page,
    limit,
    userId: raw.userId && isValidUuid(raw.userId) ? raw.userId : null,
    sessionId: raw.sessionId ? sanitizeSearchText(raw.sessionId, 100) : null,
    trackAnalytics: Boolean(raw.trackAnalytics),
  };
};
