import type { SupabaseClient } from '@supabase/supabase-js';
import type { EngagementRepository } from '../../application/ports/EngagementRepository.js';
import {
  computeDiscountPercent,
  computeEffectivePrice,
  type EngagementProductSnapshot,
  type FrequentlyBoughtTogetherProduct,
  type ProductAlertStatusSummary,
  type ProductAlertSubscription,
  type ProductAlertType,
  type RecentlyViewedItem,
  type RecommendedProduct,
  type RelatedProduct,
  type WishlistItem,
} from '../../domain/entities/EngagementTypes.js';
import { AppError } from '../../../../shared/errors/AppError.js';

const PRODUCT_SELECT =
  'id, name, description, price, discount_price, image_url, category, brand, quantity, reserved_quantity, available_quantity, low_stock_threshold, availability, average_rating, review_count, is_deleted, shop_id, shop:shops(id, name, is_active)';

const mapProductSnapshot = (row: any): EngagementProductSnapshot => {
  const quantity = Number(row.quantity ?? 0);
  const reservedQuantity = Number(row.reserved_quantity ?? 0);
  const availableQuantity =
    row.available_quantity !== undefined && row.available_quantity !== null
      ? Number(row.available_quantity)
      : Math.max(0, quantity - reservedQuantity);
  const price = Number(row.price ?? 0);
  const discountPrice = row.discount_price != null ? Number(row.discount_price) : null;
  const shopRow = Array.isArray(row.shop) ? row.shop[0] : row.shop;

  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    price,
    discount_price: discountPrice,
    effectivePrice: computeEffectivePrice(price, discountPrice),
    image_url: row.image_url ?? null,
    category: row.category ?? null,
    brand: row.brand ?? null,
    quantity,
    reserved_quantity: reservedQuantity,
    available_quantity: availableQuantity,
    low_stock_threshold: Number(row.low_stock_threshold ?? 5),
    availability:
      row.availability === 'Out of Stock' || availableQuantity <= 0
        ? 'Out of Stock'
        : 'In Stock',
    average_rating: Number(row.average_rating ?? 0),
    review_count: Number(row.review_count ?? 0),
    shop_id: row.shop_id ?? null,
    shop: shopRow
      ? {
          id: shopRow.id,
          name: shopRow.name ?? null,
        }
      : null,
  };
};

const isActiveRowProduct = (row: any): boolean => {
  if (!row || row.is_deleted === true) return false;
  const shopRow = Array.isArray(row.shop) ? row.shop[0] : row.shop;
  if (shopRow && shopRow.is_active === false) return false;
  return true;
};

const mapWishlistRow = (row: any): WishlistItem | null => {
  const productRow = Array.isArray(row.product) ? row.product[0] : row.product;
  if (!isActiveRowProduct(productRow)) return null;

  const product = mapProductSnapshot(productRow);
  const addedPrice = Number(row.added_price ?? product.effectivePrice);
  const rawDrop =
    addedPrice > 0 && product.effectivePrice > 0 && product.effectivePrice < addedPrice
      ? Math.round((addedPrice - product.effectivePrice) * 100) / 100
      : 0;

  return {
    id: row.id,
    userId: row.user_id,
    productId: row.product_id,
    addedPrice,
    notifyPriceDrop: Boolean(row.notify_price_drop),
    notifyBackInStock: Boolean(row.notify_back_in_stock),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    priceDropAmount: rawDrop,
    priceDropPercent: computeDiscountPercent(addedPrice, product.effectivePrice),
    product,
  };
};

const mapAlertRow = (row: any): ProductAlertSubscription => {
  const productRow = Array.isArray(row.product) ? row.product[0] : row.product;
  const product = isActiveRowProduct(productRow) ? mapProductSnapshot(productRow) : null;

  return {
    id: row.id,
    userId: row.user_id,
    productId: row.product_id,
    alertType: row.alert_type,
    targetPrice: row.target_price != null ? Number(row.target_price) : null,
    baselinePrice: row.baseline_price != null ? Number(row.baseline_price) : null,
    status: row.status,
    lastNotifiedAt: row.last_notified_at ?? null,
    lastNotifiedPrice:
      row.last_notified_price != null ? Number(row.last_notified_price) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    product,
  };
};

export const createSupabaseEngagementRepository = (
  supabase: SupabaseClient,
): EngagementRepository => {
  const findActiveProductSnapshot = async (
    productId: string,
  ): Promise<EngagementProductSnapshot | null> => {
    const { data, error } = await supabase
      .from('products')
      .select(PRODUCT_SELECT)
      .eq('id', productId)
      .eq('is_deleted', false)
      .maybeSingle();

    if (error) {
      throw new AppError(`Failed to load product: ${error.message}`, 500);
    }
    if (!data || !isActiveRowProduct(data)) return null;
    return mapProductSnapshot(data);
  };

  const findActiveProductSnapshotsByIds = async (
    productIds: string[],
  ): Promise<EngagementProductSnapshot[]> => {
    if (productIds.length === 0) return [];
    const { data, error } = await supabase
      .from('products')
      .select(PRODUCT_SELECT)
      .in('id', productIds)
      .eq('is_deleted', false);

    if (error) {
      throw new AppError(`Failed to load products: ${error.message}`, 500);
    }

    return (data || []).filter(isActiveRowProduct).map(mapProductSnapshot);
  };

  const findWishlistItem = async (
    userId: string,
    productId: string,
  ): Promise<WishlistItem | null> => {
    const { data, error } = await supabase
      .from('wishlist_items')
      .select(`*, product:products(${PRODUCT_SELECT})`)
      .eq('user_id', userId)
      .eq('product_id', productId)
      .maybeSingle();

    if (error) {
      throw new AppError(`Failed to check wishlist item: ${error.message}`, 500);
    }
    if (!data) return null;
    return mapWishlistRow(data);
  };

  const getRecentlyViewed = async (
    userId: string,
    limit = 16,
  ): Promise<RecentlyViewedItem[]> => {
    const { data, error } = await supabase
      .from('recently_viewed_products')
      .select(`id, user_id, product_id, view_count, viewed_at, product:products(${PRODUCT_SELECT})`)
      .eq('user_id', userId)
      .order('viewed_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new AppError(`Failed to fetch recently viewed products: ${error.message}`, 500);
    }

    const items: RecentlyViewedItem[] = [];
    for (const row of data || []) {
      const productRow = Array.isArray(row.product) ? row.product[0] : row.product;
      if (!isActiveRowProduct(productRow)) continue;
      items.push({
        id: row.id,
        userId: row.user_id,
        productId: row.product_id,
        viewCount: Number(row.view_count ?? 1),
        viewedAt: row.viewed_at,
        product: mapProductSnapshot(productRow),
      });
    }
    return items;
  };

  return {
    findActiveProductSnapshot,
    findActiveProductSnapshotsByIds,
    findWishlistItem,
    getRecentlyViewed,

    async getWishlistByUser(userId: string): Promise<WishlistItem[]> {
      const { data, error } = await supabase
        .from('wishlist_items')
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new AppError(`Failed to fetch wishlist: ${error.message}`, 500);
      }

      return (data || [])
        .map(mapWishlistRow)
        .filter((item): item is WishlistItem => item !== null);
    },

    async getWishlistProductIds(userId: string): Promise<string[]> {
      const { data, error } = await supabase
        .from('wishlist_items')
        .select('product_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new AppError(`Failed to fetch wishlist IDs: ${error.message}`, 500);
      }

      return (data || []).map((row: any) => row.product_id).filter(Boolean);
    },

    async upsertWishlistItem(params): Promise<WishlistItem> {
      const { data, error } = await supabase
        .from('wishlist_items')
        .upsert(
          {
            user_id: params.userId,
            product_id: params.productId,
            added_price: params.addedPrice,
            notify_price_drop: params.notifyPriceDrop,
            notify_back_in_stock: params.notifyBackInStock,
          },
          { onConflict: 'user_id,product_id' },
        )
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .single();

      if (error || !data) {
        throw new AppError(
          `Failed to save wishlist item: ${error?.message || 'Unknown error'}`,
          500,
        );
      }

      const mapped = mapWishlistRow(data);
      if (!mapped) {
        throw new AppError('Product unavailable after saving wishlist item', 404);
      }
      return mapped;
    },

    async updateWishlistPreferences(params): Promise<WishlistItem | null> {
      const updatePayload: Record<string, unknown> = {};
      if (params.notifyPriceDrop !== undefined) {
        updatePayload.notify_price_drop = params.notifyPriceDrop;
      }
      if (params.notifyBackInStock !== undefined) {
        updatePayload.notify_back_in_stock = params.notifyBackInStock;
      }

      const { data, error } = await supabase
        .from('wishlist_items')
        .update(updatePayload)
        .eq('user_id', params.userId)
        .eq('product_id', params.productId)
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .maybeSingle();

      if (error) {
        throw new AppError(`Failed to update wishlist preferences: ${error.message}`, 500);
      }
      if (!data) return null;
      return mapWishlistRow(data);
    },

    async removeWishlistItem(userId: string, productId: string): Promise<boolean> {
      const { data, error } = await supabase
        .from('wishlist_items')
        .delete()
        .eq('user_id', userId)
        .eq('product_id', productId)
        .select('id');

      if (error) {
        throw new AppError(`Failed to remove wishlist item: ${error.message}`, 500);
      }
      return Array.isArray(data) && data.length > 0;
    },

    async recordProductView(
      userId: string,
      productId: string,
      maxItems = 30,
    ): Promise<void> {
      const { error } = await supabase.rpc('record_product_view_atomic', {
        p_user_id: userId,
        p_product_id: productId,
        p_max_items: maxItems,
      });

      if (error) {
        throw new AppError(`Failed to record product view: ${error.message}`, 500);
      }
    },

    async mergeGuestProductViews(
      userId: string,
      entries: Array<{ productId: string; viewedAt?: string }>,
      maxItems = 30,
    ): Promise<void> {
      if (entries.length === 0) return;

      const sorted = [...entries].sort((a, b) => {
        const ta = a.viewedAt ? Date.parse(a.viewedAt) : 0;
        const tb = b.viewedAt ? Date.parse(b.viewedAt) : 0;
        return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      });

      const validProducts = await findActiveProductSnapshotsByIds(
        sorted.map((item) => item.productId),
      );
      const validIds = new Set(validProducts.map((p) => p.id));

      for (const entry of sorted) {
        if (!validIds.has(entry.productId)) continue;
        await supabase.rpc('record_product_view_atomic', {
          p_user_id: userId,
          p_product_id: entry.productId,
          p_max_items: maxItems,
        });
      }
    },

    async removeRecentlyViewedItem(
      userId: string,
      productId: string,
    ): Promise<boolean> {
      const { data, error } = await supabase
        .from('recently_viewed_products')
        .delete()
        .eq('user_id', userId)
        .eq('product_id', productId)
        .select('id');

      if (error) {
        throw new AppError(`Failed to remove recently viewed item: ${error.message}`, 500);
      }
      return Array.isArray(data) && data.length > 0;
    },

    async clearRecentlyViewed(userId: string): Promise<void> {
      const { error } = await supabase
        .from('recently_viewed_products')
        .delete()
        .eq('user_id', userId);

      if (error) {
        throw new AppError(`Failed to clear recently viewed products: ${error.message}`, 500);
      }
    },

    async upsertProductAlertSubscription(params): Promise<ProductAlertSubscription> {
      const { data: existing, error: findErr } = await supabase
        .from('product_alert_subscriptions')
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .eq('user_id', params.userId)
        .eq('product_id', params.productId)
        .eq('alert_type', params.alertType)
        .eq('status', 'active')
        .maybeSingle();

      if (findErr) {
        throw new AppError(`Failed to query product alert: ${findErr.message}`, 500);
      }

      if (existing) {
        const { data: updated, error: updateErr } = await supabase
          .from('product_alert_subscriptions')
          .update({
            target_price: params.targetPrice,
            baseline_price: params.baselinePrice,
          })
          .eq('id', existing.id)
          .select(`*, product:products(${PRODUCT_SELECT})`)
          .single();

        if (updateErr || !updated) {
          throw new AppError(
            `Failed to update product alert: ${updateErr?.message || 'Unknown error'}`,
            500,
          );
        }
        return mapAlertRow(updated);
      }

      const { data: created, error: insertErr } = await supabase
        .from('product_alert_subscriptions')
        .insert({
          user_id: params.userId,
          product_id: params.productId,
          alert_type: params.alertType,
          target_price: params.targetPrice,
          baseline_price: params.baselinePrice,
          status: 'active',
        })
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .single();

      if (insertErr || !created) {
        throw new AppError(
          `Failed to create product alert subscription: ${insertErr?.message || 'Unknown error'}`,
          500,
        );
      }
      return mapAlertRow(created);
    },

    async cancelProductAlertSubscription(
      userId: string,
      productId: string,
      alertType: ProductAlertType,
    ): Promise<boolean> {
      const { data, error } = await supabase
        .from('product_alert_subscriptions')
        .update({ status: 'cancelled' })
        .eq('user_id', userId)
        .eq('product_id', productId)
        .eq('alert_type', alertType)
        .eq('status', 'active')
        .select('id');

      if (error) {
        throw new AppError(`Failed to cancel product alert: ${error.message}`, 500);
      }
      return Array.isArray(data) && data.length > 0;
    },

    async getUserAlertSubscriptions(
      userId: string,
    ): Promise<ProductAlertSubscription[]> {
      const { data, error } = await supabase
        .from('product_alert_subscriptions')
        .select(`*, product:products(${PRODUCT_SELECT})`)
        .eq('user_id', userId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        throw new AppError(`Failed to fetch alert subscriptions: ${error.message}`, 500);
      }
      return (data || []).map(mapAlertRow);
    },

    async getProductAlertStatus(
      userId: string,
      productId: string,
    ): Promise<ProductAlertStatusSummary> {
      const { data, error } = await supabase
        .from('product_alert_subscriptions')
        .select('*')
        .eq('user_id', userId)
        .eq('product_id', productId)
        .eq('status', 'active');

      if (error) {
        throw new AppError(`Failed to check product alert status: ${error.message}`, 500);
      }

      const mapped = (data || []).map(mapAlertRow);
      const backInStockSub =
        mapped.find((item) => item.alertType === 'back_in_stock') ?? null;
      const priceDropSub =
        mapped.find((item) => item.alertType === 'price_drop') ?? null;

      return {
        productId,
        backInStockSubscribed: Boolean(backInStockSub),
        backInStockSubscription: backInStockSub,
        priceDropSubscribed: Boolean(priceDropSub),
        priceDropSubscription: priceDropSub,
      };
    },

    async getRelatedProducts(productId: string, limit = 8): Promise<RelatedProduct[]> {
      const { data, error } = await supabase.rpc('get_related_products', {
        p_product_id: productId,
        p_limit: limit,
      });

      if (error) {
        throw new AppError(`Failed to fetch related products: ${error.message}`, 500);
      }

      const rows = Array.isArray(data) ? data : [];
      return rows.map((row: any) => ({
        ...mapProductSnapshot(row),
        relationReason: row.relationReason || 'same_category',
        score: Number(row.score ?? 0),
      }));
    },

    async getRecommendedProducts(params): Promise<RecommendedProduct[]> {
      const { data, error } = await supabase.rpc('get_recommended_products', {
        p_user_id: params.userId || null,
        p_recent_product_ids: params.recentProductIds || [],
        p_exclude_product_ids: params.excludeProductIds || [],
        p_limit: params.limit ?? 12,
      });

      if (error) {
        throw new AppError(`Failed to fetch recommendations: ${error.message}`, 500);
      }

      const rows = Array.isArray(data) ? data : [];
      return rows.map((row: any) => ({
        ...mapProductSnapshot(row),
        recommendationReason: row.recommendationReason || 'top_rated',
        score: Number(row.score ?? 0),
      }));
    },

    async getFrequentlyBoughtTogether(
      productId: string,
      limit = 4,
    ): Promise<FrequentlyBoughtTogetherProduct[]> {
      const { data, error } = await supabase.rpc('get_frequently_bought_together', {
        p_product_id: productId,
        p_limit: limit,
      });

      if (error) {
        throw new AppError(
          `Failed to fetch frequently bought together products: ${error.message}`,
          500,
        );
      }

      const rows = Array.isArray(data) ? data : [];
      return rows.map((row: any) => ({
        ...mapProductSnapshot(row),
        coPurchaseCount: Number(row.coPurchaseCount ?? 0),
        confidenceScore: Number(row.confidenceScore ?? 0),
        isComplementaryFallback: Boolean(row.isComplementaryFallback),
      }));
    },
  };
};
