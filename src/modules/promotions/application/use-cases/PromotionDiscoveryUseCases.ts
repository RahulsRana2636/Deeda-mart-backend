import type { PromotionRepository } from '../ports/PromotionRepository.js';
import type {
  ActiveDealsOverviewDTO,
  AppliedPromotionsPreviewDTO,
  ProductOffersResponseDTO,
} from '../dto/PromotionDTO.js';
import {
  computeProductActiveOfferSummary,
  doesPromotionMatchItem,
  evaluateCartPromotions,
  type ProductActiveOfferSummary,
  type Promotion,
  type PromotionCartItemInput,
} from '../../domain/entities/Promotion.js';

export const createGetActiveDealsOverview = (promotionRepository: PromotionRepository) => {
  return async (): Promise<ActiveDealsOverviewDTO> => {
    const [activePromotions, flashCards] = await Promise.all([
      promotionRepository.findCurrentlyActivePromotions(),
      promotionRepository.findActiveFlashSaleProducts(),
    ]);

    const flashSalesPromos = activePromotions.filter((p) => p.promoType === 'flash_sale');
    const flashSales = flashSalesPromos.map((promo) => ({
      promotion: promo,
      items: flashCards.filter((card) => card.promotionId === promo.id),
    }));

    return {
      flashSales,
      festivalCampaigns: activePromotions.filter((p) => p.promoType === 'festival_campaign'),
      shopPromotions: activePromotions.filter((p) => p.promoType === 'shop_promotion'),
      productOffers: activePromotions.filter((p) => p.promoType === 'product_offer'),
      bulkDiscounts: activePromotions.filter((p) => p.promoType === 'bulk_discount'),
    };
  };
};

export const createGetActiveCampaigns = (promotionRepository: PromotionRepository) => {
  return async (): Promise<Promotion[]> => {
    const activePromotions = await promotionRepository.findCurrentlyActivePromotions();
    return activePromotions.filter((p) => p.promoType === 'festival_campaign');
  };
};

export const createGetProductOffers = (promotionRepository: PromotionRepository) => {
  return async (product: {
    id: string;
    shopId: string;
    category?: string | null;
    price: number;
    discountPrice?: number | null;
  }): Promise<ProductOffersResponseDTO> => {
    const activePromotions = await promotionRepository.findCurrentlyActivePromotions();
    const matching = activePromotions.filter((promo) =>
      doesPromotionMatchItem(promo, {
        productId: product.id,
        shopId: product.shopId,
        category: product.category,
      }),
    );

    const summary = computeProductActiveOfferSummary(product, activePromotions);
    return {
      productId: product.id,
      summary,
      promotions: matching,
    };
  };
};

export const createGetShopActivePromotions = (promotionRepository: PromotionRepository) => {
  return async (shopId: string): Promise<Promotion[]> => {
    const activePromotions = await promotionRepository.findCurrentlyActivePromotions();
    return activePromotions.filter(
      (p) =>
        (p.scope === 'shop' && p.shopId === shopId) ||
        (p.promoType === 'festival_campaign' &&
          (p.targetType === 'all' ||
            (p.targetType === 'shops' && Boolean(p.shopIds?.includes(shopId))))),
    );
  };
};

export const createEvaluatePromotionsForCart = (promotionRepository: PromotionRepository) => {
  return async (params: {
    userId: string;
    items: PromotionCartItemInput[];
  }): Promise<AppliedPromotionsPreviewDTO> => {
    if (!params.items || params.items.length === 0) {
      return {
        totalPromotionDiscount: 0,
        platformSubsidyTotal: 0,
        sellerAbsorbedTotal: 0,
        appliedPromotions: [],
        itemAllocations: [],
      };
    }

    const activePromotions = await promotionRepository.findCurrentlyActivePromotions();
    if (activePromotions.length === 0) {
      return evaluateCartPromotions([], params.items);
    }

    const limitedPromoIds = activePromotions
      .filter((p) => p.maxQtyPerUser !== null && p.maxQtyPerUser !== undefined)
      .map((p) => p.id);

    const userPromoQuantityMap =
      limitedPromoIds.length > 0
        ? await promotionRepository.getUserPromoAppliedQuantityMap(
            params.userId,
            limitedPromoIds,
          )
        : {};

    return evaluateCartPromotions(activePromotions, params.items, {
      userPromoQuantityMap,
    });
  };
};

export const createEnrichProductsWithOffers = (promotionRepository: PromotionRepository) => {
  return async <
    T extends {
      id: string;
      shop_id?: string;
      shopId?: string;
      category?: string | null;
      price: number;
      discount_price?: number | null;
      discountPrice?: number | null;
    },
  >(
    products: T[],
  ): Promise<Array<T & { active_offers?: ProductActiveOfferSummary }>> => {
    if (!products || products.length === 0) return products;
    const activePromotions = await promotionRepository.findCurrentlyActivePromotions();
    if (activePromotions.length === 0) return products;

    const now = new Date();
    return products.map((product) => {
      const shopId = product.shop_id || product.shopId || '';
      if (!shopId) return product;
      const summary = computeProductActiveOfferSummary(
        {
          id: product.id,
          shopId,
          category: product.category ?? null,
          price: Number(product.price || 0),
          discountPrice:
            product.discount_price !== undefined
              ? product.discount_price
              : product.discountPrice ?? null,
        },
        activePromotions,
        now,
      );
      return {
        ...product,
        active_offers: summary,
      };
    });
  };
};
