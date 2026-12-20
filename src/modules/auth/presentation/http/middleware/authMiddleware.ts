import { Request, Response, NextFunction } from 'express';
import { IAuthTokenPort } from '../../../application/ports/AuthPorts.js';
import { AuthenticatedUserPayload } from '../../../../../shared/types/common.types.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';

export interface RequestWithUser<T = any> extends Request<any, any, T> {
  user?: AuthenticatedUserPayload;
}

export const createAuthMiddleware = (tokenPort: IAuthTokenPort = tokenService) => {
  const verifyToken = (req: RequestWithUser, res: Response, next: NextFunction): void => {
    const token =
      req.cookies?.dm_access_token ||
      req.cookies?.token ||
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.substring(7)
        : undefined);

    if (!token) {
      res.status(401).json({ message: 'You are not logged in. Please log in.' });
      return;
    }

    try {
      const decoded = tokenPort.verifyToken(token);
      if (decoded.tokenType === 'socket') {
        res.status(401).json({ message: 'Invalid token type for HTTP API.' });
        return;
      }
      req.user = decoded;
      next();
    } catch {
      res.status(401).json({ message: 'Your session has expired. Please log in again.' });
    }
  };

  const allowRoles = (...roles: string[]) => {
    return (req: RequestWithUser, res: Response, next: NextFunction): void => {
      if (!req.user || !roles.includes(req.user.role)) {
        res.status(403).json({ message: 'Access denied' });
        return;
      }
      next();
    };
  };

  const isAdmin = (req: RequestWithUser, res: Response, next: NextFunction): void => {
    if (!req.user || req.user.role !== 'admin') {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    next();
  };

  const requireVerifiedEmail = (req: RequestWithUser, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: 'You are not logged in. Please log in.' });
      return;
    }
    if (req.user.emailVerified === false) {
      res.status(403).json({
        message: 'Please verify your email address before performing this action.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    next();
  };

  const requireOwnershipOrAdmin = (
    resolveOwnerId: (req: RequestWithUser) => string | undefined | Promise<string | undefined>,
  ) => {
    return async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
      if (!req.user) {
        res.status(401).json({ message: 'You are not logged in. Please log in.' });
        return;
      }
      if (req.user.role === 'admin') {
        next();
        return;
      }
      const ownerId = await resolveOwnerId(req);
      if (!ownerId || ownerId !== req.user.id) {
        res.status(403).json({ message: 'Access denied: you do not own this resource.' });
        return;
      }
      next();
    };
  };

  return { verifyToken, allowRoles, isAdmin, requireVerifiedEmail, requireOwnershipOrAdmin };
};

export const {
  verifyToken,
  allowRoles,
  isAdmin,
  requireVerifiedEmail,
  requireOwnershipOrAdmin,
} = createAuthMiddleware();
