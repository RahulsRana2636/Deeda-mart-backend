import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';
import type { CouponCreatorRole } from '../../../domain/entities/Coupon.js';
import type {
  createCreateCoupon,
  createDeleteCoupon,
  createGetCouponById,
  createListCoupons,
  createToggleCouponStatus,
  createUpdateCoupon,
} from '../../../application/use-cases/CouponManagementUseCases.js';
import type {
  createGetEligibleCouponsForUser,
  createGetMyCouponsOverview,
  createValidateCoupon,
} from '../../../application/use-cases/CouponEvaluationUseCases.js';

export interface CouponControllerDependencies {
  createCoupon: ReturnType<typeof createCreateCoupon>;
  updateCoupon: ReturnType<typeof createUpdateCoupon>;
  toggleCouponStatus: ReturnType<typeof createToggleCouponStatus>;
  deleteCoupon: ReturnType<typeof createDeleteCoupon>;
  listCoupons: ReturnType<typeof createListCoupons>;
  getCouponById: ReturnType<typeof createGetCouponById>;
  validateCoupon: ReturnType<typeof createValidateCoupon>;
  getEligibleCoupons: ReturnType<typeof createGetEligibleCouponsForUser>;
  getMyCouponsOverview: ReturnType<typeof createGetMyCouponsOverview>;
}

export const createCouponController = (deps: CouponControllerDependencies) => ({
  getMyCoupons: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const overview = await deps.getMyCouponsOverview(userId);
      res.status(200).json({
        success: true,
        data: overview,
      });
    } catch (error) {
      next(error);
    }
  },

  getEligibleCoupons: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const coupons = await deps.getEligibleCoupons(userId);
      res.status(200).json({
        success: true,
        data: coupons,
      });
    } catch (error) {
      next(error);
    }
  },

  validateCoupon: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const result = await deps.validateCoupon({
        userId,
        code: String(req.body.code || ''),
      });

      res.status(200).json({
        success: true,
        message: `Coupon "${result.code}" applied! You save ₹${result.discountAmount.toLocaleString('en-IN')}.`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },

  listCoupons: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const { scope, shopId, status, search, page, limit } = req.query;
      const result = await deps.listCoupons({
        actorId: userId,
        actorRole: role,
        scope: scope ? (String(scope) as any) : 'all',
        shopId: shopId ? String(shopId) : undefined,
        status: status ? (String(status) as any) : 'all',
        search: search ? String(search) : undefined,
        page: page ? Number(page) : 1,
        limit: limit ? Number(limit) : 20,
      });

      res.status(200).json({
        success: true,
        data: result.coupons,
        summary: result.summary,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  },

  getCouponById: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const details = await deps.getCouponById({
        couponId: req.params.couponId,
        actorId: userId,
        actorRole: role,
      });

      res.status(200).json({
        success: true,
        data: details,
      });
    } catch (error) {
      next(error);
    }
  },

  createCoupon: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const coupon = await deps.createCoupon({
        ...req.body,
        discountValue: Number(req.body.discountValue),
        minOrderValue:
          req.body.minOrderValue !== undefined ? Number(req.body.minOrderValue) : 0,
        maxDiscountAmount:
          req.body.maxDiscountAmount !== undefined && req.body.maxDiscountAmount !== null && req.body.maxDiscountAmount !== ''
            ? Number(req.body.maxDiscountAmount)
            : null,
        usageLimitTotal:
          req.body.usageLimitTotal !== undefined && req.body.usageLimitTotal !== null && req.body.usageLimitTotal !== ''
            ? Number(req.body.usageLimitTotal)
            : null,
        usageLimitPerUser:
          req.body.usageLimitPerUser !== undefined && req.body.usageLimitPerUser !== null && req.body.usageLimitPerUser !== ''
            ? Number(req.body.usageLimitPerUser)
            : null,
        actorId: userId,
        actorRole: role,
      });

      res.status(201).json({
        success: true,
        message: `Coupon "${coupon.code}" created successfully.`,
        data: coupon,
      });
    } catch (error) {
      next(error);
    }
  },

  updateCoupon: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const body = req.body || {};
      const coupon = await deps.updateCoupon({
        couponId: req.params.couponId,
        ...body,
        ...(body.discountValue !== undefined ? { discountValue: Number(body.discountValue) } : {}),
        ...(body.minOrderValue !== undefined ? { minOrderValue: Number(body.minOrderValue) } : {}),
        ...(body.maxDiscountAmount !== undefined
          ? {
              maxDiscountAmount:
                body.maxDiscountAmount === null || body.maxDiscountAmount === ''
                  ? null
                  : Number(body.maxDiscountAmount),
            }
          : {}),
        ...(body.usageLimitTotal !== undefined
          ? {
              usageLimitTotal:
                body.usageLimitTotal === null || body.usageLimitTotal === ''
                  ? null
                  : Number(body.usageLimitTotal),
            }
          : {}),
        ...(body.usageLimitPerUser !== undefined
          ? {
              usageLimitPerUser:
                body.usageLimitPerUser === null || body.usageLimitPerUser === ''
                  ? null
                  : Number(body.usageLimitPerUser),
            }
          : {}),
        actorId: userId,
        actorRole: role,
      });

      res.status(200).json({
        success: true,
        message: `Coupon "${coupon.code}" updated successfully.`,
        data: coupon,
      });
    } catch (error) {
      next(error);
    }
  },

  toggleCouponStatus: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const coupon = await deps.toggleCouponStatus({
        couponId: req.params.couponId,
        isActive: Boolean(req.body?.isActive),
        actorId: userId,
        actorRole: role,
      });

      res.status(200).json({
        success: true,
        message: `Coupon "${coupon.code}" is now ${coupon.isActive ? 'active' : 'inactive'}.`,
        data: coupon,
      });
    } catch (error) {
      next(error);
    }
  },

  deleteCoupon: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as CouponCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      await deps.deleteCoupon({
        couponId: req.params.couponId,
        actorId: userId,
        actorRole: role,
      });

      res.status(200).json({
        success: true,
        message: 'Coupon deleted successfully.',
      });
    } catch (error) {
      next(error);
    }
  },
});

export type CouponController = ReturnType<typeof createCouponController>;
