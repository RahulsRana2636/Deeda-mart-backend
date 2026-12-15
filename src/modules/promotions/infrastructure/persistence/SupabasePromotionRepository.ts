import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreatePromotionRecord,
  PromotionListFilters,
  PromotionRepository,
  UpdatePromotionRecord,
} from '../../application/ports/PromotionRepository.js';
import type {
  CreatePromotionBulkTierInput,
  CreatePromotionProductTargetInput,
  FlashSaleProductCardDTO,
  PaginatedPromotionsDTO,
} from '../../application/dto/PromotionDTO.js';
import {
  computeBaseSellingSubtotal,
  type Promotion,
  type PromotionBulkTier,
  type PromotionProductTarget,
} from '../../domain/entities/Promotion.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';

function mapPromotionRow(
  row: any,
  extras?: {
    productTargets?: PromotionProductTarget[];
    categoryNames?: string[];
    shopIds?: string[];
    bulkTiers?: PromotionBulkTier[];
  },
): Promotion {
  const shopRel = Array.isArray(row.shop) ? row.shop[0] : row.shop;
  return {
    id: row.id,
    title: row.title,
    slug: row.slug ?? null,
    description: row.description ?? null,
    badgeText: row.badge_text ?? null,
    promoType: row.promo_type,
    scope: row.scope,
    shopId: row.shop_id ?? null,
    shopName: shopRel?.name ?? row.shop_name ?? null,
    fundedBy: row.funded_by,
    targetType: row.target_type,
    discountType: row.discount_type,
    discountValue:
      row.discount_value !== null && row.discount_value !== undefined
        ? Number(row.discount_value)
        : null,
    minOrderValue: Number(row.min_order_value || 0),
    maxDiscountAmount:
      row.max_discount_amount !== null && row.max_discount_amount !== undefined
        ? Number(row.max_discount_amount)
        : null,
    buyQuantity:
      row.buy_quantity !== null && row.buy_quantity !== undefined
        ? Number(row.buy_quantity)
        : null,
    getQuantity:
      row.get_quantity !== null && row.get_quantity !== undefined
        ? Number(row.get_quantity)
        : null,
    getDiscountPercent:
      row.get_discount_percent !== null && row.get_discount_percent !== undefined
        ? Number(row.get_discount_percent)
        : null,
    maxQtyPerUser:
      row.max_qty_per_user !== null && row.max_qty_per_user !== undefined
        ? Number(row.max_qty_per_user)
        : null,
    isStackable: Boolean(row.is_stackable),
    allowCouponStacking: row.allow_coupon_stacking !== false,
    priority: Number(row.priority ?? 100),
    startsAt: row.starts_at,
    expiresAt: row.expires_at ?? null,
    isActive: Boolean(row.is_active),
    bannerTitle: row.banner_title ?? null,
    bannerSubtitle: row.banner_subtitle ?? null,
    bannerImageUrl: row.banner_image_url ?? null,
    themeColor: row.theme_color ?? null,
    createdBy: row.created_by ?? null,
    createdByRole: row.created_by_role || 'admin',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(extras?.productTargets ? { productTargets: extras.productTargets } : {}),
    ...(extras?.categoryNames ? { categoryNames: extras.categoryNames } : {}),
    ...(extras?.shopIds ? { shopIds: extras.shopIds } : {}),
    ...(extras?.bulkTiers ? { bulkTiers: extras.bulkTiers } : {}),
  };
}

export const createSupabasePromotionRepository = (
  supabase: SupabaseClient,
): PromotionRepository => {
  const hydratePromotions = async (rows: any[]): Promise<Promotion[]> => {
    if (!rows || rows.length === 0) return [];
    const promoIds = rows.map((r) => r.id);

    const [
      { data: ppData },
      { data: pcData },
      { data: psData },
      { data: btData },
    ] = await Promise.all([
      supabase
        .from('promotion_products')
        .select('id, promotion_id, product_id, override_discount_type, override_discount_value, flash_stock_limit, flash_sold_count, product:products(id, name)')
        .in('promotion_id', promoIds),
      supabase
        .from('promotion_categories')
        .select('promotion_id, category_name')
        .in('promotion_id', promoIds),
      supabase
        .from('promotion_shops')
        .select('promotion_id, shop_id')
        .in('promotion_id', promoIds),
      supabase
        .from('promotion_bulk_tiers')
        .select('id, promotion_id, min_quantity, discount_type, discount_value')
        .in('promotion_id', promoIds)
        .order('min_quantity', { ascending: true }),
    ]);

    const ppMap = new Map<string, PromotionProductTarget[]>();
    for (const row of ppData || []) {
      const prodRel = Array.isArray((row as any).product)
        ? (row as any).product[0]
        : (row as any).product;
      const list = ppMap.get(row.promotion_id) || [];
      list.push({
        id: row.id,
        productId: row.product_id,
        productName: prodRel?.name ?? null,
        overrideDiscountType: row.override_discount_type ?? null,
        overrideDiscountValue:
          row.override_discount_value !== null && row.override_discount_value !== undefined
            ? Number(row.override_discount_value)
            : null,
        flashStockLimit:
          row.flash_stock_limit !== null && row.flash_stock_limit !== undefined
            ? Number(row.flash_stock_limit)
            : null,
        flashSoldCount: Number(row.flash_sold_count || 0),
      });
      ppMap.set(row.promotion_id, list);
    }

    const pcMap = new Map<string, string[]>();
    for (const row of pcData || []) {
      const list = pcMap.get(row.promotion_id) || [];
      list.push(row.category_name);
      pcMap.set(row.promotion_id, list);
    }

    const psMap = new Map<string, string[]>();
    for (const row of psData || []) {
      const list = psMap.get(row.promotion_id) || [];
      list.push(row.shop_id);
      psMap.set(row.promotion_id, list);
    }

    const btMap = new Map<string, PromotionBulkTier[]>();
    for (const row of btData || []) {
      const list = btMap.get(row.promotion_id) || [];
      list.push({
        id: row.id,
        minQuantity: Number(row.min_quantity),
        discountType: row.discount_type,
        discountValue: Number(row.discount_value),
      });
      btMap.set(row.promotion_id, list);
    }

    return rows.map((row) =>
      mapPromotionRow(row, {
        productTargets: ppMap.get(row.id) || [],
        categoryNames: pcMap.get(row.id) || [],
        shopIds: psMap.get(row.id) || [],
        bulkTiers: btMap.get(row.id) || [],
      }),
    );
  };

  const replaceChildren = async (
    promotionId: string,
    children: {
      productTargets?: CreatePromotionProductTargetInput[];
      categoryNames?: string[];
      shopIds?: string[];
      bulkTiers?: CreatePromotionBulkTierInput[];
    },
  ): Promise<void> => {
    if (children.productTargets !== undefined) {
      await supabase.from('promotion_products').delete().eq('promotion_id', promotionId);
      if (children.productTargets.length > 0) {
        const { error } = await supabase.from('promotion_products').insert(
          children.productTargets.map((pt) => ({
            promotion_id: promotionId,
            product_id: pt.productId,
            override_discount_type: pt.overrideDiscountType ?? null,
            override_discount_value: pt.overrideDiscountValue ?? null,
            flash_stock_limit: pt.flashStockLimit ?? null,
          })),
        );
        if (error) throw new DomainError(`Failed to save promotion products: ${error.message}`);
      }
    }

    if (children.categoryNames !== undefined) {
      await supabase.from('promotion_categories').delete().eq('promotion_id', promotionId);
      if (children.categoryNames.length > 0) {
        const { error } = await supabase.from('promotion_categories').insert(
          children.categoryNames.map((name) => ({
            promotion_id: promotionId,
            category_name: name,
          })),
        );
        if (error) throw new DomainError(`Failed to save promotion categories: ${error.message}`);
      }
    }

    if (children.shopIds !== undefined) {
      await supabase.from('promotion_shops').delete().eq('promotion_id', promotionId);
      if (children.shopIds.length > 0) {
        const { error } = await supabase.from('promotion_shops').insert(
          children.shopIds.map((shopId) => ({
            promotion_id: promotionId,
            shop_id: shopId,
          })),
        );
        if (error) throw new DomainError(`Failed to save promotion shops: ${error.message}`);
      }
    }

    if (children.bulkTiers !== undefined) {
      await supabase.from('promotion_bulk_tiers').delete().eq('promotion_id', promotionId);
      if (children.bulkTiers.length > 0) {
        const { error } = await supabase.from('promotion_bulk_tiers').insert(
          children.bulkTiers.map((bt) => ({
            promotion_id: promotionId,
            min_quantity: bt.minQuantity,
            discount_type: bt.discountType,
            discount_value: bt.discountValue,
          })),
        );
        if (error) throw new DomainError(`Failed to save bulk tiers: ${error.message}`);
      }
    }
  };

  return {
    async create(record: CreatePromotionRecord): Promise<Promotion> {
      const { data, error } = await supabase
        .from('promotions')
        .insert({
          title: record.title,
          slug: record.slug,
          description: record.description,
          badge_text: record.badgeText,
          promo_type: record.promoType,
          scope: record.scope,
          shop_id: record.shopId,
          funded_by: record.fundedBy,
          target_type: record.targetType,
          discount_type: record.discountType,
          discount_value: record.discountValue,
          min_order_value: record.minOrderValue,
          max_discount_amount: record.maxDiscountAmount,
          buy_quantity: record.buyQuantity,
          get_quantity: record.getQuantity,
          get_discount_percent: record.getDiscountPercent,
          max_qty_per_user: record.maxQtyPerUser,
          is_stackable: record.isStackable,
          allow_coupon_stacking: record.allowCouponStacking,
          priority: record.priority,
          starts_at: record.startsAt,
          expires_at: record.expiresAt,
          is_active: record.isActive,
          banner_title: record.bannerTitle,
          banner_subtitle: record.bannerSubtitle,
          banner_image_url: record.bannerImageUrl,
          theme_color: record.themeColor,
          created_by: record.createdBy,
          created_by_role: record.createdByRole,
        })
        .select('*, shop:shops(id, name)')
        .single();

      if (error || !data) {
        throw new DomainError(`Failed to create promotion: ${error?.message || 'Unknown error'}`);
      }

      await replaceChildren(data.id, {
        productTargets: record.productTargets,
        categoryNames: record.categoryNames,
        shopIds: record.shopIds,
        bulkTiers: record.bulkTiers,
      });

      const hydrated = await hydratePromotions([data]);
      return hydrated[0];
    },

    async update(promotionId: string, record: UpdatePromotionRecord): Promise<Promotion> {
      const patch: Record<string, any> = {};
      if (record.title !== undefined) patch.title = record.title;
      if (record.description !== undefined) patch.description = record.description;
      if (record.badgeText !== undefined) patch.badge_text = record.badgeText;
      if (record.targetType !== undefined) patch.target_type = record.targetType;
      if (record.discountType !== undefined) patch.discount_type = record.discountType;
      if (record.discountValue !== undefined) patch.discount_value = record.discountValue;
      if (record.minOrderValue !== undefined) patch.min_order_value = record.minOrderValue;
      if (record.maxDiscountAmount !== undefined) patch.max_discount_amount = record.maxDiscountAmount;
      if (record.buyQuantity !== undefined) patch.buy_quantity = record.buyQuantity;
      if (record.getQuantity !== undefined) patch.get_quantity = record.getQuantity;
      if (record.getDiscountPercent !== undefined) patch.get_discount_percent = record.getDiscountPercent;
      if (record.maxQtyPerUser !== undefined) patch.max_qty_per_user = record.maxQtyPerUser;
      if (record.isStackable !== undefined) patch.is_stackable = record.isStackable;
      if (record.allowCouponStacking !== undefined) patch.allow_coupon_stacking = record.allowCouponStacking;
      if (record.priority !== undefined) patch.priority = record.priority;
      if (record.startsAt !== undefined) patch.starts_at = record.startsAt;
      if (record.expiresAt !== undefined) patch.expires_at = record.expiresAt;
      if (record.isActive !== undefined) patch.is_active = record.isActive;
      if (record.bannerTitle !== undefined) patch.banner_title = record.bannerTitle;
      if (record.bannerSubtitle !== undefined) patch.banner_subtitle = record.bannerSubtitle;
      if (record.bannerImageUrl !== undefined) patch.banner_image_url = record.bannerImageUrl;
      if (record.themeColor !== undefined) patch.theme_color = record.themeColor;

      if (Object.keys(patch).length > 0) {
        const { error } = await supabase
          .from('promotions')
          .update(patch)
          .eq('id', promotionId);

        if (error) {
          throw new DomainError(`Failed to update promotion: ${error.message}`);
        }
      }

      await replaceChildren(promotionId, {
        productTargets: record.productTargets,
        categoryNames: record.categoryNames,
        shopIds: record.shopIds,
        bulkTiers: record.bulkTiers,
      });

      const updated = await this.findById(promotionId);
      if (!updated) throw new DomainError('Promotion disappeared after update');
      return updated;
    },

    async toggleStatus(promotionId: string, isActive: boolean): Promise<Promotion> {
      const { error } = await supabase
        .from('promotions')
        .update({ is_active: isActive })
        .eq('id', promotionId);

      if (error) {
        throw new DomainError(`Failed to update promotion status: ${error.message}`);
      }
      const updated = await this.findById(promotionId);
      if (!updated) throw new DomainError('Promotion not found after status toggle');
      return updated;
    },

    async delete(promotionId: string): Promise<void> {
      const { error } = await supabase.from('promotions').delete().eq('id', promotionId);
      if (error) {
        throw new DomainError(`Failed to delete promotion: ${error.message}`);
      }
    },

    async findById(promotionId: string): Promise<Promotion | null> {
      const { data, error } = await supabase
        .from('promotions')
        .select('*, shop:shops(id, name)')
        .eq('id', promotionId)
        .maybeSingle();

      if (error) throw new DomainError(`Failed to fetch promotion: ${error.message}`);
      if (!data) return null;

      const hydrated = await hydratePromotions([data]);
      return hydrated[0] ?? null;
    },

    async list(filters: PromotionListFilters): Promise<PaginatedPromotionsDTO> {
      let query = supabase
        .from('promotions')
        .select('*, shop:shops(id, name)')
        .order('created_at', { ascending: false });

      if (filters.ownerId) {
        const ownedShops = await this.getShopIdsOwnedByUser(filters.ownerId);
        if (ownedShops.length === 0) {
          return {
            promotions: [],
            summary: { total: 0, active: 0, scheduled: 0, expired: 0, inactive: 0 },
            total: 0,
            page: filters.page,
            limit: filters.limit,
            totalPages: 1,
          };
        }
        query = query.in('shop_id', ownedShops);
      }

      if (filters.promoType && filters.promoType !== 'all') {
        query = query.eq('promo_type', filters.promoType);
      }
      if (filters.scope && filters.scope !== 'all') {
        query = query.eq('scope', filters.scope);
      }
      if (filters.shopId) {
        query = query.eq('shop_id', filters.shopId);
      }
      if (filters.search && filters.search.trim()) {
        const q = filters.search.trim();
        query = query.or(`title.ilike.%${q}%,description.ilike.%${q}%`);
      }

      const { data, error } = await query;
      if (error) {
        throw new DomainError(`Failed to list promotions: ${error.message}`);
      }

      const allRows = data || [];
      const nowMs = Date.now();
      const summary = { total: allRows.length, active: 0, scheduled: 0, expired: 0, inactive: 0 };

      const classify = (r: any): 'active' | 'scheduled' | 'expired' | 'inactive' => {
        if (!r.is_active) return 'inactive';
        const startsMs = Date.parse(r.starts_at);
        const expMs = r.expires_at ? Date.parse(r.expires_at) : null;
        if (startsMs > nowMs) return 'scheduled';
        if (expMs !== null && expMs <= nowMs) return 'expired';
        return 'active';
      };

      for (const r of allRows) {
        summary[classify(r)] += 1;
      }

      const filtered =
        filters.status && filters.status !== 'all'
          ? allRows.filter((r) => classify(r) === filters.status)
          : allRows;

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / filters.limit));
      const offset = (filters.page - 1) * filters.limit;
      const pageRows = filtered.slice(offset, offset + filters.limit);

      const promotions = await hydratePromotions(pageRows);

      return {
        promotions,
        summary,
        total,
        page: filters.page,
        limit: filters.limit,
        totalPages,
      };
    },

    async findCurrentlyActivePromotions(): Promise<Promotion[]> {
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('promotions')
        .select('*, shop:shops(id, name)')
        .eq('is_active', true)
        .lte('starts_at', nowIso)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('priority', { ascending: true })
        .order('created_at', { ascending: false });

      if (error) {
        throw new DomainError(`Failed to fetch active promotions: ${error.message}`);
      }
      return hydratePromotions(data || []);
    },

    async findActiveFlashSaleProducts(): Promise<FlashSaleProductCardDTO[]> {
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('promotion_products')
        .select(`
          promotion_id,
          product_id,
          override_discount_type,
          override_discount_value,
          flash_stock_limit,
          flash_sold_count,
          promotion:promotions!inner (
            id,
            title,
            badge_text,
            promo_type,
            discount_type,
            discount_value,
            max_discount_amount,
            starts_at,
            expires_at,
            is_active
          ),
          product:products!inner (
            id,
            name,
            price,
            discount_price,
            image_url,
            shop_id,
            availability,
            is_deleted,
            shop:shops (id, name, is_active)
          )
        `)
        .eq('promotion.is_active', true)
        .eq('promotion.promo_type', 'flash_sale')
        .lte('promotion.starts_at', nowIso)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`, { foreignTable: 'promotion' })
        .eq('product.is_deleted', false);

      if (error) {
        throw new DomainError(`Failed to fetch active flash sale items: ${error.message}`);
      }

      const cards: FlashSaleProductCardDTO[] = [];
      for (const row of data || []) {
        const promo = Array.isArray((row as any).promotion)
          ? (row as any).promotion[0]
          : (row as any).promotion;
        const prod = Array.isArray((row as any).product)
          ? (row as any).product[0]
          : (row as any).product;
        const shop = prod ? (Array.isArray(prod.shop) ? prod.shop[0] : prod.shop) : null;
        if (!promo || !prod || (shop && shop.is_active === false)) continue;

        const limit =
          row.flash_stock_limit !== null && row.flash_stock_limit !== undefined
            ? Number(row.flash_stock_limit)
            : null;
        const sold = Number(row.flash_sold_count || 0);
        const remaining = limit !== null ? Math.max(0, limit - sold) : null;

        const originalPrice = Math.round(Number(prod.price || 0));
        const sellingPrice = computeBaseSellingSubtotal({
          unitPrice: originalPrice,
          discountPrice: prod.discount_price ?? null,
          quantity: 1,
        });

        const effType = row.override_discount_type || promo.discount_type;
        const effVal = Number(row.override_discount_value ?? promo.discount_value ?? 0);
        let disc = 0;
        if (effType === 'percentage') {
          disc = Math.round((sellingPrice * effVal) / 100);
          if (promo.max_discount_amount) {
            disc = Math.min(disc, Number(promo.max_discount_amount));
          }
        } else if (effType === 'fixed') {
          disc = Math.round(effVal);
        }
        const offerPrice = Math.max(0, sellingPrice - disc);
        const discountPercent =
          originalPrice > 0
            ? Math.max(0, Math.round(((originalPrice - offerPrice) / originalPrice) * 100))
            : 0;

        cards.push({
          promotionId: promo.id,
          promotionTitle: promo.title,
          badgeText: promo.badge_text || 'Flash Sale',
          expiresAt: promo.expires_at ?? null,
          flashStockLimit: limit,
          flashSoldCount: sold,
          remainingStock: remaining,
          productId: prod.id,
          productName: prod.name,
          productImageUrl: prod.image_url ?? null,
          shopId: prod.shop_id,
          shopName: shop?.name ?? null,
          originalPrice,
          sellingPrice,
          offerPrice,
          discountPercent,
        });
      }

      return cards;
    },

    async getUserPromoAppliedQuantityMap(
      userId: string,
      promotionIds: string[],
    ): Promise<Record<string, number>> {
      const result: Record<string, number> = {};
      if (promotionIds.length === 0) return result;

      const { data, error } = await supabase
        .from('promotion_redemptions')
        .select('promotion_id, product_id, quantity_applied')
        .eq('user_id', userId)
        .in('promotion_id', promotionIds)
        .in('status', ['reserved', 'redeemed']);

      if (error || !data) return result;

      for (const row of data) {
        const qty = Number(row.quantity_applied || 0);
        result[row.promotion_id] = (result[row.promotion_id] || 0) + qty;
        if (row.product_id) {
          const prodKey = `${row.promotion_id}:${row.product_id}`;
          result[prodKey] = (result[prodKey] || 0) + qty;
        }
      }
      return result;
    },

    async hasOrderPromotionsForPromotion(promotionId: string): Promise<boolean> {
      const { count, error } = await supabase
        .from('order_promotions')
        .select('id', { count: 'exact', head: true })
        .eq('promotion_id', promotionId);

      if (error) return false;
      return Number(count || 0) > 0;
    },

    async isShopOwnedByUser(shopId: string, userId: string): Promise<boolean> {
      const { data, error } = await supabase
        .from('shops')
        .select('id')
        .eq('id', shopId)
        .eq('owner_id', userId)
        .maybeSingle();

      return !error && Boolean(data);
    },

    async getShopIdsOwnedByUser(userId: string): Promise<string[]> {
      const { data, error } = await supabase
        .from('shops')
        .select('id')
        .eq('owner_id', userId);

      if (error || !data) return [];
      return data.map((s: any) => s.id);
    },

    async verifyProductsBelongToShop(productIds: string[], shopId: string): Promise<boolean> {
      const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
      if (uniqueIds.length === 0) return true;

      const { data, error } = await supabase
        .from('products')
        .select('id, shop_id')
        .in('id', uniqueIds);

      if (error || !data || data.length !== uniqueIds.length) {
        return false;
      }

      return data.every((p: any) => p.shop_id === shopId);
    },
  };
};
