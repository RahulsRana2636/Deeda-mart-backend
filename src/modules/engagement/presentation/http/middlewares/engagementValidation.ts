import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { isValidUuid, validateAlertType } from '../../../domain/entities/EngagementTypes.js';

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
    if (!isValidUuid(val)) {
      throw new ValidationError(`Invalid ${paramName} format. Expected a valid UUID.`);
    }
    next();
  };

export const validateAlertTypeParam = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  validateAlertType(String(req.params?.alertType || ''));
  next();
};
