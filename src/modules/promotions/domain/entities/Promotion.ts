export type PromotionType =
  | 'flash_sale'
  | 'festival_campaign'
  | 'shop_promotion'
  | 'product_offer'
  | 'bulk_discount';

export type PromotionScope = 'platform' | 'shop';
export type PromotionFundedBy = 'platform' | 'seller';
export type PromotionTargetType = 'all' | 'categories' | 'shops' | 'products';
export type PromotionDiscountType = 'percentage' | 'fixed' | 'buy_x_get_y' | 'tiered';
export type BulkTierDiscountType = 'percentage' | 'fixed_per_unit' | 'fixed_total';
export type PromotionCreatorRole = 'admin' | 'shopkeeper';

export interface PromotionProductTarget {
  id?: string;
  productId: string;
  productName?: string | null;
  overrideDiscountType?: 'percentage' | 'fixed' | null;
  overrideDiscountValue?: number | null;
  flashStockLimit?: number | null;
  flashSoldCount: number;
}

export interface PromotionBulkTier {
  id?: string;
  minQuantity: number;
  discountType: BulkTierDiscountType;
  discountValue: number;
}

export interface Promotion {
  id: string;
  title: string;
  slug: string | null;
  description: string | null;
  badgeText: string | null;
  promoType: PromotionType;
  scope: PromotionScope;
  shopId: string | null;
  shopName?: string | null;
  fundedBy: PromotionFundedBy;
  targetType: PromotionTargetType;
  discountType: PromotionDiscountType;
  discountValue: number | null;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  buyQuantity: number | null;
  getQuantity: number | null;
  getDiscountPercent: number | null;
  maxQtyPerUser: number | null;
  isStackable: boolean;
  allowCouponStacking: boolean;
  priority: number;
  startsAt: string;
  expiresAt: string | null;
  isActive: boolean;
  bannerTitle: string | null;
  bannerSubtitle: string | null;
  bannerImageUrl: string | null;
  themeColor: string | null;
  createdBy: string | null;
  createdByRole: PromotionCreatorRole;
  createdAt: string;
  updatedAt: string;
  productTargets?: PromotionProductTarget[];
  categoryNames?: string[];
  shopIds?: string[];
  bulkTiers?: PromotionBulkTier[];
}

export interface PromotionCartItemInput {
  productId: string;
  shopId: string;
  shopName?: string | null;
  category?: string | null;
  unitPrice: number;
  discountPrice: number | null;
  quantity: number;
}

export interface AppliedPromotionBreakdown {
  promotionId: string;
  promoType: PromotionType;
  title: string;
  badgeText: string | null;
  scope: PromotionScope;
  fundedBy: PromotionFundedBy;
  shopId: string | null;
  discountType: string;
  eligibleSubtotal: number;
  discountAmount: number;
  allowCouponStacking: boolean;
}

export interface ItemPromotionAllocation {
  productId: string;
  shopId: string;
  baseSellingSubtotal: number;
  tier1PromoId: string | null;
  tier1PromoType: PromotionType | null;
  tier1Title: string | null;
  tier1Discount: number;
  tier2ShopPromoId: string | null;
  tier2ShopDiscount: number;
  tier2FestPromoId: string | null;
  tier2FestDiscount: number;
  promotionDiscount: number;
  platformPromoDiscount: number;
  sellerPromoDiscount: number;
  postPromoSubtotal: number;
  allowCouponStacking: boolean;
}

export interface CartPromotionsEvaluationResult {
  totalPromotionDiscount: number;
  platformSubsidyTotal: number;
  sellerAbsorbedTotal: number;
  appliedPromotions: AppliedPromotionBreakdown[];
  itemAllocations: ItemPromotionAllocation[];
}

export interface ProductActiveOfferSummary {
  bestOfferPrice: number | null;
  bestDiscountPercent: number;
  flashSale: {
    promotionId: string;
    title: string;
    badgeText: string | null;
    expiresAt: string | null;
    flashStockLimit: number | null;
    flashSoldCount: number;
    remainingStock: number | null;
    offerPrice: number;
  } | null;
  productOffer: {
    promotionId: string;
    title: string;
    badgeText: string | null;
    discountType: PromotionDiscountType;
    discountValue: number | null;
    buyQuantity: number | null;
    getQuantity: number | null;
    getDiscountPercent: number | null;
    expiresAt: string | null;
    offerPrice: number | null;
  } | null;
  bulkTiers: Array<{
    promotionId: string;
    title: string;
    minQuantity: number;
    discountType: BulkTierDiscountType;
    discountValue: number;
    effectiveUnitPrice: number;
  }>;
  campaigns: Array<{
    promotionId: string;
    promoType: 'festival_campaign' | 'shop_promotion';
    title: string;
    badgeText: string | null;
    discountType: PromotionDiscountType;
    discountValue: number | null;
    minOrderValue: number;
    expiresAt: string | null;
  }>;
}

export function computeBaseSellingSubtotal(item: {
  unitPrice: number;
  discountPrice: number | null;
  quantity: number;
}): number {
  const unitPrice = Math.round(Number(item.unitPrice));
  const hasDiscountPrice =
    item.discountPrice !== null &&
    item.discountPrice !== undefined &&
    Number(item.discountPrice) > 0 &&
    Number(item.discountPrice) < Number(item.unitPrice);

  const productDiscount = hasDiscountPrice
    ? Math.round(Number(item.unitPrice) - Number(item.discountPrice)) * item.quantity
    : 0;

  return Math.max(0, unitPrice * item.quantity - productDiscount);
}

export function allocateAmountByLargestRemainder<
  T extends { productId: string; baseAmount: number },
>(items: T[], totalAmount: number): Array<T & { allocated: number }> {
  const totalBase = items.reduce((sum, it) => sum + Math.max(0, it.baseAmount), 0);
  if (totalAmount <= 0 || totalBase <= 0 || items.length === 0) {
    return items.map((it) => ({ ...it, allocated: 0 }));
  }

  const sorted = [...items].sort((a, b) => a.productId.localeCompare(b.productId));
  const staged = sorted.map((it) => {
    const base = Math.max(0, it.baseAmount);
    const exact = (totalAmount * base) / totalBase;
    const allocated = Math.min(base, Math.floor(exact));
    return {
      ...it,
      allocated,
      remainder: exact - Math.floor(exact),
    };
  });

  const allocatedSum = staged.reduce((sum, it) => sum + it.allocated, 0);
  let leftover = totalAmount - allocatedSum;

  if (leftover > 0) {
    const byRemainder = [...staged]
      .filter((it) => it.allocated < it.baseAmount)
      .sort((a, b) => {
        if (b.remainder !== a.remainder) return b.remainder - a.remainder;
        return a.productId.localeCompare(b.productId);
      });

    for (const target of byRemainder) {
      if (leftover <= 0) break;
      target.allocated += 1;
      leftover -= 1;
    }
  }

  return staged.map(({ remainder: _r, ...rest }) => rest as T & { allocated: number });
}

export function isPromotionCurrentlyActive(promo: Promotion, now = new Date()): boolean {
  if (!promo.isActive) return false;
  const nowMs = now.getTime();
  const startMs = Date.parse(promo.startsAt);
  if (Number.isNaN(startMs) || nowMs < startMs) return false;
  if (promo.expiresAt) {
    const expMs = Date.parse(promo.expiresAt);
    if (!Number.isNaN(expMs) && nowMs >= expMs) return false;
  }
  return true;
}

export function doesPromotionMatchItem(
  promo: Promotion,
  item: { productId: string; shopId: string; category?: string | null },
): boolean {
  if (promo.scope === 'shop' && promo.shopId !== item.shopId) {
    return false;
  }
  if (promo.targetType === 'all') {
    return true;
  }
  if (promo.targetType === 'products') {
    return Boolean(promo.productTargets?.some((pt) => pt.productId === item.productId));
  }
  if (promo.targetType === 'categories') {
    if (!item.category) return false;
    const catLower = item.category.trim().toLowerCase();
    return Boolean(
      promo.categoryNames?.some((c) => c.trim().toLowerCase() === catLower),
    );
  }
  if (promo.targetType === 'shops') {
    return Boolean(promo.shopIds?.includes(item.shopId));
  }
  return false;
}

function computeTier1CandidateDiscount(
  promo: Promotion,
  item: PromotionCartItemInput,
  baseSellingSubtotal: number,
  userUsedQtyMap: Record<string, number>,
): number {
  if (baseSellingSubtotal < promo.minOrderValue || baseSellingSubtotal <= 0) {
    return 0;
  }

  const pp = promo.productTargets?.find((t) => t.productId === item.productId);

  if (pp && pp.flashStockLimit !== null && pp.flashStockLimit !== undefined) {
    const remaining = pp.flashStockLimit - pp.flashSoldCount;
    if (remaining < item.quantity) {
      return 0;
    }
  }

  if (promo.maxQtyPerUser !== null && promo.maxQtyPerUser !== undefined) {
    const key = `${promo.id}:${item.productId}`;
    const usedQty = userUsedQtyMap[key] ?? userUsedQtyMap[promo.id] ?? 0;
    if (usedQty + item.quantity > promo.maxQtyPerUser) {
      return 0;
    }
  }

  const effType = pp?.overrideDiscountType || promo.discountType;
  const effVal = Number(pp?.overrideDiscountValue ?? promo.discountValue ?? 0);

  let discount = 0;

  if (effType === 'percentage') {
    discount = Math.round((baseSellingSubtotal * effVal) / 100);
    if (promo.maxDiscountAmount !== null && promo.maxDiscountAmount > 0) {
      discount = Math.min(discount, promo.maxDiscountAmount);
    }
  } else if (effType === 'fixed') {
    discount = Math.round(effVal) * item.quantity;
  } else if (effType === 'buy_x_get_y') {
    const buyQty = Math.max(1, promo.buyQuantity ?? 1);
    const getQty = Math.max(1, promo.getQuantity ?? 1);
    const getPct = Number(promo.getDiscountPercent ?? 100);
    const groupSize = buyQty + getQty;
    const freeUnits = Math.floor(item.quantity / groupSize) * getQty;
    if (freeUnits > 0) {
      const avgUnitSelling = baseSellingSubtotal / item.quantity;
      discount = Math.round(freeUnits * avgUnitSelling * (getPct / 100));
    }
  } else if (effType === 'tiered') {
    const matchingTier = [...(promo.bulkTiers || [])]
      .filter((t) => t.minQuantity <= item.quantity)
      .sort((a, b) => b.minQuantity - a.minQuantity)[0];

    if (matchingTier) {
      if (matchingTier.discountType === 'percentage') {
        discount = Math.round((baseSellingSubtotal * matchingTier.discountValue) / 100);
        if (promo.maxDiscountAmount !== null && promo.maxDiscountAmount > 0) {
          discount = Math.min(discount, promo.maxDiscountAmount);
        }
      } else if (matchingTier.discountType === 'fixed_per_unit') {
        discount = Math.round(matchingTier.discountValue) * item.quantity;
      } else {
        discount = Math.round(matchingTier.discountValue);
      }
    }
  }

  return Math.max(0, Math.min(discount, baseSellingSubtotal));
}

/**
 * Authoritative pure promotion evaluation matching PostgreSQL `create_order_atomic`.
 */
export function evaluateCartPromotions(
  promotions: Promotion[],
  items: PromotionCartItemInput[],
  options?: {
    now?: Date;
    userPromoQuantityMap?: Record<string, number>;
  },
): CartPromotionsEvaluationResult {
  const now = options?.now ?? new Date();
  const userUsedQtyMap = options?.userPromoQuantityMap ?? {};
  const activePromos = promotions
    .filter((p) => isPromotionCurrentlyActive(p, now))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  const sortedItems = [...items].sort((a, b) => a.productId.localeCompare(b.productId));

  const staged: ItemPromotionAllocation[] = sortedItems.map((item) => {
    const baseSellingSubtotal = computeBaseSellingSubtotal(item);
    return {
      productId: item.productId,
      shopId: item.shopId,
      baseSellingSubtotal,
      tier1PromoId: null,
      tier1PromoType: null,
      tier1Title: null,
      tier1Discount: 0,
      tier2ShopPromoId: null,
      tier2ShopDiscount: 0,
      tier2FestPromoId: null,
      tier2FestDiscount: 0,
      promotionDiscount: 0,
      platformPromoDiscount: 0,
      sellerPromoDiscount: 0,
      postPromoSubtotal: baseSellingSubtotal,
      allowCouponStacking: true,
    };
  });

  const promoMetaMap = new Map<string, Promotion>(activePromos.map((p) => [p.id, p]));
  const appliedMap = new Map<string, AppliedPromotionBreakdown>();

  const recordApplied = (
    promo: Promotion,
    eligibleSubtotal: number,
    discountAmount: number,
  ) => {
    if (discountAmount <= 0) return;
    const existing = appliedMap.get(promo.id);
    if (existing) {
      existing.eligibleSubtotal += eligibleSubtotal;
      existing.discountAmount += discountAmount;
    } else {
      appliedMap.set(promo.id, {
        promotionId: promo.id,
        promoType: promo.promoType,
        title: promo.title,
        badgeText: promo.badgeText,
        scope: promo.scope,
        fundedBy: promo.fundedBy,
        shopId: promo.shopId,
        discountType: promo.discountType,
        eligibleSubtotal,
        discountAmount,
        allowCouponStacking: promo.allowCouponStacking,
      });
    }
  };

  // TIER 1: Best item-level offer per line item (flash_sale / product_offer / bulk_discount)
  const tier1Candidates = activePromos.filter((p) =>
    p.promoType === 'flash_sale' ||
    p.promoType === 'product_offer' ||
    p.promoType === 'bulk_discount',
  );

  for (let i = 0; i < sortedItems.length; i += 1) {
    const item = sortedItems[i];
    const row = staged[i];

    let bestPromo: Promotion | null = null;
    let bestDiscount = 0;

    for (const promo of tier1Candidates) {
      if (!doesPromotionMatchItem(promo, item)) continue;
      const disc = computeTier1CandidateDiscount(
        promo,
        item,
        row.baseSellingSubtotal,
        userUsedQtyMap,
      );
      if (
        disc > bestDiscount ||
        (disc === bestDiscount &&
          disc > 0 &&
          bestPromo &&
          promo.priority < bestPromo.priority)
      ) {
        bestDiscount = disc;
        bestPromo = promo;
      }
    }

    if (bestPromo && bestDiscount > 0) {
      row.tier1PromoId = bestPromo.id;
      row.tier1PromoType = bestPromo.promoType;
      row.tier1Title = bestPromo.title;
      row.tier1Discount = bestDiscount;
      row.allowCouponStacking = row.allowCouponStacking && bestPromo.allowCouponStacking;
      recordApplied(bestPromo, row.baseSellingSubtotal, bestDiscount);
    }
  }

  // TIER 2A: Best Shop Promotion per shop
  const shopPromos = activePromos.filter((p) => p.promoType === 'shop_promotion');
  const uniqueShopIds = Array.from(new Set(staged.map((s) => s.shopId))).sort();

  for (const shopId of uniqueShopIds) {
    const shopItems = staged
      .filter((s) => s.shopId === shopId)
      .map((s) => ({
        productId: s.productId,
        baseAmount: Math.max(0, s.baseSellingSubtotal - s.tier1Discount),
      }));

    const shopEligibleSub = shopItems.reduce((sum, it) => sum + it.baseAmount, 0);
    if (shopEligibleSub <= 0) continue;

    let bestShopPromo: Promotion | null = null;
    let bestShopDisc = 0;

    for (const sp of shopPromos) {
      if (sp.shopId !== shopId) continue;
      if (shopEligibleSub < sp.minOrderValue) continue;
      let disc =
        sp.discountType === 'fixed'
          ? Math.round(Number(sp.discountValue ?? 0))
          : Math.round((shopEligibleSub * Number(sp.discountValue ?? 0)) / 100);
      if (sp.discountType === 'percentage' && sp.maxDiscountAmount) {
        disc = Math.min(disc, sp.maxDiscountAmount);
      }
      disc = Math.max(0, Math.min(disc, shopEligibleSub));
      if (disc > bestShopDisc) {
        bestShopDisc = disc;
        bestShopPromo = sp;
      }
    }

    if (bestShopPromo && bestShopDisc > 0) {
      const allocs = allocateAmountByLargestRemainder(shopItems, bestShopDisc);
      for (const a of allocs) {
        const target = staged.find((s) => s.productId === a.productId);
        if (target) {
          target.tier2ShopPromoId = bestShopPromo.id;
          target.tier2ShopDiscount = a.allocated;
          target.allowCouponStacking =
            target.allowCouponStacking && bestShopPromo.allowCouponStacking;
        }
      }
      recordApplied(bestShopPromo, shopEligibleSub, bestShopDisc);
    }
  }

  // TIER 2B: Best Festival Campaign
  const festPromos = activePromos.filter((p) => p.promoType === 'festival_campaign');
  let bestFest: Promotion | null = null;
  let bestFestDisc = 0;
  let bestFestSub = 0;

  for (const fest of festPromos) {
    let eligibleSub = 0;
    for (let i = 0; i < sortedItems.length; i += 1) {
      const item = sortedItems[i];
      const row = staged[i];
      if (!doesPromotionMatchItem(fest, item)) continue;
      if (!fest.isStackable && row.tier2ShopDiscount > 0) continue;
      eligibleSub += Math.max(
        0,
        row.baseSellingSubtotal - row.tier1Discount - row.tier2ShopDiscount,
      );
    }

    if (eligibleSub <= 0 || eligibleSub < fest.minOrderValue) continue;

    let disc =
      fest.discountType === 'fixed'
        ? Math.round(Number(fest.discountValue ?? 0))
        : Math.round((eligibleSub * Number(fest.discountValue ?? 0)) / 100);
    if (fest.discountType === 'percentage' && fest.maxDiscountAmount) {
      disc = Math.min(disc, fest.maxDiscountAmount);
    }
    disc = Math.max(0, Math.min(disc, eligibleSub));

    if (disc > bestFestDisc) {
      bestFestDisc = disc;
      bestFestSub = eligibleSub;
      bestFest = fest;
    }
  }

  if (bestFest && bestFestDisc > 0) {
    const festItems = sortedItems
      .map((item, i) => {
        const row = staged[i];
        const matches =
          doesPromotionMatchItem(bestFest!, item) &&
          (bestFest!.isStackable || row.tier2ShopDiscount === 0);
        return {
          productId: row.productId,
          matches,
          baseAmount: matches
            ? Math.max(
                0,
                row.baseSellingSubtotal - row.tier1Discount - row.tier2ShopDiscount,
              )
            : 0,
        };
      })
      .filter((x) => x.matches && x.baseAmount > 0);

    const allocs = allocateAmountByLargestRemainder(festItems, bestFestDisc);
    for (const a of allocs) {
      const target = staged.find((s) => s.productId === a.productId);
      if (target) {
        target.tier2FestPromoId = bestFest.id;
        target.tier2FestDiscount = a.allocated;
        target.allowCouponStacking =
          target.allowCouponStacking && bestFest.allowCouponStacking;
      }
    }
    recordApplied(bestFest, bestFestSub, bestFestDisc);
  }

  // Finalize totals per item
  for (const row of staged) {
    row.promotionDiscount =
      row.tier1Discount + row.tier2ShopDiscount + row.tier2FestDiscount;
    const t1Funded = row.tier1PromoId
      ? promoMetaMap.get(row.tier1PromoId)?.fundedBy ?? 'platform'
      : null;
    row.platformPromoDiscount =
      (t1Funded === 'platform' ? row.tier1Discount : 0) + row.tier2FestDiscount;
    row.sellerPromoDiscount =
      (t1Funded === 'seller' ? row.tier1Discount : 0) + row.tier2ShopDiscount;
    row.postPromoSubtotal = Math.max(0, row.baseSellingSubtotal - row.promotionDiscount);
  }

  const totalPromotionDiscount = staged.reduce((sum, s) => sum + s.promotionDiscount, 0);
  const platformSubsidyTotal = staged.reduce((sum, s) => sum + s.platformPromoDiscount, 0);
  const sellerAbsorbedTotal = staged.reduce((sum, s) => sum + s.sellerPromoDiscount, 0);

  return {
    totalPromotionDiscount,
    platformSubsidyTotal,
    sellerAbsorbedTotal,
    appliedPromotions: Array.from(appliedMap.values()),
    itemAllocations: staged,
  };
}

export function computeProductActiveOfferSummary(
  product: {
    id: string;
    shopId: string;
    category?: string | null;
    price: number;
    discountPrice?: number | null;
  },
  promotions: Promotion[],
  now = new Date(),
): ProductActiveOfferSummary {
  const active = promotions.filter((p) => isPromotionCurrentlyActive(p, now));
  const baseUnitSelling = computeBaseSellingSubtotal({
    unitPrice: product.price,
    discountPrice: product.discountPrice ?? null,
    quantity: 1,
  });

  let flashSale: ProductActiveOfferSummary['flashSale'] = null;
  let productOffer: ProductActiveOfferSummary['productOffer'] = null;
  const bulkTiers: ProductActiveOfferSummary['bulkTiers'] = [];
  const campaigns: ProductActiveOfferSummary['campaigns'] = [];

  for (const promo of active) {
    if (
      !doesPromotionMatchItem(promo, {
        productId: product.id,
        shopId: product.shopId,
        category: product.category,
      })
    ) {
      continue;
    }

    if (promo.promoType === 'flash_sale') {
      const pp = promo.productTargets?.find((t) => t.productId === product.id);
      const remaining =
        pp?.flashStockLimit !== null && pp?.flashStockLimit !== undefined
          ? Math.max(0, pp.flashStockLimit - pp.flashSoldCount)
          : null;
      if (remaining !== null && remaining <= 0) continue;

      const disc = computeTier1CandidateDiscount(
        promo,
        {
          productId: product.id,
          shopId: product.shopId,
          category: product.category,
          unitPrice: product.price,
          discountPrice: product.discountPrice ?? null,
          quantity: 1,
        },
        baseUnitSelling,
        {},
      );
      const offerPrice = Math.max(0, baseUnitSelling - disc);
      if (!flashSale || offerPrice < flashSale.offerPrice) {
        flashSale = {
          promotionId: promo.id,
          title: promo.title,
          badgeText: promo.badgeText || 'Flash Sale',
          expiresAt: promo.expiresAt,
          flashStockLimit: pp?.flashStockLimit ?? null,
          flashSoldCount: pp?.flashSoldCount ?? 0,
          remainingStock: remaining,
          offerPrice,
        };
      }
    } else if (promo.promoType === 'product_offer') {
      let offerPrice: number | null = null;
      if (promo.discountType === 'percentage' || promo.discountType === 'fixed') {
        const disc = computeTier1CandidateDiscount(
          promo,
          {
            productId: product.id,
            shopId: product.shopId,
            category: product.category,
            unitPrice: product.price,
            discountPrice: product.discountPrice ?? null,
            quantity: 1,
          },
          baseUnitSelling,
          {},
        );
        offerPrice = Math.max(0, baseUnitSelling - disc);
      }
      if (!productOffer || (offerPrice !== null && (productOffer.offerPrice === null || offerPrice < productOffer.offerPrice))) {
        productOffer = {
          promotionId: promo.id,
          title: promo.title,
          badgeText: promo.badgeText,
          discountType: promo.discountType,
          discountValue: promo.discountValue,
          buyQuantity: promo.buyQuantity,
          getQuantity: promo.getQuantity,
          getDiscountPercent: promo.getDiscountPercent,
          expiresAt: promo.expiresAt,
          offerPrice,
        };
      }
    } else if (promo.promoType === 'bulk_discount' && promo.bulkTiers?.length) {
      for (const tier of promo.bulkTiers) {
        let effectiveUnitPrice = baseUnitSelling;
        if (tier.discountType === 'percentage') {
          effectiveUnitPrice = Math.max(
            0,
            Math.round(baseUnitSelling - (baseUnitSelling * tier.discountValue) / 100),
          );
        } else if (tier.discountType === 'fixed_per_unit') {
          effectiveUnitPrice = Math.max(0, baseUnitSelling - Math.round(tier.discountValue));
        } else {
          effectiveUnitPrice = Math.max(
            0,
            Math.round(baseUnitSelling - tier.discountValue / tier.minQuantity),
          );
        }
        bulkTiers.push({
          promotionId: promo.id,
          title: promo.title,
          minQuantity: tier.minQuantity,
          discountType: tier.discountType,
          discountValue: tier.discountValue,
          effectiveUnitPrice,
        });
      }
    } else if (
      promo.promoType === 'festival_campaign' ||
      promo.promoType === 'shop_promotion'
    ) {
      campaigns.push({
        promotionId: promo.id,
        promoType: promo.promoType,
        title: promo.title,
        badgeText: promo.badgeText,
        discountType: promo.discountType,
        discountValue: promo.discountValue,
        minOrderValue: promo.minOrderValue,
        expiresAt: promo.expiresAt,
      });
    }
  }

  bulkTiers.sort((a, b) => a.minQuantity - b.minQuantity);

  const candidatePrices = [
    flashSale?.offerPrice,
    productOffer?.offerPrice,
  ].filter((p): p is number => p !== null && p !== undefined);

  const bestOfferPrice =
    candidatePrices.length > 0 ? Math.min(...candidatePrices) : null;
  const bestDiscountPercent =
    bestOfferPrice !== null && product.price > 0
      ? Math.max(0, Math.round(((product.price - bestOfferPrice) / product.price) * 100))
      : 0;

  return {
    bestOfferPrice,
    bestDiscountPercent,
    flashSale,
    productOffer,
    bulkTiers,
    campaigns,
  };
}
