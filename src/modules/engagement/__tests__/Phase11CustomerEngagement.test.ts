import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDiscountPercent,
  computeEffectivePrice,
  sanitizeUuidList,
  validateAlertType,
  validateTargetPrice,
  type EngagementProductSnapshot,
} from '../domain/entities/EngagementTypes.js';
import {
  createAddToWishlist,
  createToggleWishlist,
  createUpdateWishlistPreferences,
} from '../application/use-cases/WishlistUseCases.js';
import {
  createHydrateGuestRecentlyViewed,
  createMergeGuestRecentlyViewed,
  createRecordProductView,
} from '../application/use-cases/RecentlyViewedUseCases.js';
import {
  createSubscribeProductAlert,
  createUnsubscribeProductAlert,
} from '../application/use-cases/ProductAlertUseCases.js';
import {
  createGetProductRecommendations,
  createGetRelatedProducts,
} from '../application/use-cases/DiscoveryUseCases.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';
import { createNotificationOrchestrator } from '../../notifications/application/services/NotificationOrchestrator.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../notifications/domain/events/NotificationEvents.js';

const PROD_1 = '11111111-1111-4111-8111-111111111111';
const PROD_2 = '22222222-2222-4222-8222-222222222222';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const makeProduct = (
  overrides: Partial<EngagementProductSnapshot> = {},
): EngagementProductSnapshot => ({
  id: PROD_1,
  name: 'Wireless Earbuds Pro',
  description: 'ANC wireless earbuds',
  price: 2999,
  discount_price: 2499,
  effectivePrice: 2499,
  image_url: 'https://cdn.example.com/earbuds.jpg',
  category: 'Electronics',
  brand: 'SoundCore',
  quantity: 12,
  reserved_quantity: 2,
  available_quantity: 10,
  low_stock_threshold: 5,
  availability: 'In Stock',
  average_rating: 4.5,
  review_count: 14,
  shop_id: '33333333-3333-4333-8333-333333333333',
  shop: { id: '33333333-3333-4333-8333-333333333333', name: 'TechHub' },
  ...overrides,
});

describe('Phase 11: Customer Engagement', () => {
  it('validates domain pricing, targetPrice, alertType, and UUID list sanitization', () => {
    assert.equal(computeEffectivePrice(1000, 799), 799);
    assert.equal(computeEffectivePrice(1000, 0), 1000);
    assert.equal(computeEffectivePrice(1000, 1200), 1000);
    assert.equal(computeDiscountPercent(1000, 750), 25);
    assert.equal(computeDiscountPercent(1000, 1000), 0);

    assert.equal(validateAlertType('back_in_stock'), 'back_in_stock');
    assert.equal(validateAlertType('price_drop'), 'price_drop');
    assert.throws(() => validateAlertType('invalid'), ValidationError);

    assert.equal(validateTargetPrice(null, 2499), null);
    assert.equal(validateTargetPrice(1999.5, 2499), 1999.5);
    assert.throws(() => validateTargetPrice(2499, 2499), ValidationError);
    assert.throws(() => validateTargetPrice(-10, 2499), ValidationError);

    const sanitized = sanitizeUuidList([PROD_1, 'not-a-uuid', PROD_1, PROD_2], 10);
    assert.deepEqual(sanitized, [PROD_1, PROD_2]);
  });

  it('handles Wishlist add, toggle, preference updates, and guards', async () => {
    const wishlistMap = new Map<string, any>();
    const prod = makeProduct();

    const repo: any = {
      findActiveProductSnapshot: async (id: string) => (id === PROD_1 ? prod : null),
      findWishlistItem: async (userId: string, productId: string) =>
        wishlistMap.get(`${userId}:${productId}`) ?? null,
      upsertWishlistItem: async (params: any) => {
        const item = {
          id: 'w-1',
          ...params,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          priceDropAmount: 0,
          priceDropPercent: 0,
          product: prod,
        };
        wishlistMap.set(`${params.userId}:${params.productId}`, item);
        return item;
      },
      updateWishlistPreferences: async (params: any) => {
        const existing = wishlistMap.get(`${params.userId}:${params.productId}`);
        if (!existing) return null;
        const next = {
          ...existing,
          notifyPriceDrop: params.notifyPriceDrop ?? existing.notifyPriceDrop,
          notifyBackInStock: params.notifyBackInStock ?? existing.notifyBackInStock,
        };
        wishlistMap.set(`${params.userId}:${params.productId}`, next);
        return next;
      },
      removeWishlistItem: async (userId: string, productId: string) =>
        wishlistMap.delete(`${userId}:${productId}`),
    };

    const addToWishlist = createAddToWishlist(repo);
    const toggleWishlist = createToggleWishlist(repo);
    const updatePrefs = createUpdateWishlistPreferences(repo);

    await assert.rejects(
      () => addToWishlist({ userId: '', productId: PROD_1 }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => addToWishlist({ userId: USER_1, productId: PROD_2 }),
      NotFoundError,
    );

    const added = await addToWishlist({ userId: USER_1, productId: PROD_1 });
    assert.equal(added.addedPrice, 2499);
    assert.equal(added.notifyPriceDrop, true);

    const updated = await updatePrefs({
      userId: USER_1,
      productId: PROD_1,
      notifyBackInStock: true,
    });
    assert.equal(updated.notifyBackInStock, true);

    const toggledOff = await toggleWishlist({ userId: USER_1, productId: PROD_1 });
    assert.equal(toggledOff.wishlisted, false);

    const toggledOn = await toggleWishlist({ userId: USER_1, productId: PROD_1 });
    assert.equal(toggledOn.wishlisted, true);
  });

  it('records product views, merges guest views, and hydrates guest IDs in order', async () => {
    const recorded: Array<{ userId: string; productId: string }> = [];
    const mergedBatches: any[] = [];
    const p1 = makeProduct({ id: PROD_1, name: 'First Item' });
    const p2 = makeProduct({ id: PROD_2, name: 'Second Item' });

    const repo: any = {
      findActiveProductSnapshot: async (id: string) => (id === PROD_1 ? p1 : null),
      findActiveProductSnapshotsByIds: async () => [p2, p1],
      recordProductView: async (userId: string, productId: string) => {
        recorded.push({ userId, productId });
      },
      mergeGuestProductViews: async (userId: string, entries: any[]) => {
        mergedBatches.push({ userId, entries });
      },
      getRecentlyViewed: async () => [
        { productId: PROD_2, viewCount: 1, viewedAt: '2026-12-09T10:00:00Z', product: p2 },
      ],
    };

    const recordView = createRecordProductView(repo);
    const mergeGuest = createMergeGuestRecentlyViewed(repo);
    const hydrateGuest = createHydrateGuestRecentlyViewed(repo);

    const res = await recordView({ userId: USER_1, productId: PROD_1 });
    assert.equal(res.recorded, true);
    assert.equal(recorded.length, 1);

    const merged = await mergeGuest({
      userId: USER_1,
      items: [{ productId: PROD_2 }, { productId: 'bad-id' }],
    });
    assert.equal(mergedBatches[0].entries.length, 1);
    assert.equal(merged[0].productId, PROD_2);

    const hydrated = await hydrateGuest([PROD_1, PROD_2, 'bad-id']);
    assert.deepEqual(
      hydrated.map((p) => p.id),
      [PROD_1, PROD_2],
    );
  });

  it('enforces Product Alert rules for back-in-stock and price-drop subscriptions', async () => {
    const inStockProd = makeProduct({ id: PROD_1, availability: 'In Stock', available_quantity: 5 });
    const outOfStockProd = makeProduct({
      id: PROD_2,
      availability: 'Out of Stock',
      available_quantity: 0,
      quantity: 0,
    });
    const subscriptions: any[] = [];

    const repo: any = {
      findActiveProductSnapshot: async (id: string) =>
        id === PROD_1 ? inStockProd : id === PROD_2 ? outOfStockProd : null,
      upsertProductAlertSubscription: async (params: any) => {
        const sub = {
          id: 'sub-1',
          ...params,
          status: 'active',
          lastNotifiedAt: null,
          lastNotifiedPrice: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        subscriptions.push(sub);
        return sub;
      },
      cancelProductAlertSubscription: async () => true,
    };

    const subscribe = createSubscribeProductAlert(repo);
    const unsubscribe = createUnsubscribeProductAlert(repo);

    await assert.rejects(
      () =>
        subscribe({
          userId: USER_1,
          productId: PROD_1,
          alertType: 'back_in_stock',
        }),
      ValidationError,
    );

    const stockSub = await subscribe({
      userId: USER_1,
      productId: PROD_2,
      alertType: 'back_in_stock',
    });
    assert.equal(stockSub.alertType, 'back_in_stock');
    assert.equal(stockSub.status, 'active');

    await assert.rejects(
      () =>
        subscribe({
          userId: USER_1,
          productId: PROD_1,
          alertType: 'price_drop',
          targetPrice: 2500,
        }),
      ValidationError,
    );

    const priceSub = await subscribe({
      userId: USER_1,
      productId: PROD_1,
      alertType: 'price_drop',
      targetPrice: 1999,
    });
    assert.equal(priceSub.targetPrice, 1999);

    const cancelled = await unsubscribe({
      userId: USER_1,
      productId: PROD_1,
      alertType: 'price_drop',
    });
    assert.equal(cancelled.cancelled, true);
  });

  it('sanitizes discovery parameters for related products and recommendations', async () => {
    let capturedRecParams: any = null;
    const repo: any = {
      getRelatedProducts: async (productId: string, limit: number) => [
        { ...makeProduct({ id: PROD_2 }), relationReason: 'same_category', score: 55, requestedFrom: productId, limit },
      ],
      getRecommendedProducts: async (params: any) => {
        capturedRecParams = params;
        return [{ ...makeProduct(), recommendationReason: 'based_on_activity', score: 80 }];
      },
    };

    const getRelated = createGetRelatedProducts(repo);
    const getRecommendations = createGetProductRecommendations(repo);

    const related = await getRelated(PROD_1, 50);
    assert.equal(related.length, 1);

    const recs = await getRecommendations({
      userId: USER_1,
      recentProductIds: [PROD_1, 'invalid'],
      excludeProductIds: [PROD_2],
      limit: 99,
    });
    assert.equal(recs.length, 1);
    assert.deepEqual(capturedRecParams.recentProductIds, [PROD_1]);
    assert.deepEqual(capturedRecParams.excludeProductIds, [PROD_2]);
    assert.equal(capturedRecParams.limit, 24);
  });

  it('NotificationOrchestrator dispatches multi-channel Back-in-Stock and Price-Drop alerts', async () => {
    const dispatchedNotifications: any[] = [];
    const markedNotified: any[] = [];

    const orchestrator = createNotificationOrchestrator({
      sendNotificationEmail: async () => ({
        emailLogId: 'log-1',
        status: 'sent',
      }),
      sendNotification: async (input) => {
        dispatchedNotifications.push(input);
        return {
          notification: null,
          inAppStatus: 'persisted',
          realtimeDelivered: true,
        };
      },
      frontendUrl: 'http://localhost:3000',
      dataResolver: {
        getUserContactById: async () => null,
        getAdminAlertEmails: async () => [],
        getAdminUsers: async () => [],
        getOrderContext: async () => null,
        getSellerOrderContext: async () => null,
        getShopOwnerContact: async () => null,
        getLowStockProductsByIds: async () => [],
        getBackInStockRecipients: async () => [
          { userId: USER_1, email: 'buyer@example.com', name: 'Riya', role: 'user' },
        ],
        getPriceDropRecipients: async () => [
          {
            userId: USER_1,
            email: 'buyer@example.com',
            name: 'Riya',
            role: 'user',
            targetPrice: 2100,
            source: 'both',
          },
        ],
        markProductAlertsNotified: async (params) => {
          markedNotified.push(params);
        },
      },
    });

    await orchestrator.processEvent(
      createDomainEvent(NOTIFICATION_EVENTS.PRODUCT_BACK_IN_STOCK, {
        productId: PROD_1,
        productName: 'Wireless Earbuds Pro',
        availableQuantity: 8,
        price: 2499,
      }),
    );

    await orchestrator.processEvent(
      createDomainEvent(NOTIFICATION_EVENTS.PRODUCT_PRICE_DROP, {
        productId: PROD_1,
        productName: 'Wireless Earbuds Pro',
        oldPrice: 2499,
        newPrice: 1999,
        dropAmount: 500,
        discountPercent: 20,
      }),
    );

    assert.equal(dispatchedNotifications.length, 2);
    assert.equal(dispatchedNotifications[0].category, 'alerts');
    assert.equal(dispatchedNotifications[0].email.templateName, 'engagement/back-in-stock');
    assert.equal(dispatchedNotifications[1].category, 'alerts');
    assert.equal(dispatchedNotifications[1].email.templateName, 'engagement/price-drop');

    assert.equal(markedNotified.length, 2);
    assert.equal(markedNotified[0].alertType, 'back_in_stock');
    assert.equal(markedNotified[1].alertType, 'price_drop');
    assert.equal(markedNotified[1].notifiedPrice, 1999);
  });
});
