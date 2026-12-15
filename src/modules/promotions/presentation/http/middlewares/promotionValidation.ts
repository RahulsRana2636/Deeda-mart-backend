import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_PROMO_TYPES = new Set([
  'flash_sale',
  'festival_campaign',
  'shop_promotion',
  'product_offer',
  'bulk_discount',
]);

const VALID_TARGET_TYPES = new Set(['all', 'categories', 'shops', 'products']);
const VALID_DISCOUNT_TYPES = new Set(['percentage', 'fixed', 'buy_x_get_y', 'tiered']);

export const validatePromotionIdParam = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { promotionId } = req.params;
  if (!promotionId || typeof promotionId !== 'string' || !UUID_REGEX.test(promotionId.trim())) {
    throw new ValidationError('promotionId must be a valid UUID');
  }
  next();
};

export const validateProductIdParam = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { productId } = req.params;
  if (!productId || typeof productId !== 'string' || !UUID_REGEX.test(productId.trim())) {
    throw new ValidationError('productId must be a valid UUID');
  }
  next();
};

export const validateShopIdParam = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { shopId } = req.params;
  if (!shopId || typeof shopId !== 'string' || !UUID_REGEX.test(shopId.trim())) {
    throw new ValidationError('shopId must be a valid UUID');
  }
  next();
};

export const validateCreatePromotionBody = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { title, promoType, scope, targetType, discountType } = req.body || {};

  if (!title || typeof title !== 'string' || title.trim().length < 2) {
    throw new ValidationError('title is required (min 2 characters)');
  }
  if (!promoType || !VALID_PROMO_TYPES.has(promoType)) {
    throw new ValidationError(
      'promoType must be one of flash_sale, festival_campaign, shop_promotion, product_offer, bulk_discount',
    );
  }
  if (scope !== undefined && scope !== 'platform' && scope !== 'shop') {
    throw new ValidationError("scope must be 'platform' or 'shop'");
  }
  if (!targetType || !VALID_TARGET_TYPES.has(targetType)) {
    throw new ValidationError('targetType must be all, categories, shops, or products');
  }
  if (!discountType || !VALID_DISCOUNT_TYPES.has(discountType)) {
    throw new ValidationError(
      'discountType must be percentage, fixed, buy_x_get_y, or tiered',
    );
  }

  next();
};
