import { Request, Response, NextFunction } from 'express';
import { IAuthTokenPort } from '../../../application/ports/AuthPorts.js';
import { AuthenticatedUserPayload } from '../../../../../shared/types/common.types.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';

export interface RequestWithUser<T = any> extends Request<any, any, T> {
  user?: AuthenticatedUserPayload;
}

export const createAuthMiddleware = (tokenPort: IAuthTokenPort = tokenService) => {
  const verifyToken = (req: RequestWithUser, res: Response, next: NextFunction): void => {
    const token = req.cookies?.token || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.substring(7) : undefined);

    if (!token) {
      res.status(401).json({ message: 'You are not logged in. Please log in.' });
      return;
    }

    try {
      const decoded = tokenPort.verifyToken(token);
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

  return { verifyToken, allowRoles, isAdmin };
};

export const { verifyToken, allowRoles, isAdmin } = createAuthMiddleware();
