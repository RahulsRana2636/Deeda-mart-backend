import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSearchQuery,
  parseStringList,
  parseUuidList,
  sanitizeSearchQueryInput,
  sanitizeSearchText,
  validateAvailabilityFilter,
  validateSortOption,
} from '../domain/entities/SearchTypes.js';
import {
  createGetSearchAnalyticsSummary,
  createGetSearchHistory,
  createGetSearchSuggestions,
  createMergeGuestSearchHistory,
  createRecordSearchClick,
  createRecordSearchQuery,
  createSearchProducts,
} from '../application/use-cases/SearchUseCases.js';
import { createGetFrequentlyBoughtTogether } from '../../engagement/application/use-cases/DiscoveryUseCases.js';
import { UnauthorizedError, ValidationError } from '../../../shared/errors/DomainErrors.js';
import type { SearchEnginePort } from '../application/ports/SearchEnginePort.js';
import type { SearchHistoryRepository } from '../application/ports/SearchHistoryRepository.js';

const PROD_1 = '11111111-1111-4111-8111-111111111111';
const PROD_2 = '22222222-2222-4222-8222-222222222222';
const CAT_1 = '33333333-3333-4333-8333-333333333333';
const SHOP_1 = '44444444-4444-4444-8444-444444444444';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EVT_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('Phase 14: Search, Discovery & Marketplace Experience', () => {
  it('sanitizes queries, validates sort/availability, and clamps pagination & price bounds', () => {
    assert.equal(sanitizeSearchText('  wireless   earbuds \n pro  '), 'wireless earbuds pro');
    assert.equal(normalizeSearchQuery('  Sony   WH-1000XM5  '), 'sony wh-1000xm5');

    assert.equal(validateSortOption(undefined, true), 'relevance');
    assert.equal(validateSortOption(undefined, false), 'popularity');
    assert.equal(validateSortOption('price_asc', false), 'price_asc');
    assert.throws(() => validateSortOption('bad_sort', false), ValidationError);

    assert.equal(validateAvailabilityFilter(undefined), 'in_stock');
    assert.equal(validateAvailabilityFilter('on_sale'), 'on_sale');
    assert.throws(() => validateAvailabilityFilter('discontinued'), ValidationError);

    assert.deepEqual(
      parseStringList(['Electronics', 'All', 'electronics', 'Fashion']),
      ['Electronics', 'Fashion'],
    );
    assert.deepEqual(
      parseUuidList([PROD_1, 'bad-id', PROD_1, PROD_2]),
      [PROD_1, PROD_2],
    );

    const sanitized = sanitizeSearchQueryInput({
      query: '  earbuds  ',
      categoryIds: [CAT_1, 'invalid'],
      shopIds: [SHOP_1],
      minPrice: 500,
      maxPrice: 3000,
      minRating: 4,
      page: -5,
      limit: 200,
      sortBy: 'popularity',
    });
    assert.equal(sanitized.query, 'earbuds');
    assert.deepEqual(sanitized.categoryIds, [CAT_1]);
    assert.deepEqual(sanitized.shopIds, [SHOP_1]);
    assert.equal(sanitized.page, 1);
    assert.equal(sanitized.limit, 48);

    assert.throws(
      () => sanitizeSearchQueryInput({ minPrice: 5000, maxPrice: 1000 }),
      ValidationError,
    );
    assert.throws(
      () => sanitizeSearchQueryInput({ minRating: 6 }),
      ValidationError,
    );
  });

  it('executes SearchProducts, enriches active offers, and logs search analytics non-blockingly', async () => {
    const recordedCalls: any[] = [];
    const searchEngine: SearchEnginePort = {
      async searchProducts(query) {
        assert.equal(query.query, 'earbuds');
        assert.equal(query.sortBy, 'popularity');
        return {
          items: [
            {
              id: PROD_1,
              name: 'Wireless Earbuds Pro',
              price: 2999,
              discount_price: 2499,
              effectivePrice: 2499,
              discountPercent: 17,
              quantity: 10,
              reserved_quantity: 0,
              available_quantity: 10,
              low_stock_threshold: 5,
              availability: 'In Stock',
              average_rating: 4.6,
              review_count: 18,
              rating: 4.6,
              numReviews: 18,
              popularity_score: 92,
              relevance_score: 12.5,
              shop_id: SHOP_1,
            },
          ],
          pagination: { total: 1, page: 1, limit: 24, totalPages: 1 },
          facets: {
            categories: [],
            brands: [],
            shops: [],
            priceRange: { min: 2499, max: 2499 },
            ratingBuckets: [],
            availabilityCounts: {
              inStock: 1,
              lowStock: 0,
              onSale: 1,
              outOfStock: 0,
              total: 1,
            },
          },
        };
      },
      async getSuggestions() {
        throw new Error('not used');
      },
      async getCatalogFacets() {
        throw new Error('not used');
      },
      async getTrendingQueries() {
        return [];
      },
    };

    const historyRepository: SearchHistoryRepository = {
      async getUserHistory() {
        return [];
      },
      async recordSearch(params) {
        recordedCalls.push(params);
        return { eventId: EVT_1 };
      },
      async mergeGuestHistory() {
        return [];
      },
      async deleteHistoryItem() {
        return true;
      },
      async clearHistory() {
        return true;
      },
      async recordClick() {
        return true;
      },
      async getAnalyticsSummary() {
        throw new Error('not used');
      },
    };

    const searchProducts = createSearchProducts({
      searchEngine,
      historyRepository,
      enrichProductsWithOffers: async (products) =>
        products.map((p) => ({
          ...p,
          active_offers: { bestOfferPrice: 2199, hasActiveOffers: true },
        })),
    });

    const result = await searchProducts({
      query: 'earbuds',
      sortBy: 'popularity',
      userId: USER_1,
      trackAnalytics: true,
    });

    assert.equal(result.items.length, 1);
    assert.equal((result.items[0] as any).active_offers.bestOfferPrice, 2199);
    assert.equal(result.analyticsEventId, EVT_1);
    assert.equal(recordedCalls.length, 1);
    assert.equal(recordedCalls[0].resultsCount, 1);
  });

  it('keeps search working even when analytics logging fails', async () => {
    const searchEngine: SearchEnginePort = {
      async searchProducts() {
        return {
          items: [],
          pagination: { total: 0, page: 1, limit: 24, totalPages: 1 },
          facets: {
            categories: [],
            brands: [],
            shops: [],
            priceRange: { min: 0, max: 0 },
            ratingBuckets: [],
            availabilityCounts: {
              inStock: 0,
              lowStock: 0,
              onSale: 0,
              outOfStock: 0,
              total: 0,
            },
          },
        };
      },
      async getSuggestions() {
        throw new Error('not used');
      },
      async getCatalogFacets() {
        throw new Error('not used');
      },
      async getTrendingQueries() {
        return [];
      },
    };

    const failingHistoryRepo: SearchHistoryRepository = {
      async getUserHistory() {
        return [];
      },
      async recordSearch() {
        throw new Error('DB timeout');
      },
      async mergeGuestHistory() {
        return [];
      },
      async deleteHistoryItem() {
        return false;
      },
      async clearHistory() {
        return false;
      },
      async recordClick() {
        return false;
      },
      async getAnalyticsSummary() {
        throw new Error('not used');
      },
    };

    const searchProducts = createSearchProducts({
      searchEngine,
      historyRepository: failingHistoryRepo,
    });

    const res = await searchProducts({ query: 'nonexistent', trackAnalytics: true });
    assert.equal(res.pagination.total, 0);
    assert.equal(res.analyticsEventId, null);
  });

  it('handles suggestions, search history auth guards, guest merge, click tracking & analytics', async () => {
    let mergedInput: any[] = [];
    let clickPayload: any = null;

    const searchEngine: SearchEnginePort = {
      async searchProducts() {
        throw new Error('not used');
      },
      async getSuggestions({ query, limit }) {
        return {
          query,
          products: [],
          categories: [{ id: CAT_1, name: 'Electronics', slug: 'electronics' }],
          brands: [],
          shops: [],
          recent: [],
          trending: [],
        };
      },
      async getCatalogFacets() {
        throw new Error('not used');
      },
      async getTrendingQueries() {
        return [];
      },
    };

    const historyRepo: SearchHistoryRepository = {
      async getUserHistory(userId, limit) {
        return [
          {
            id: EVT_1,
            userId,
            query: 'wireless mouse',
            normalizedQuery: 'wireless mouse',
            filtersSnapshot: {},
            resultsCount: 4,
            searchCount: 1,
            lastSearchedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
        ].slice(0, limit);
      },
      async recordSearch() {
        return { eventId: EVT_1 };
      },
      async mergeGuestHistory(userId, items) {
        mergedInput = items;
        return items.map((item, idx) => ({
          id: `${EVT_1}-${idx}`,
          userId,
          query: item.query,
          normalizedQuery: item.query.toLowerCase(),
          filtersSnapshot: {},
          resultsCount: 0,
          searchCount: 1,
          lastSearchedAt: item.searchedAt || new Date().toISOString(),
          createdAt: new Date().toISOString(),
        }));
      },
      async deleteHistoryItem() {
        return true;
      },
      async clearHistory() {
        return true;
      },
      async recordClick(params) {
        clickPayload = params;
        return true;
      },
      async getAnalyticsSummary(days) {
        return {
          periodDays: days ?? 30,
          totalSearches: 120,
          uniqueQueries: 42,
          zeroResultSearches: 6,
          zeroResultRate: 5,
          clickThroughCount: 72,
          clickThroughRate: 60,
          topQueries: [{ query: 'earbuds', searchCount: 25, avgResults: 8, clickCount: 19 }],
          zeroResultQueries: [
            { query: 'vr headset', missCount: 4, lastSearchedAt: new Date().toISOString() },
          ],
          dailyVolume: [],
        };
      },
    };

    const suggestions = await createGetSearchSuggestions(searchEngine)({
      query: '  elec ',
      limit: 5,
    });
    assert.equal(suggestions.query, 'elec');
    assert.equal(suggestions.categories.length, 1);

    await assert.rejects(() => createGetSearchHistory(historyRepo)('', 10), UnauthorizedError);
    const history = await createGetSearchHistory(historyRepo)(USER_1, 10);
    assert.equal(history.length, 1);

    await assert.rejects(
      () => createRecordSearchQuery(historyRepo)({ query: '   ' }),
      ValidationError,
    );

    const merged = await createMergeGuestSearchHistory(historyRepo)({
      userId: USER_1,
      items: [
        { query: '  laptop stand  ' },
        { query: '' },
      ],
    });
    assert.equal(mergedInput.length, 1);
    assert.equal(merged[0].query, 'laptop stand');

    const clickRes = await createRecordSearchClick(historyRepo)({
      eventId: EVT_1,
      query: 'earbuds',
      productId: PROD_1,
      position: 2,
    });
    assert.equal(clickRes.recorded, true);
    assert.equal(clickPayload.position, 2);

    const summary = await createGetSearchAnalyticsSummary(historyRepo)(999);
    assert.equal(summary.periodDays, 365);
    assert.equal(summary.zeroResultQueries[0].query, 'vr headset');
  });

  it('validates Frequently Bought Together productId and delegates clamped limit', async () => {
    let capturedLimit = 0;
    const engagementRepo: any = {
      async getFrequentlyBoughtTogether(productId: string, limit: number) {
        assert.equal(productId, PROD_1);
        capturedLimit = limit;
        return [
          {
            id: PROD_2,
            name: 'USB-C Charging Cable',
            price: 499,
            discount_price: 399,
            effectivePrice: 399,
            quantity: 20,
            reserved_quantity: 0,
            available_quantity: 20,
            low_stock_threshold: 5,
            availability: 'In Stock',
            average_rating: 4.5,
            review_count: 11,
            coPurchaseCount: 7,
            confidenceScore: 35,
            isComplementaryFallback: false,
          },
        ];
      },
    };

    const getFbt = createGetFrequentlyBoughtTogether(engagementRepo);
    await assert.rejects(() => getFbt('not-a-uuid', 4), ValidationError);

    const items = await getFbt(PROD_1, 20);
    assert.equal(capturedLimit, 8);
    assert.equal(items.length, 1);
    assert.equal(items[0].coPurchaseCount, 7);
  });
});
