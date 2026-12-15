import type { PromotionRepository } from '../ports/PromotionRepository.js';
import type {
  CreatePromotionInputDTO,
  ListPromotionsQueryDTO,
  PaginatedPromotionsDTO,
  UpdatePromotionInputDTO,
} from '../dto/PromotionDTO.js';
import type {
  Promotion,
  PromotionCreatorRole,
  PromotionDiscountType,
  PromotionScope,
  PromotionTargetType,
  PromotionType,
} from '../../domain/entities/Promotion.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageAsset } from '../../../../infrastructure/media/resolveMediaUrl.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

function assertActor(actorId?: string, actorRole?: string): PromotionCreatorRole {
  if (!actorId || !actorId.trim()) {
    throw new UnauthorizedError('Authentication required');
  }
  if (actorRole !== 'admin' && actorRole !== 'shopkeeper') {
    throw new ForbiddenError('Only admins or shopkeepers can manage promotions');
  }
  return actorRole;
}

function validatePromotionRules(params: {
  promoType: PromotionType;
  discountType: PromotionDiscountType;
  discountValue: number | null;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  buyQuantity: number | null;
  getQuantity: number | null;
  getDiscountPercent: number | null;
  maxQtyPerUser: number | null;
  startsAt: string;
  expiresAt: string | null;
  targetType: PromotionTargetType;
  productTargetsCount: number;
  categoryNamesCount: number;
  shopIdsCount: number;
  bulkTiers: Array<{ minQuantity: number; discountType: string; discountValue: number }>;
}): void {
  const startMs = Date.parse(params.startsAt);
  if (Number.isNaN(startMs)) {
    throw new ValidationError('startsAt must be a valid ISO timestamp');
  }
  if (params.expiresAt !== null) {
    const expMs = Date.parse(params.expiresAt);
    if (Number.isNaN(expMs)) {
      throw new ValidationError('expiresAt must be a valid ISO timestamp');
    }
    if (expMs <= startMs) {
      throw new ValidationError('expiresAt must be later than startsAt');
    }
  }

  if (params.minOrderValue < 0 || !Number.isFinite(params.minOrderValue)) {
    throw new ValidationError('minOrderValue cannot be negative');
  }

  if (
    params.maxDiscountAmount !== null &&
    (!Number.isFinite(params.maxDiscountAmount) || params.maxDiscountAmount <= 0)
  ) {
    throw new ValidationError('maxDiscountAmount must be greater than 0');
  }

  if (
    params.maxQtyPerUser !== null &&
    (!Number.isInteger(params.maxQtyPerUser) || params.maxQtyPerUser < 1)
  ) {
    throw new ValidationError('maxQtyPerUser must be a positive integer');
  }

  if (params.discountType === 'percentage' || params.discountType === 'fixed') {
    if (params.discountValue === null || !Number.isFinite(params.discountValue) || params.discountValue <= 0) {
      throw new ValidationError('discountValue must be greater than 0');
    }
    if (params.discountType === 'percentage' && params.discountValue > 100) {
      throw new ValidationError('Percentage discountValue cannot exceed 100');
    }
  } else if (params.discountType === 'buy_x_get_y') {
    if (
      params.buyQuantity === null ||
      !Number.isInteger(params.buyQuantity) ||
      params.buyQuantity < 1 ||
      params.getQuantity === null ||
      !Number.isInteger(params.getQuantity) ||
      params.getQuantity < 1
    ) {
      throw new ValidationError('Buy X Get Y requires buyQuantity >= 1 and getQuantity >= 1');
    }
    const pct = params.getDiscountPercent ?? 100;
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      throw new ValidationError('getDiscountPercent must be between 0 and 100');
    }
  } else if (params.discountType === 'tiered') {
    if (!params.bulkTiers || params.bulkTiers.length === 0) {
      throw new ValidationError('Bulk discount promotions require at least one quantity tier');
    }
    const seen = new Set<number>();
    for (const tier of params.bulkTiers) {
      if (!Number.isInteger(tier.minQuantity) || tier.minQuantity < 2) {
        throw new ValidationError('Bulk tier minQuantity must be an integer >= 2');
      }
      if (seen.has(tier.minQuantity)) {
        throw new ValidationError(`Duplicate bulk tier quantity: ${tier.minQuantity}`);
      }
      seen.add(tier.minQuantity);
      if (!Number.isFinite(tier.discountValue) || tier.discountValue <= 0) {
        throw new ValidationError('Bulk tier discountValue must be > 0');
      }
      if (tier.discountType === 'percentage' && tier.discountValue > 100) {
        throw new ValidationError('Bulk tier percentage discount cannot exceed 100');
      }
    }
  }

  if (params.promoType === 'bulk_discount' && params.discountType !== 'tiered') {
    throw new ValidationError("bulk_discount promotions must use discountType 'tiered'");
  }
  if (params.promoType === 'shop_promotion' && (params.discountType === 'tiered' || params.discountType === 'buy_x_get_y')) {
    throw new ValidationError("shop_promotion must use 'percentage' or 'fixed' discountType");
  }
  if (params.promoType === 'festival_campaign' && (params.discountType === 'tiered' || params.discountType === 'buy_x_get_y')) {
    throw new ValidationError("festival_campaign must use 'percentage' or 'fixed' discountType");
  }

  if (params.targetType === 'products' && params.productTargetsCount === 0) {
    throw new ValidationError('Select at least one target product when targetType is products');
  }
  if (params.targetType === 'categories' && params.categoryNamesCount === 0) {
    throw new ValidationError('Provide at least one category when targetType is categories');
  }
  if (params.targetType === 'shops' && params.shopIdsCount === 0) {
    throw new ValidationError('Select at least one shop when targetType is shops');
  }
}

export const createCreatePromotion = (
  promotionRepository: PromotionRepository,
  mediaStorage?: MediaStoragePort,
) => {
  return async (input: CreatePromotionInputDTO): Promise<Promotion> => {
    const role = assertActor(input.actorId, input.actorRole);

    if (!input.title || input.title.trim().length < 2) {
      throw new ValidationError('Promotion title must be at least 2 characters');
    }

    if (role === 'shopkeeper' && input.promoType === 'festival_campaign') {
      throw new ForbiddenError('Only platform administrators can create festival campaigns');
    }

    let resolvedScope: PromotionScope =
      input.promoType === 'festival_campaign'
        ? 'platform'
        : input.promoType === 'shop_promotion'
          ? 'shop'
          : role === 'shopkeeper'
            ? 'shop'
            : input.scope;

    let resolvedShopId: string | null =
      resolvedScope === 'shop' ? input.shopId?.trim() || null : null;

    if (role === 'shopkeeper') {
      resolvedScope = 'shop';
      if (!resolvedShopId) {
        const ownedShops = await promotionRepository.getShopIdsOwnedByUser(input.actorId);
        if (ownedShops.length === 1) {
          resolvedShopId = ownedShops[0];
        } else {
          throw new ValidationError('Please select which shop this promotion applies to');
        }
      }
      const ownsShop = await promotionRepository.isShopOwnedByUser(resolvedShopId, input.actorId);
      if (!ownsShop) {
        throw new ForbiddenError('You can only create promotions for your own shops');
      }
    } else if (resolvedScope === 'shop' && !resolvedShopId) {
      throw new ValidationError('shopId is required for shop-scoped promotions');
    }

    const productTargets = input.productTargets ?? [];
    if (resolvedScope === 'shop' && resolvedShopId && input.targetType === 'products') {
      const ids = productTargets.map((pt) => pt.productId);
      const valid = await promotionRepository.verifyProductsBelongToShop(ids, resolvedShopId);
      if (!valid) {
        throw new ValidationError('All targeted products must belong to the selected shop');
      }
    }

    const startsAt = input.startsAt ? new Date(input.startsAt).toISOString() : new Date().toISOString();
    const expiresAt = input.expiresAt ? new Date(input.expiresAt).toISOString() : null;
    const bulkTiers = input.bulkTiers ?? [];
    const categoryNames = Array.from(
      new Set((input.categoryNames ?? []).map((c) => c.trim()).filter(Boolean)),
    );
    const shopIds = Array.from(new Set((input.shopIds ?? []).map((s) => s.trim()).filter(Boolean)));

    validatePromotionRules({
      promoType: input.promoType,
      discountType: input.discountType,
      discountValue: input.discountValue ?? null,
      minOrderValue: input.minOrderValue ?? 0,
      maxDiscountAmount: input.maxDiscountAmount ?? null,
      buyQuantity: input.buyQuantity ?? null,
      getQuantity: input.getQuantity ?? null,
      getDiscountPercent: input.getDiscountPercent ?? (input.discountType === 'buy_x_get_y' ? 100 : null),
      maxQtyPerUser: input.maxQtyPerUser ?? null,
      startsAt,
      expiresAt,
      targetType: input.targetType,
      productTargetsCount: productTargets.length,
      categoryNamesCount: categoryNames.length,
      shopIdsCount: shopIds.length,
      bulkTiers,
    });

    const resolvedBanner =
      input.bannerImageUrl !== undefined && input.bannerImageUrl !== null && input.bannerImageUrl.trim() !== ''
        ? await resolveEntityImageAsset({
            value: input.bannerImageUrl,
            folder: 'promotions',
            publicIdPrefix: 'promo',
            mediaStorage,
          })
        : { url: input.bannerImageUrl?.trim() || null };

    return promotionRepository.create({
      title: input.title.trim(),
      slug: input.slug?.trim() || null,
      description: input.description?.trim() || null,
      badgeText: input.badgeText?.trim() || null,
      promoType: input.promoType,
      scope: resolvedScope,
      shopId: resolvedShopId,
      fundedBy: resolvedScope === 'platform' ? 'platform' : 'seller',
      targetType: input.targetType,
      discountType: input.discountType,
      discountValue:
        input.discountType === 'percentage' || input.discountType === 'fixed'
          ? Number(input.discountValue)
          : null,
      minOrderValue: Math.round(input.minOrderValue ?? 0),
      maxDiscountAmount:
        input.discountType === 'percentage' && input.maxDiscountAmount
          ? Math.round(input.maxDiscountAmount)
          : null,
      buyQuantity: input.discountType === 'buy_x_get_y' ? input.buyQuantity ?? 1 : null,
      getQuantity: input.discountType === 'buy_x_get_y' ? input.getQuantity ?? 1 : null,
      getDiscountPercent:
        input.discountType === 'buy_x_get_y' ? Number(input.getDiscountPercent ?? 100) : null,
      maxQtyPerUser: input.maxQtyPerUser ?? null,
      isStackable: Boolean(input.isStackable),
      allowCouponStacking: input.allowCouponStacking ?? true,
      priority: input.priority ?? 100,
      startsAt,
      expiresAt,
      isActive: input.isActive ?? true,
      bannerTitle: input.bannerTitle?.trim() || null,
      bannerSubtitle: input.bannerSubtitle?.trim() || null,
      bannerImageUrl: resolvedBanner.url || null,
      themeColor: input.themeColor?.trim() || null,
      createdBy: input.actorId,
      createdByRole: role,
      productTargets,
      categoryNames,
      shopIds,
      bulkTiers,
    });
  };
};

export const createUpdatePromotion = (
  promotionRepository: PromotionRepository,
  mediaStorage?: MediaStoragePort,
) => {
  return async (input: UpdatePromotionInputDTO): Promise<Promotion> => {
    const role = assertActor(input.actorId, input.actorRole);

    const existing = await promotionRepository.findById(input.promotionId);
    if (!existing) {
      throw new NotFoundError('Promotion not found');
    }

    if (role === 'shopkeeper') {
      if (existing.scope !== 'shop' || !existing.shopId) {
        throw new ForbiddenError('Shopkeepers cannot modify platform-wide promotions');
      }
      const owns = await promotionRepository.isShopOwnedByUser(existing.shopId, input.actorId);
      if (!owns) {
        throw new ForbiddenError('You can only modify promotions belonging to your own shops');
      }
    }

    const nextTargetType = input.targetType ?? existing.targetType;
    const nextDiscountType = input.discountType ?? existing.discountType;
    const nextDiscountValue =
      input.discountValue !== undefined ? input.discountValue : existing.discountValue;
    const nextStartsAt = input.startsAt
      ? new Date(input.startsAt).toISOString()
      : existing.startsAt;
    const nextExpiresAt =
      input.expiresAt !== undefined
        ? input.expiresAt
          ? new Date(input.expiresAt).toISOString()
          : null
        : existing.expiresAt;

    const nextProductTargets =
      input.productTargets ??
      (existing.productTargets || []).map((pt) => ({
        productId: pt.productId,
        overrideDiscountType: pt.overrideDiscountType ?? null,
        overrideDiscountValue: pt.overrideDiscountValue ?? null,
        flashStockLimit: pt.flashStockLimit ?? null,
      }));
    const nextCategoryNames = input.categoryNames ?? existing.categoryNames ?? [];
    const nextShopIds = input.shopIds ?? existing.shopIds ?? [];
    const nextBulkTiers =
      input.bulkTiers ??
      (existing.bulkTiers || []).map((bt) => ({
        minQuantity: bt.minQuantity,
        discountType: bt.discountType,
        discountValue: bt.discountValue,
      }));

    if (
      existing.scope === 'shop' &&
      existing.shopId &&
      nextTargetType === 'products' &&
      input.productTargets
    ) {
      const valid = await promotionRepository.verifyProductsBelongToShop(
        nextProductTargets.map((p) => p.productId),
        existing.shopId,
      );
      if (!valid) {
        throw new ValidationError('All targeted products must belong to the promotion shop');
      }
    }

    validatePromotionRules({
      promoType: existing.promoType,
      discountType: nextDiscountType,
      discountValue: nextDiscountValue,
      minOrderValue: input.minOrderValue ?? existing.minOrderValue,
      maxDiscountAmount:
        input.maxDiscountAmount !== undefined
          ? input.maxDiscountAmount
          : existing.maxDiscountAmount,
      buyQuantity:
        input.buyQuantity !== undefined ? input.buyQuantity : existing.buyQuantity,
      getQuantity:
        input.getQuantity !== undefined ? input.getQuantity : existing.getQuantity,
      getDiscountPercent:
        input.getDiscountPercent !== undefined
          ? input.getDiscountPercent
          : existing.getDiscountPercent,
      maxQtyPerUser:
        input.maxQtyPerUser !== undefined ? input.maxQtyPerUser : existing.maxQtyPerUser,
      startsAt: nextStartsAt,
      expiresAt: nextExpiresAt,
      targetType: nextTargetType,
      productTargetsCount: nextProductTargets.length,
      categoryNamesCount: nextCategoryNames.length,
      shopIdsCount: nextShopIds.length,
      bulkTiers: nextBulkTiers,
    });

    const resolvedBanner =
      input.bannerImageUrl !== undefined
        ? input.bannerImageUrl && input.bannerImageUrl.trim() !== ''
          ? await resolveEntityImageAsset({
              value: input.bannerImageUrl,
              folder: 'promotions',
              publicIdPrefix: `promo_${existing.id.slice(0, 8)}`,
              mediaStorage,
            })
          : { url: null }
        : undefined;

    return promotionRepository.update(existing.id, {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
      ...(input.badgeText !== undefined ? { badgeText: input.badgeText?.trim() || null } : {}),
      ...(input.targetType !== undefined ? { targetType: input.targetType } : {}),
      ...(input.discountType !== undefined ? { discountType: input.discountType } : {}),
      ...(input.discountValue !== undefined ? { discountValue: input.discountValue } : {}),
      ...(input.minOrderValue !== undefined ? { minOrderValue: Math.round(input.minOrderValue) } : {}),
      ...(input.maxDiscountAmount !== undefined
        ? { maxDiscountAmount: input.maxDiscountAmount ? Math.round(input.maxDiscountAmount) : null }
        : {}),
      ...(input.buyQuantity !== undefined ? { buyQuantity: input.buyQuantity } : {}),
      ...(input.getQuantity !== undefined ? { getQuantity: input.getQuantity } : {}),
      ...(input.getDiscountPercent !== undefined ? { getDiscountPercent: input.getDiscountPercent } : {}),
      ...(input.maxQtyPerUser !== undefined ? { maxQtyPerUser: input.maxQtyPerUser } : {}),
      ...(input.isStackable !== undefined ? { isStackable: input.isStackable } : {}),
      ...(input.allowCouponStacking !== undefined ? { allowCouponStacking: input.allowCouponStacking } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.startsAt !== undefined ? { startsAt: nextStartsAt } : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: nextExpiresAt } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.bannerTitle !== undefined ? { bannerTitle: input.bannerTitle?.trim() || null } : {}),
      ...(input.bannerSubtitle !== undefined ? { bannerSubtitle: input.bannerSubtitle?.trim() || null } : {}),
      ...(resolvedBanner !== undefined ? { bannerImageUrl: resolvedBanner.url || null } : {}),
      ...(input.themeColor !== undefined ? { themeColor: input.themeColor?.trim() || null } : {}),
      ...(input.productTargets !== undefined ? { productTargets: nextProductTargets } : {}),
      ...(input.categoryNames !== undefined ? { categoryNames: nextCategoryNames } : {}),
      ...(input.shopIds !== undefined ? { shopIds: nextShopIds } : {}),
      ...(input.bulkTiers !== undefined ? { bulkTiers: nextBulkTiers } : {}),
    });
  };
};

export const createTogglePromotionStatus = (promotionRepository: PromotionRepository) => {
  return async (params: {
    actorId: string;
    actorRole: PromotionCreatorRole;
    promotionId: string;
    isActive: boolean;
  }): Promise<Promotion> => {
    const role = assertActor(params.actorId, params.actorRole);
    const existing = await promotionRepository.findById(params.promotionId);
    if (!existing) {
      throw new NotFoundError('Promotion not found');
    }
    if (role === 'shopkeeper') {
      if (existing.scope !== 'shop' || !existing.shopId) {
        throw new ForbiddenError('Shopkeepers cannot modify platform-wide promotions');
      }
      const owns = await promotionRepository.isShopOwnedByUser(existing.shopId, params.actorId);
      if (!owns) {
        throw new ForbiddenError('You can only toggle promotions for your own shops');
      }
    }
    return promotionRepository.toggleStatus(existing.id, params.isActive);
  };
};

export const createDeletePromotion = (promotionRepository: PromotionRepository) => {
  return async (params: {
    actorId: string;
    actorRole: PromotionCreatorRole;
    promotionId: string;
  }): Promise<void> => {
    const role = assertActor(params.actorId, params.actorRole);
    const existing = await promotionRepository.findById(params.promotionId);
    if (!existing) {
      throw new NotFoundError('Promotion not found');
    }
    if (role === 'shopkeeper') {
      if (existing.scope !== 'shop' || !existing.shopId) {
        throw new ForbiddenError('Shopkeepers cannot delete platform-wide promotions');
      }
      const owns = await promotionRepository.isShopOwnedByUser(existing.shopId, params.actorId);
      if (!owns) {
        throw new ForbiddenError('You can only delete promotions for your own shops');
      }
    }
    const usedInOrders = await promotionRepository.hasOrderPromotionsForPromotion(existing.id);
    if (usedInOrders) {
      throw new ConflictError(
        'This promotion has already been applied to customer orders. Deactivate it instead of deleting.',
      );
    }
    await promotionRepository.delete(existing.id);
  };
};

export const createListPromotions = (promotionRepository: PromotionRepository) => {
  return async (query: ListPromotionsQueryDTO): Promise<PaginatedPromotionsDTO> => {
    const role = assertActor(query.actorId, query.actorRole);
    return promotionRepository.list({
      promoType: query.promoType ?? 'all',
      scope: role === 'shopkeeper' ? 'shop' : query.scope ?? 'all',
      shopId: query.shopId,
      ownerId: role === 'shopkeeper' ? query.actorId : undefined,
      status: query.status ?? 'all',
      search: query.search,
      page: Math.max(1, Number(query.page || 1)),
      limit: Math.min(50, Math.max(1, Number(query.limit || 20))),
    });
  };
};

export const createGetPromotionById = (promotionRepository: PromotionRepository) => {
  return async (params: {
    actorId: string;
    actorRole: PromotionCreatorRole;
    promotionId: string;
  }): Promise<Promotion> => {
    const role = assertActor(params.actorId, params.actorRole);
    const promo = await promotionRepository.findById(params.promotionId);
    if (!promo) {
      throw new NotFoundError('Promotion not found');
    }
    if (role === 'shopkeeper') {
      if (promo.scope !== 'shop' || !promo.shopId) {
        throw new ForbiddenError('Access denied');
      }
      const owns = await promotionRepository.isShopOwnedByUser(promo.shopId, params.actorId);
      if (!owns) {
        throw new ForbiddenError('Access denied');
      }
    }
    return promo;
  };
};
