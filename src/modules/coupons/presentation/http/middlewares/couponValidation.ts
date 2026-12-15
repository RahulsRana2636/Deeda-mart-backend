import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { isValidCouponCode } from '../../../domain/entities/Coupon.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateCouponIdParam = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { couponId } = req.params;
  if (!couponId || typeof couponId !== 'string' || !UUID_REGEX.test(couponId.trim())) {
    throw new ValidationError('couponId must be a valid UUID');
  }
  next();
};

export const validateCouponCodeBody = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { code } = req.body || {};
  if (!code || typeof code !== 'string' || !isValidCouponCode(code)) {
    throw new ValidationError(
      'Coupon code must be 3-32 characters using A-Z, 0-9, underscore, or hyphen',
    );
  }
  next();
};

export const validateCreateCouponBody = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { code, title, scope, discountType, discountValue, shopId } = req.body || {};

  if (!code || typeof code !== 'string' || !isValidCouponCode(code)) {
    throw new ValidationError(
      'code is required and must be 3-32 alphanumeric, underscore, or hyphen characters',
    );
  }

  if (!title || typeof title !== 'string' || title.trim().length < 2) {
    throw new ValidationError('title is required (min 2 characters)');
  }

  if (scope !== 'platform' && scope !== 'shop') {
    throw new ValidationError("scope must be 'platform' or 'shop'");
  }

  if (scope === 'shop' && (!shopId || typeof shopId !== 'string' || !UUID_REGEX.test(shopId.trim()))) {
    throw new ValidationError('A valid shopId UUID is required for shop-specific coupons');
  }

  if (discountType !== 'fixed' && discountType !== 'percentage') {
    throw new ValidationError("discountType must be 'fixed' or 'percentage'");
  }

  if (typeof discountValue !== 'number' && typeof discountValue !== 'string') {
    throw new ValidationError('discountValue is required');
  }

  const numericDiscount = Number(discountValue);
  if (!Number.isFinite(numericDiscount) || numericDiscount <= 0) {
    throw new ValidationError('discountValue must be a positive number');
  }

  if (discountType === 'percentage' && numericDiscount > 100) {
    throw new ValidationError('Percentage discountValue cannot exceed 100');
  }

  next();
};
