import type { Request, Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';
import type {
  createAdminAdjustLoyaltyPoints,
  createApplyReferralCode,
  createGetAdminLoyaltyOverview,
  createGetLoyaltySettings,
  createGetMyLoyaltyOverview,
  createUpdateLoyaltySettings,
  createValidateReferralCode,
} from '../../../application/use-cases/LoyaltyUseCases.js';

export interface LoyaltyControllerDependencies {
  getMyLoyaltyOverview: ReturnType<typeof createGetMyLoyaltyOverview>;
  validateReferralCode: ReturnType<typeof createValidateReferralCode>;
  applyReferralCode: ReturnType<typeof createApplyReferralCode>;
  getLoyaltySettings: ReturnType<typeof createGetLoyaltySettings>;
  updateLoyaltySettings: ReturnType<typeof createUpdateLoyaltySettings>;
  adminAdjustLoyaltyPoints: ReturnType<typeof createAdminAdjustLoyaltyPoints>;
  getAdminLoyaltyOverview: ReturnType<typeof createGetAdminLoyaltyOverview>;
}

export const createLoyaltyController = (deps: LoyaltyControllerDependencies) => ({
  getMyOverview: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const data = await deps.getMyLoyaltyOverview(userId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  validateReferralCode: async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await deps.validateReferralCode(String(req.params.code || ''));
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },

  applyReferralCode: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const referral = await deps.applyReferralCode({
        userId,
        referralCode: String(req.body?.referralCode || ''),
      });
      res.status(201).json({
        success: true,
        message: 'Referral code applied! Complete your first qualifying order to unlock bonus points.',
        data: referral,
      });
    } catch (error) {
      next(error);
    }
  },

  getAdminOverview: async (
    _req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const data = await deps.getAdminLoyaltyOverview();
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  getAdminSettings: async (
    _req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const data = await deps.getLoyaltySettings();
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  updateAdminSettings: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const actorId = req.user?.id;
      if (!actorId) throw new UnauthorizedError('Authentication required');
      const data = await deps.updateLoyaltySettings({
        ...req.body,
        actorId,
      });
      res.status(200).json({
        success: true,
        message: 'Loyalty & referral program settings updated',
        data,
      });
    } catch (error) {
      next(error);
    }
  },

  adjustPoints: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const actorId = req.user?.id;
      if (!actorId) throw new UnauthorizedError('Authentication required');
      const account = await deps.adminAdjustLoyaltyPoints({
        actorId,
        userId: String(req.body?.userId || ''),
        pointsDelta: Number(req.body?.pointsDelta),
        reason: String(req.body?.reason || ''),
      });
      res.status(200).json({
        success: true,
        message: 'Customer loyalty points adjusted',
        data: account,
      });
    } catch (error) {
      next(error);
    }
  },
});

export type LoyaltyController = ReturnType<typeof createLoyaltyController>;
