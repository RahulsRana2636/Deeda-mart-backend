import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const optionalAuthenticate = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const token =
    req.cookies?.token ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.substring(7)
      : undefined);

  if (token) {
    try {
      req.user = tokenService.verifyToken(token);
    } catch {
      // Public endpoint fallback: ignore expired/invalid token
    }
  }
  next();
};

export const validateUuidParam =
  (paramName: string) =>
  (req: RequestWithUser, _res: Response, next: NextFunction): void => {
    const val = String(req.params?.[paramName] || '');
    if (!UUID_REGEX.test(val)) {
      throw new ValidationError(`Invalid ${paramName} format. Expected a valid UUID.`);
    }
    next();
  };

export const validateReviewTypeParam = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const reviewType = String(req.params?.reviewType || '');
  if (reviewType !== 'product' && reviewType !== 'shop') {
    throw new ValidationError('Invalid reviewType. Expected "product" or "shop".');
  }
  next();
};
